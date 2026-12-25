import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { closeDb, openDb } from "@/lib/server/db";
import { getAwareness } from "@/lib/server/awareness";
import {
  backfillAllRollups,
  ensureRollupsSynced,
  fastSampleCount,
  getCumMeta,
  purgeSamplesAndRollupsInTx,
  refreshBucketRollupsInTx,
  splitSpanBounded,
  splitWindow,
  splitWindowBounded,
} from "@/lib/server/rollups";

describe("splitWindow hour/edge partitioning", () => {
  const H = 3_600_000;
  const M = 60_000;

  it("covers every minute exactly once across aligned, non-aligned, and short windows", () => {
    const cases: [number, number][] = [
      [10 * H, 11 * H], // exact 1h
      [10 * H + 20 * M, 11 * H + 20 * M], // non-aligned 1h crossing boundary
      [10 * H + 10 * M, 10 * H + 45 * M], // within single hour
      [10 * H + 23 * M, 82 * H + 23 * M], // non-aligned 72h
      [10 * H, 82 * H], // exact 72h
    ];
    for (const [from, to] of cases) {
      const s = splitWindow(from, to);
      const covered = new Set<number>();
      let count = 0;
      if (s.hasFullHours) {
        for (let b = s.firstFullHour; b < s.lastFullHour; b += M) {
          covered.add(b);
          count++;
        }
      }
      for (const [eFrom, eTo] of s.edges) {
        for (let b = eFrom; b < eTo; b += M) {
          covered.add(b);
          count++;
        }
      }
      const expectedCount = (to - from) / M;
      expect(count).toBe(expectedCount);
      expect(covered.size).toBe(expectedCount);
      for (let b = from; b < to; b += M) expect(covered.has(b)).toBe(true);
    }
  });

  it("splitWindowBounded collapses empty boundary edge slices and preserves non-empty ones", () => {
    const from = 10 * H + 23 * M;
    const to = 82 * H + 23 * M;
    // No samples before `from` and none at/after `to` -> both boundary edges collapse into full hours.
    const bothCollapsed = splitWindowBounded(from, to, from, to - M);
    expect(bothCollapsed.edges).toEqual([]);
    expect(bothCollapsed.firstFullHour).toBe(10 * H);
    expect(bothCollapsed.lastFullHour).toBe(83 * H);

    // Samples exist before `from` -> left edge kept; none at/after `to` -> right edge collapsed.
    const rightOnly = splitWindowBounded(from, to, from - 10 * M, to - M);
    expect(rightOnly.edges).toEqual([[from, 11 * H]]);
    expect(rightOnly.firstFullHour).toBe(11 * H);
    expect(rightOnly.lastFullHour).toBe(83 * H);

    // Samples exist both before `from` and at/after `to` -> matches plain splitWindow.
    const noneCollapsed = splitWindowBounded(from, to, from - 10 * M, to);
    expect(noneCollapsed).toEqual(splitWindow(from, to));

    // 15-minute trend span collapses empty right partial bucket cleanly.
    const s15 = splitSpanBounded(from, from + 6 * H, 15 * M, from - H, from + 6 * H - M);
    expect(s15.firstFull).toBe(10 * H + 30 * M);
    expect(s15.lastFull).toBe(16 * H + 30 * M);
    expect(s15.edges).toEqual([[10 * H + 23 * M, 10 * H + 30 * M]]);
  });
});

describe("awareness minute+hour rollups parity, maintenance, and v2->v3 upgrade", () => {
  let tmpDir = "";
  let dbFile = "";
  let listFile = "";
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "soga-rollup-test-"));
    dbFile = path.join(tmpDir, "test.db");
    listFile = path.join(tmpDir, "public-domains.txt");
    fs.writeFileSync(listFile, "ads.example,ads\nevil.example,malware\nphish.example,phishing\n", "utf8");
    for (const key of ["SOGA_DB_PATH", "SOGA_TRACKER_LIST", "SOGA_TRACKER_SEED", "SOGA_DB_DISABLED"]) {
      savedEnv[key] = process.env[key];
    }
    process.env.SOGA_DB_PATH = dbFile;
    process.env.SOGA_TRACKER_LIST = listFile;
    delete process.env.SOGA_TRACKER_SEED;
    delete process.env.SOGA_DB_DISABLED;
    closeDb();
  });

  afterEach(() => {
    closeDb();
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function seedMultiHourData(db: DatabaseSync, baseTo: number) {
    const M = 60_000;
    const ins = db.prepare(
      `INSERT INTO samples
       (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    const insCycle = db.prepare("INSERT OR REPLACE INTO cycles (bucket_ts,collected_at,ok,rows) VALUES (?,?,1,?)");
    const insTotal = db.prepare("INSERT OR REPLACE INTO totals (bucket_ts,total,up,down,collected_at) VALUES (?,?,?,?,?)");

    // Seed buckets spanning 50 hours before baseTo (covers 1h, 6h, 24h, 3d with partial edge hours!)
    const offsetsMin = [2, 5, 18, 45, 75, 130, 310, 620, 1400, 1500, 2900];
    db.exec("BEGIN IMMEDIATE");
    for (const off of offsetsMin) {
      const b = baseTo - off * M;
      let rowsInBucket = 0;
      // User 101: malware + ads + diverse normal hosts
      ins.run(b + 100, b + 500, 1, "tcp", "", 11, 101, "10.0.1.1", "c2.evil.example", "1.1.1.1", 443, 5000, 20000, b, 1, "malware", "evil.example");
      ins.run(b + 200, b + 600, 1, "tcp", "", 11, 101, "10.0.1.1", "a.ads.example", "1.1.1.2", 443, 1000, 4000, b, 1, "ads", "ads.example");
      ins.run(b + 300, b + 700, 1, "tcp", "", 12, 101, "10.0.1.2", `site-${off}.example.org`, "1.1.1.3", 443, 2000, 8000, b, 0, "other", "");
      rowsInBucket += 3;

      // User 102: phishing in older + newer buckets, plus same domain with different category in one bucket
      const cat = off > 1000 ? "phishing" : "ads";
      ins.run(b + 400, b + 800, 1, "tcp", "", 22, 102, "10.0.2.9", "login.phish.example", "2.2.2.2", 443, 3000, 9000, b, 1, cat, "phish.example");
      ins.run(b + 500, b + 900, 1, "tcp", "", 22, 102, "10.0.2.9", "github.com", "2.2.2.3", 443, 1000, 3000, b, 0, "other", "");
      rowsInBucket += 2;

      // User 103: clean user (no tracker, no behavior trigger)
      ins.run(b + 600, b + 950, 1, "tcp", "", 33, 103, "10.0.3.5", "docs.example.net", "3.3.3.3", 443, 500, 1500, b, 0, "other", "");
      rowsInBucket += 1;

      insCycle.run(b, b + 60_000, rowsInBucket);
      insTotal.run(b, rowsInBucket * 10, 12500, 45500, b + 60_000);
    }
    db.exec("COMMIT");
  }

  it("matches raw SQL fleet, trend, topDomains, search, and time-travel results exactly", () => {
    const db = openDb();
    // Choose a non-hour-aligned timestamp (HH:23:00) so edge + full-hour paths are both exercised.
    const baseTo = Math.floor(1_800_000_000_000 / 3_600_000) * 3_600_000 + 23 * 60_000;
    seedMultiHourData(db, baseTo);

    for (const range of ["1h", "6h", "24h", "3d"] as const) {
      const res = getAwareness({ range, search: "", minScore: 0, limit: 20 }, baseTo);
      const from = res.from;
      const to = res.to;

      const rawFleet = db
        .prepare(
          `SELECT COUNT(*) AS samples, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down,
                  COALESCE(SUM(tracker),0) AS tracker,
                  COUNT(DISTINCT user_id) AS users,
                  COUNT(DISTINCT CASE WHEN tracker = 1 THEN user_id END) AS tracker_users,
                  COUNT(DISTINCT host) AS hosts,
                  COUNT(DISTINCT CASE WHEN tracker = 1 AND tracker_domain <> '' THEN tracker_domain END) AS tracker_domains
           FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?`,
        )
        .get(from, to) as Record<string, number>;

      expect(res.fleet.sampledConnections).toBe(rawFleet.samples);
      expect(res.fleet.sampledUp).toBe(rawFleet.up);
      expect(res.fleet.sampledDown).toBe(rawFleet.down);
      expect(res.fleet.trackerConnections).toBe(rawFleet.tracker);
      expect(res.fleet.users).toBe(rawFleet.users);
      expect(res.fleet.trackerUsers).toBe(rawFleet.tracker_users);
      expect(res.fleet.hosts).toBe(rawFleet.hosts);
      expect(res.fleet.trackerDomains).toBe(rawFleet.tracker_domains);

      const rawTop = db
        .prepare(
          `SELECT tracker_domain AS host, category, COUNT(*) AS connections, COUNT(DISTINCT user_id) AS users,
                  COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down
           FROM samples WHERE bucket_ts >= ? AND bucket_ts < ? AND tracker = 1 AND tracker_domain <> ''
           GROUP BY tracker_domain, category ORDER BY connections DESC, host ASC LIMIT 20`,
        )
        .all(from, to) as { host: string; category: string; connections: number; users: number; up: number; down: number }[];
      expect(res.topDomains.length).toBe(rawTop.length);
      for (const expected of rawTop) {
        const hit = res.topDomains.find((d) => d.host === expected.host && d.category === expected.category);
        expect(hit).toMatchObject(expected);
      }

      // Verify exact trend parity (5m / 15m / 1h fleet rollups + edges) vs raw samples
      const trendSpanMs = range === "1h" ? 5 * 60_000 : range === "6h" ? 15 * 60_000 : 3_600_000;
      const rawTrend = db
        .prepare(
          `SELECT CAST(bucket_ts / ? AS INTEGER) * ? AS ts,
                  COUNT(*) AS sampled, COALESCE(SUM(tracker),0) AS tracker,
                  COUNT(DISTINCT user_id) AS users,
                  COUNT(DISTINCT CASE WHEN tracker = 1 THEN user_id END) AS trackerUsers
           FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?
           GROUP BY ts ORDER BY ts ASC`,
        )
        .all(trendSpanMs, trendSpanMs, from, to) as {
        ts: number;
        sampled: number;
        tracker: number;
        users: number;
        trackerUsers: number;
      }[];
      expect(res.trend).toEqual(rawTrend);

      // Verify user 101 exact distinctHosts and trackerDomains
      const u101 = res.users.find((u) => u.userId === 101);
      expect(u101).toBeDefined();
      const raw101 = db
        .prepare(
          `SELECT COUNT(*) AS conns, COUNT(DISTINCT host) AS hosts,
                  COUNT(DISTINCT CASE WHEN tracker = 1 THEN tracker_domain END) AS td
           FROM samples WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id = 101`,
        )
        .get(from, to) as { conns: number; hosts: number; td: number };
      expect(u101?.connections).toBe(raw101.conns);
      expect(u101?.distinctHosts).toBe(raw101.hosts);
      expect(u101?.trackerDomains).toBe(raw101.td);
    }

    // Search by userId, IP prefix, and non-tracker host substring all work cleanly.
    const byId = getAwareness({ range: "3d", search: "102", minScore: 0, limit: 10 }, baseTo);
    expect(byId.users.map((u) => u.userId)).toEqual([102]);

    const byIp = getAwareness({ range: "3d", search: "10.0.1", minScore: 0, limit: 10 }, baseTo);
    expect(byIp.users.map((u) => u.userId)).toEqual([101]);

    const byIpTrailingDot = getAwareness({ range: "3d", search: "10.0.1.", minScore: 0, limit: 10 }, baseTo);
    expect(byIpTrailingDot.users.map((u) => u.userId)).toEqual([101]);

    const byHost = getAwareness({ range: "3d", search: "github.com", minScore: 0, limit: 10 }, baseTo);
    expect(byHost.users.map((u) => u.userId)).toEqual([102]);

    // Time-travel query (now strictly older than newest samples -> fallback path, exact counts!).
    const pastTo = baseTo - 120 * 60_000;
    const pastRes = getAwareness({ range: "24h", search: "", minScore: 0, limit: 10 }, pastTo);
    const rawPast = db
      .prepare(
        `SELECT COUNT(*) AS samples, COUNT(DISTINCT user_id) AS users, COUNT(DISTINCT host) AS hosts
         FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?`,
      )
      .get(pastRes.from, pastRes.to) as { samples: number; users: number; hosts: number };
    expect(pastRes.fleet.sampledConnections).toBe(rawPast.samples);
    expect(pastRes.fleet.users).toBe(rawPast.users);
    expect(pastRes.fleet.hosts).toBe(rawPast.hosts);
  });

  it("keeps rollups exact across transactional bucket refresh, prefix purge, and arbitrary delete", () => {
    const db = openDb();
    const baseTo = Math.floor(1_800_000_000_000 / 3_600_000) * 3_600_000 + 30 * 60_000;
    const oldBucket = baseTo - 10 * 3_600_000;
    const midBucket = baseTo - 2 * 3_600_000;
    const newBucket = baseTo - 60_000;

    const ins = db.prepare(
      `INSERT INTO samples
       (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );

    // Collector-style transactional insert + refreshBucketRollupsInTx leaves rollup_dirty empty.
    for (const [b, uid, host, td, cat] of [
      [oldBucket, 201, "old.evil.example", "evil.example", "malware"],
      [midBucket, 202, "mid.ads.example", "ads.example", "ads"],
      [newBucket, 203, "new.phish.example", "phish.example", "phishing"],
    ] as const) {
      db.exec("BEGIN IMMEDIATE");
      ins.run(b + 100, b + 500, 1, "tcp", "", 1, uid, "10.9.0.1", host, "1.1.1.1", 443, 1000, 2000, b, 1, cat, td);
      refreshBucketRollupsInTx(db, b);
      db.exec("COMMIT");
    }
    expect((db.prepare("SELECT COUNT(*) AS c FROM rollup_dirty").get() as { c: number }).c).toBe(0);

    // Prefix purge removes oldBucket cleanly without leaving stale latest entries.
    const cutoff = baseTo - 5 * 3_600_000;
    db.exec("BEGIN IMMEDIATE");
    purgeSamplesAndRollupsInTx(db, cutoff);
    db.exec("COMMIT");
    expect((db.prepare("SELECT COUNT(*) AS c FROM rollup_dirty").get() as { c: number }).c).toBe(0);

    const afterPurge = getAwareness({ range: "24h", search: "", minScore: 0, limit: 10 }, baseTo);
    expect(afterPurge.fleet.sampledConnections).toBe(2);
    expect(afterPurge.users.map((u) => u.userId).sort()).toEqual([202, 203]);

    // Arbitrary out-of-band DELETE triggers automatic rebuild of latest + minute/hour tables.
    db.prepare("DELETE FROM samples WHERE user_id = 203").run();
    expect(fastSampleCount(db)).toBe(1); // falls back cleanly while dirty
    const afterDelete = getAwareness({ range: "24h", search: "", minScore: 0, limit: 10 }, baseTo);
    expect(afterDelete.fleet.sampledConnections).toBe(1);
    expect(afterDelete.fleet.users).toBe(1);
    expect(afterDelete.fleet.hosts).toBe(1);
    expect(afterDelete.users.map((u) => u.userId)).toEqual([202]);
    expect(fastSampleCount(db)).toBe(1); // clean fast path via rollup_hour_fleet

    // Re-collecting/overwriting an existing bucket removing a user updates rollup_hour_user + rollup_user_total.
    db.exec("BEGIN IMMEDIATE");
    db.prepare("DELETE FROM samples WHERE bucket_ts = ?").run(midBucket);
    ins.run(midBucket + 100, midBucket + 500, 1, "tcp", "", 1, 204, "10.9.0.4", "r.evil.example", "1.1.1.1", 443, 500, 900, midBucket, 1, "malware", "evil.example");
    refreshBucketRollupsInTx(db, midBucket);
    db.exec("COMMIT");
    const afterOverwrite = getAwareness({ range: "24h", search: "", minScore: 0, limit: 10 }, baseTo);
    expect(afterOverwrite.users.map((u) => u.userId)).toEqual([204]);
    expect((db.prepare("SELECT user_id FROM rollup_user_total").all() as { user_id: number }[]).map((r) => r.user_id)).toEqual([204]);

    // Verify cumulative hour prefix sums survive mid-hour purge + hour rollover + out-of-order backfill!
    const cumCheckDb = openDb();
    const H = 3_600_000;
    const M = 60_000;
    const baseHour = Math.floor(1_850_000_000_000 / H) * H;
    const ins2 = cumCheckDb.prepare(
      `INSERT INTO samples
       (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    // Insert across 8 hours (with a gap at hour +3) using transactional refreshBucketRollupsInTx
    cumCheckDb.exec("DELETE FROM samples");
    ensureRollupsSynced(cumCheckDb);
    for (const [hOff, mOff, uid, cat, dom] of [
      [0, 10, 701, "malware", "evil.example"],
      [0, 40, 702, "ads", "ads.example"],
      [1, 15, 701, "phishing", "phish.example"],
      [2, 5, 703, "malware", "evil.example"],
      [2, 35, 702, "malware", "evil.example"],
      // hour +3 intentionally empty (collection gap)
      [4, 20, 701, "ads", "ads.example"],
      [5, 45, 703, "phishing", "phish.example"],
      [6, 12, 702, "ads", "ads.example"],
      [7, 18, 701, "malware", "evil.example"],
    ] as const) {
      const b = baseHour + hOff * H + mOff * M;
      cumCheckDb.exec("BEGIN IMMEDIATE");
      ins2.run(b + 10, b + 20, 1, "tcp", "", 1, uid, "10.7.0.1", `h.${dom}`, "1.1.1.1", 443, 1000, 3000, b, 1, cat, dom);
      refreshBucketRollupsInTx(cumCheckDb, b);
      cumCheckDb.exec("COMMIT");
    }
    expect(getCumMeta(cumCheckDb).maxHour).toBe(baseHour + 6 * H);

    // Mid-hour purge at hour 0 + 25m (partially modifies hour 0, advances validFrom to hour 1)
    cumCheckDb.exec("BEGIN IMMEDIATE");
    purgeSamplesAndRollupsInTx(cumCheckDb, baseHour + 25 * M);
    cumCheckDb.exec("COMMIT");
    expect(getCumMeta(cumCheckDb).validFrom).toBe(baseHour + H);

    // Out-of-order late minute inserted into hour +2 (recomputes cum from hour +2 onward)
    const lateBucket = baseHour + 2 * H + 50 * M;
    cumCheckDb.exec("BEGIN IMMEDIATE");
    ins2.run(lateBucket + 10, lateBucket + 20, 1, "tcp", "", 1, 704, "10.7.0.4", "late.evil.example", "1.1.1.4", 443, 2000, 5000, lateBucket, 1, "malware", "evil.example");
    refreshBucketRollupsInTx(cumCheckDb, lateBucket);
    cumCheckDb.exec("COMMIT");

    // Verify exact parity for 6h (exercises cum + open hour + left-edge complement at HH:23!) and 24h!
    const checkNow = baseHour + 7 * H + 23 * M;
    for (const r of ["1h", "6h", "24h"] as const) {
      const got = getAwareness({ range: r, search: "", minScore: 0, limit: 20 }, checkNow);
      const rawUsers = cumCheckDb
        .prepare(
          `SELECT user_id, COUNT(*) AS conns, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down
           FROM samples WHERE bucket_ts >= ? AND bucket_ts < ? GROUP BY user_id`,
        )
        .all(got.from, got.to) as { user_id: number; conns: number; up: number; down: number }[];
      expect(got.users.length).toBe(rawUsers.length);
      for (const ru of rawUsers) {
        const u = got.users.find((x) => x.userId === ru.user_id);
        expect(u).toBeDefined();
        expect(u?.connections).toBe(ru.conns);
        expect(u?.up).toBe(ru.up);
        expect(u?.down).toBe(ru.down);
      }
    }
  });

  it("matches raw SQL via rollup_user_total prefix-subtract when unpurged data precedes 72h window", () => {
    const db = openDb();
    const M = 60_000;
    const H = 3_600_000;
    const baseTo = Math.floor(1_800_000_000_000 / H) * H + 23 * M;
    const from3d = baseTo - 72 * H;

    const ins = db.prepare(
      `INSERT INTO samples
       (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    db.exec("BEGIN IMMEDIATE");
    // User 501 ONLY appears 2h before `from3d` (must be subtracted out completely -> excluded from 3d).
    ins.run(from3d - 2 * H + 10, from3d - 2 * H + 20, 1, "tcp", "", 1, 501, "10.5.0.1", "old.evil.example", "1.1.1.1", 443, 9000, 9000, from3d - 2 * H, 1, "malware", "evil.example");
    // User 502 appears both 90m before `from3d` (edge + full-hour prefix) AND inside `3d`.
    ins.run(from3d - 90 * M + 10, from3d - 90 * M + 20, 1, "tcp", "", 1, 502, "10.5.0.2", "pre.evil.example", "1.1.1.2", 443, 4000, 8000, from3d - 90 * M, 1, "malware", "evil.example");
    ins.run(from3d - 15 * M + 10, from3d - 15 * M + 20, 1, "tcp", "", 1, 502, "10.5.0.2", "pre2.ads.example", "1.1.1.3", 443, 1000, 2000, from3d - 15 * M, 1, "ads", "ads.example");
    ins.run(baseTo - 10 * M + 10, baseTo - 10 * M + 20, 1, "tcp", "", 1, 502, "10.5.0.2", "in.phish.example", "1.1.1.4", 443, 2500, 7500, baseTo - 10 * M, 1, "phishing", "phish.example");
    db.exec("COMMIT");

    const res = getAwareness({ range: "3d", search: "", minScore: 0, limit: 10 }, baseTo);
    expect(res.users.map((u) => u.userId)).toEqual([502]);
    expect(res.users[0]?.connections).toBe(1);
    expect(res.users[0]?.up).toBe(2500);
    expect(res.users[0]?.down).toBe(7500);
    expect(res.users[0]?.categories).toEqual([{ category: "phishing", connections: 1 }]);
    expect(res.fleet.sampledConnections).toBe(1);
    expect(res.fleet.users).toBe(1);
  });

  it("auto-backfills rollups when upgrading an existing v2 database to v3", () => {
    // Simulate a legacy v2 DB without rollup tables or triggers.
    const legacy = new DatabaseSync(dbFile);
    legacy.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE tracker_domains (domain TEXT PRIMARY KEY, category TEXT NOT NULL, source TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE domain_sync_members (domain TEXT PRIMARY KEY, source TEXT NOT NULL, category TEXT NOT NULL);
      CREATE TABLE samples (
        id INTEGER PRIMARY KEY, start_time INTEGER NOT NULL, end_time INTEGER NOT NULL,
        finished INTEGER NOT NULL DEFAULT 0, network TEXT NOT NULL DEFAULT '', site TEXT NOT NULL DEFAULT '',
        node_id INTEGER NOT NULL, user_id INTEGER NOT NULL, user_ip TEXT NOT NULL DEFAULT '',
        host TEXT NOT NULL DEFAULT '', dest_ip TEXT NOT NULL DEFAULT '', dest_port INTEGER NOT NULL DEFAULT 0,
        up INTEGER NOT NULL DEFAULT 0, down INTEGER NOT NULL DEFAULT 0, bucket_ts INTEGER NOT NULL,
        tracker INTEGER NOT NULL DEFAULT 0, category TEXT NOT NULL DEFAULT 'other', tracker_domain TEXT NOT NULL DEFAULT '',
        UNIQUE (start_time, node_id, user_id, user_ip, dest_ip, dest_port, network)
      );
      CREATE TABLE cycles (bucket_ts INTEGER PRIMARY KEY, collected_at INTEGER NOT NULL, ok INTEGER NOT NULL, rows INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER, note TEXT);
      CREATE TABLE totals (bucket_ts INTEGER PRIMARY KEY, total INTEGER NOT NULL, up INTEGER NOT NULL, down INTEGER NOT NULL, collected_at INTEGER NOT NULL);
      CREATE TABLE collector_state (id INTEGER PRIMARY KEY CHECK (id = 1), running INTEGER NOT NULL DEFAULT 0, last_run_at INTEGER NOT NULL DEFAULT 0, last_ok_at INTEGER NOT NULL DEFAULT 0, last_error_at INTEGER NOT NULL DEFAULT 0, last_error TEXT NOT NULL DEFAULT '', failures INTEGER NOT NULL DEFAULT 0, next_run_at INTEGER NOT NULL DEFAULT 0, cycle_sec INTEGER NOT NULL DEFAULT 60);
      INSERT INTO collector_state (id) VALUES (1);
      PRAGMA user_version = 2;
    `);
    const baseTo = Math.floor(1_800_000_000_000 / 3_600_000) * 3_600_000 + 15 * 60_000;
    const b = baseTo - 120 * 60_000;
    legacy
      .prepare(
        `INSERT INTO samples (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(b + 100, b + 200, 1, "tcp", "", 1, 888, "10.8.8.8", "x.evil.example", "8.8.8.8", 443, 1000, 5000, b, 1, "malware", "evil.example");
    legacy.close();

    // Opening via openDb() upgrades schema v2 -> v3 and flags backfill; getAwareness() backfills automatically.
    const res = getAwareness({ range: "24h", search: "", minScore: 0, limit: 10 }, baseTo);
    expect(res.fleet.sampledConnections).toBe(1);
    expect(res.users.map((u) => u.userId)).toEqual([888]);
    expect(res.users[0]?.categories).toEqual([{ category: "malware", connections: 1 }]);

    // Subsequent ensureRollupsSynced() is an instant no-op.
    const db = openDb();
    const t0 = performance.now();
    ensureRollupsSynced(db);
    expect(performance.now() - t0).toBeLessThan(20);
    // Explicit backfillAllRollups() is idempotent.
    backfillAllRollups(db);
    expect(getAwareness({ range: "24h", search: "", minScore: 0, limit: 10 }, baseTo).fleet.sampledConnections).toBe(1);
  });

  it("defers collector refresh/purge cleanly while backfill is pending and handles dirty buckets during purge", () => {
    // 1) Simulate v2 -> v3 upgrade where collector runs insert + purge BEFORE first awareness read.
    const legacy = new DatabaseSync(dbFile);
    legacy.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE tracker_domains (domain TEXT PRIMARY KEY, category TEXT NOT NULL, source TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE domain_sync_members (domain TEXT PRIMARY KEY, source TEXT NOT NULL, category TEXT NOT NULL);
      CREATE TABLE samples (
        id INTEGER PRIMARY KEY, start_time INTEGER NOT NULL, end_time INTEGER NOT NULL,
        finished INTEGER NOT NULL DEFAULT 0, network TEXT NOT NULL DEFAULT '', site TEXT NOT NULL DEFAULT '',
        node_id INTEGER NOT NULL, user_id INTEGER NOT NULL, user_ip TEXT NOT NULL DEFAULT '',
        host TEXT NOT NULL DEFAULT '', dest_ip TEXT NOT NULL DEFAULT '', dest_port INTEGER NOT NULL DEFAULT 0,
        up INTEGER NOT NULL DEFAULT 0, down INTEGER NOT NULL DEFAULT 0, bucket_ts INTEGER NOT NULL,
        tracker INTEGER NOT NULL DEFAULT 0, category TEXT NOT NULL DEFAULT 'other', tracker_domain TEXT NOT NULL DEFAULT '',
        UNIQUE (start_time, node_id, user_id, user_ip, dest_ip, dest_port, network)
      );
      CREATE TABLE cycles (bucket_ts INTEGER PRIMARY KEY, collected_at INTEGER NOT NULL, ok INTEGER NOT NULL, rows INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER, note TEXT);
      CREATE TABLE totals (bucket_ts INTEGER PRIMARY KEY, total INTEGER NOT NULL, up INTEGER NOT NULL, down INTEGER NOT NULL, collected_at INTEGER NOT NULL);
      CREATE TABLE collector_state (id INTEGER PRIMARY KEY CHECK (id = 1), running INTEGER NOT NULL DEFAULT 0, last_run_at INTEGER NOT NULL DEFAULT 0, last_ok_at INTEGER NOT NULL DEFAULT 0, last_error_at INTEGER NOT NULL DEFAULT 0, last_error TEXT NOT NULL DEFAULT '', failures INTEGER NOT NULL DEFAULT 0, next_run_at INTEGER NOT NULL DEFAULT 0, cycle_sec INTEGER NOT NULL DEFAULT 60);
      INSERT INTO collector_state (id) VALUES (1);
      PRAGMA user_version = 2;
    `);
    const H = 3_600_000;
    const M = 60_000;
    const baseHour = Math.floor(1_860_000_000_000 / H) * H;
    const bOld = baseHour;
    const bKeep = baseHour + 2 * H;
    const bNew = baseHour + 3 * H;
    const insLegacy = legacy.prepare(
      `INSERT INTO samples (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    insLegacy.run(bOld + 10, bOld + 20, 1, "tcp", "", 1, 901, "10.9.0.1", "old.evil.example", "1.1.1.1", 443, 1000, 2000, bOld, 1, "malware", "evil.example");
    insLegacy.run(bKeep + 10, bKeep + 20, 1, "tcp", "", 1, 902, "10.9.0.2", "keep.evil.example", "1.1.1.2", 443, 1000, 2000, bKeep, 1, "malware", "evil.example");
    legacy.close();

    const db = openDb(); // flags rollup_needs_backfill = '1'
    const ins = db.prepare(
      `INSERT INTO samples (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    // Collector inserts a new minute + purges bOld BEFORE any awareness read.
    db.exec("BEGIN IMMEDIATE");
    ins.run(bNew + 10, bNew + 20, 1, "tcp", "", 1, 903, "10.9.0.3", "new.phish.example", "1.1.1.3", 443, 1000, 2000, bNew, 1, "phishing", "phish.example");
    refreshBucketRollupsInTx(db, bNew);
    purgeSamplesAndRollupsInTx(db, baseHour + H);
    db.exec("COMMIT");

    // Backfill flag must remain set and rollup tables untouched until backfill runs.
    expect((db.prepare("SELECT value FROM meta WHERE key = 'rollup_needs_backfill'").get() as { value: string }).value).toBe("1");
    expect((db.prepare("SELECT COUNT(*) AS c FROM rollup_user_total").get() as { c: number }).c).toBe(0);

    // First awareness read runs full backfill cleanly -> exact parity (902 + 903, not purged 901).
    const afterBackfill = getAwareness({ range: "24h", search: "", minScore: 0, limit: 10 }, bNew + 10 * M);
    expect(afterBackfill.users.map((u) => u.userId).sort()).toEqual([902, 903]);
    expect(afterBackfill.fleet.sampledConnections).toBe(2);

    // 2) Pre-existing unsynced dirty buckets in cutoffHour (both < cutoff and >= cutoff) during purge.
    const dirtyBefore = bKeep + 10 * M;
    const dirtyAfter = bKeep + 40 * M;
    ins.run(dirtyBefore + 10, dirtyBefore + 20, 1, "tcp", "", 1, 904, "10.9.0.4", "d1.evil.example", "1.1.1.4", 443, 500, 500, dirtyBefore, 1, "malware", "evil.example");
    ins.run(dirtyAfter + 10, dirtyAfter + 20, 1, "tcp", "", 1, 905, "10.9.0.5", "d2.evil.example", "1.1.1.5", 443, 500, 500, dirtyAfter, 1, "malware", "evil.example");

    db.exec("BEGIN IMMEDIATE");
    purgeSamplesAndRollupsInTx(db, bKeep + 20 * M);
    db.exec("COMMIT");

    const afterDirtyPurge = getAwareness({ range: "24h", search: "", minScore: 0, limit: 10 }, bNew + 10 * M);
    expect(afterDirtyPurge.users.map((u) => u.userId).sort()).toEqual([903, 905]);
    expect(afterDirtyPurge.fleet.sampledConnections).toBe(2);
  });

  it("self-heals missing triggers or empty rollups on openDb, handles cum shrinkage, empty tracker_domain, and deterministic domain ties", () => {
    const db = openDb();
    const H = 3_600_000;
    const M = 60_000;
    const baseHour = Math.floor(1_870_000_000_000 / H) * H;
    const ins = db.prepare(
      `INSERT INTO samples (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );

    // 1) Empty tracker_domain with tracker=1 must NOT inflate rollup_minute_user.td / high_risk_td,
    //    and tied topDomains must sort deterministically by (host, category).
    const b0 = baseHour + 10 * M;
    const b1 = baseHour + H + 10 * M;
    const b2 = baseHour + 2 * H + 10 * M;
    db.exec("BEGIN IMMEDIATE");
    ins.run(b0 + 1, b0 + 2, 1, "tcp", "", 1, 601, "10.6.0.1", "z.phish.example", "1.1.1.1", 443, 100, 100, b0, 1, "phishing", "phish.example");
    ins.run(b0 + 3, b0 + 4, 1, "tcp", "", 1, 601, "10.6.0.1", "a.ads.example", "1.1.1.2", 443, 100, 100, b0, 1, "ads", "ads.example");
    ins.run(b0 + 5, b0 + 6, 1, "tcp", "", 1, 602, "10.6.0.2", "mystery.local", "1.1.1.3", 443, 100, 100, b0, 1, "malware", "");
    refreshBucketRollupsInTx(db, b0);
    ins.run(b1 + 1, b1 + 2, 1, "tcp", "", 1, 601, "10.6.0.1", "x.evil.example", "1.1.1.4", 443, 100, 100, b1, 1, "malware", "evil.example");
    refreshBucketRollupsInTx(db, b1);
    ins.run(b2 + 1, b2 + 2, 1, "tcp", "", 1, 601, "10.6.0.1", "y.evil.example", "1.1.1.5", 443, 100, 100, b2, 1, "malware", "evil.example");
    refreshBucketRollupsInTx(db, b2);
    db.exec("COMMIT");

    const mu602 = db
      .prepare("SELECT td, high_risk_td FROM rollup_minute_user WHERE bucket_ts = ? AND user_id = 602")
      .get(b0) as { td: number; high_risk_td: number };
    expect(mu602).toEqual({ td: 0, high_risk_td: 0 });

    const resTies = getAwareness({ range: "24h", search: "", minScore: 0, limit: 10 }, b2 + 10 * M);
    // evil.example has 2 hits; ads.example and phish.example tie at 1 hit -> alphabetical: ads before phish.
    expect(resTies.topDomains.map((d) => d.host)).toEqual(["evil.example", "ads.example", "phish.example"]);

    // 2) Shrink newest fleet hour (delete all samples in b2 so maxFleet drops from hour+2 to hour+1 <= cum maxHour).
    expect(getCumMeta(db).maxHour).toBe(baseHour + H);
    db.exec("BEGIN IMMEDIATE");
    db.prepare("DELETE FROM samples WHERE bucket_ts = ?").run(b2);
    refreshBucketRollupsInTx(db, b2);
    db.exec("COMMIT");
    expect(getCumMeta(db).maxHour).toBe(baseHour);
    expect((db.prepare("SELECT COUNT(*) AS c FROM rollup_hour_user_cum WHERE hour_ts >= ?").get(baseHour + H) as { c: number }).c).toBe(0);

    // 3) openDb() fast path recreates missing triggers AND self-heals empty rollup_user_total with non-empty samples.
    db.exec("DROP TRIGGER samples_ai_dirty");
    closeDb();
    const reopened1 = openDb();
    const trg = reopened1
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'samples_ai_dirty'")
      .get() as { name?: string } | undefined;
    expect(trg?.name).toBe("samples_ai_dirty");

    // Simulate empty rollups + empty dirty table on an already-v3 schema with samples present.
    reopened1.exec("DELETE FROM rollup_user_total; DELETE FROM rollup_dirty; UPDATE meta SET value = '0' WHERE key = 'rollup_needs_backfill';");
    closeDb();
    const healed = getAwareness({ range: "24h", search: "", minScore: 0, limit: 10 }, b2 + 10 * M);
    expect(healed.fleet.sampledConnections).toBe(4);
    expect(healed.users.map((u) => u.userId).sort()).toEqual([601, 602]);
  });
});
