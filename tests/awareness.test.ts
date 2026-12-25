import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { closeDb, openDb } from "@/lib/server/db";
import { getAwareness } from "@/lib/server/awareness";

describe("getAwareness candidate prioritization and behavior detection", () => {
  let tmpDir = "";
  let dbFile = "";
  let listFile = "";
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "soga-awareness-test-"));
    dbFile = path.join(tmpDir, "test.db");
    listFile = path.join(tmpDir, "public-domains.txt");
    fs.writeFileSync(listFile, "ads.example.com,ads\nevil.example.com,malware\n", "utf8");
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

  it("does not starve behavior-only or low-volume high-risk users when >500 users have ad tracker hits", () => {
    const db = openDb();
    const now = 1_800_000_000_000;
    const to = Math.floor(now / 60_000) * 60_000;
    const recentBucket = to - 2 * 60_000;

    const ins = db.prepare(
      `INSERT INTO samples
       (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );

    db.exec("BEGIN IMMEDIATE");
    // 520 ordinary ad-tracker users, each with 5 ad connections (more tracker_conns than our targets).
    for (let u = 1; u <= 520; u++) {
      for (let i = 0; i < 5; i++) {
        ins.run(
          recentBucket + i * 100,
          recentBucket + i * 100 + 50,
          1,
          "tcp",
          "",
          1,
          u,
          `10.0.${Math.floor(u / 256)}.${u % 256}`,
          "ads.example.com",
          "1.1.1.1",
          443,
          1000,
          5000,
          recentBucket,
          1,
          "ads",
          "ads.example.com",
        );
      }
    }

    // User 9001: 1 malware hit only (tracker_conns = 1 < 5 of the 520 ad users).
    ins.run(
      recentBucket + 100,
      recentBucket + 200,
      1,
      "tcp",
      "",
      1,
      9001,
      "10.1.0.1",
      "evil.example.com",
      "2.2.2.2",
      443,
      2000,
      4000,
      recentBucket,
      1,
      "malware",
      "evil.example.com",
    );

    // User 9002: pure port scan (12 distinct ports in recent 10m, tracker_conns = 0).
    for (let p = 1; p <= 12; p++) {
      ins.run(
        recentBucket + p * 100,
        recentBucket + p * 100 + 50,
        1,
        "tcp",
        "",
        1,
        9002,
        "10.1.0.2",
        "target.example.net",
        "3.3.3.3",
        1000 + p,
        500,
        500,
        recentBucket,
        0,
        "other",
        "",
      );
    }

    // User 9003: pure IP scan (25 distinct IPs in recent 10m, tracker_conns = 0).
    for (let ip = 1; ip <= 25; ip++) {
      ins.run(
        recentBucket + ip * 100,
        recentBucket + ip * 100 + 50,
        1,
        "tcp",
        "",
        1,
        9003,
        "10.1.0.3",
        `h${ip}.example.net`,
        `198.51.100.${ip}`,
        443,
        500,
        500,
        recentBucket,
        0,
        "other",
        "",
      );
    }

    // User 9004: pure BT/PT upload-heavy traffic (15 conns, 150 MiB up, 30 MiB down, tracker_conns = 0).
    for (let i = 0; i < 15; i++) {
      ins.run(
        recentBucket + i * 100,
        recentBucket + i * 100 + 50,
        1,
        "tcp",
        "",
        1,
        9004,
        "10.1.0.4",
        `peer${i}.example.net`,
        `203.0.113.${i + 1}`,
        6881,
        10 * 1024 * 1024,
        2 * 1024 * 1024,
        recentBucket,
        0,
        "other",
        "",
      );
    }
    db.exec("COMMIT");

    const res = getAwareness({ range: "24h", search: "", minScore: 0, limit: 20 }, now);
    const byId = new Map(res.users.map((u) => [u.userId, u]));

    expect(byId.has(9001)).toBe(true);
    expect(byId.get(9001)?.categories.some((c) => c.category === "malware")).toBe(true);

    expect(byId.has(9002)).toBe(true);
    expect(byId.get(9002)?.events.map((e) => e.category)).toContain("port_scan");
    // Trailing 10-minute port scan must also be reflected in peakScore10m (not 0).
    expect(byId.get(9002)?.peakScore10m ?? 0).toBeGreaterThan(0);

    expect(byId.has(9003)).toBe(true);
    expect(byId.get(9003)?.events.map((e) => e.category)).toContain("ip_scan");
    expect(byId.get(9003)?.peakScore10m ?? 0).toBeGreaterThan(0);

    expect(byId.has(9004)).toBe(true);
    expect(byId.get(9004)?.events.map((e) => e.category)).toContain("bt_pt");
  });

  it("does not trigger 10-minute multi-tracker priority from informational card3ds hits", () => {
    const db = openDb();
    const now = 1_800_000_000_000;
    const to = Math.floor(now / 60_000) * 60_000;
    const recentBucket = to - 2 * 60_000;
    const ins = db.prepare(
      `INSERT INTO samples
       (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    db.exec("BEGIN IMMEDIATE");
    for (const [i, domain] of ["visa.com", "mastercard.com", "cardinalcommerce.com", "arcot.com"].entries()) {
      ins.run(
        recentBucket + i * 100,
        recentBucket + i * 100 + 50,
        1,
        "tcp",
        "",
        1,
        777,
        "10.3.0.1",
        `3ds.${domain}`,
        "6.6.6.6",
        443,
        500,
        2000,
        recentBucket,
        1,
        "card3ds",
        domain,
      );
    }
    db.exec("COMMIT");

    const res = getAwareness({ range: "1h", search: "", minScore: 0, limit: 20 }, now);
    const user = res.users.find((u) => u.userId === 777);
    expect(user).toBeDefined();
    expect(user?.priority).toBe(false);
    expect(user?.trackerDomains10m).toBe(0);
    expect(user?.categories).toEqual([{ category: "card3ds", connections: 4 }]);
  });

  it("enforces consistent BT/PT thresholds regardless of tracker hits and ignores zero ports/empty IPs or stale CDN diversity", () => {
    const db = openDb();
    const now = 1_800_000_000_000;
    const to = Math.floor(now / 60_000) * 60_000;
    const recentBucket = to - 2 * 60_000;
    const oldBucket = to - 30 * 60_000;

    const ins = db.prepare(
      `INSERT INTO samples
       (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );

    db.exec("BEGIN IMMEDIATE");
    // User 501 (no tracker) & User 502 (1 ad hit): 5 conns, 100 MiB up, 10 MiB down.
    // Both have btPtScore >= 70 but < btPtMinConnections (10), so NEITHER should trigger bt_pt.
    for (const [uid, hasTracker] of [
      [501, false],
      [502, true],
    ] as const) {
      for (let i = 0; i < 5; i++) {
        const hit = hasTracker && i === 0;
        ins.run(
          recentBucket + i * 100,
          recentBucket + i * 100 + 50,
          1,
          "tcp",
          "",
          1,
          uid,
          "10.2.0.1",
          hit ? "ads.example.com" : "upload.example.net",
          "4.4.4.4",
          443,
          20 * 1024 * 1024,
          2 * 1024 * 1024,
          recentBucket,
          hit ? 1 : 0,
          hit ? "ads" : "other",
          hit ? "ads.example.com" : "",
        );
      }
    }

    // User 503: 11 real distinct ports + 1 row with dest_port=0 -> must NOT trigger port_scan (threshold 12).
    for (let p = 0; p <= 11; p++) {
      ins.run(
        recentBucket + p * 100,
        recentBucket + p * 100 + 50,
        1,
        "tcp",
        "",
        1,
        503,
        "10.2.0.3",
        "app.example.net",
        "5.5.5.5",
        p === 0 ? 0 : 2000 + p,
        100,
        100,
        recentBucket,
        0,
        "other",
        "",
      );
    }

    // User 504: 30 distinct CDN IPs 30 minutes ago (outside trailing 10m scan window) -> must NOT trigger ip_scan.
    for (let ip = 1; ip <= 30; ip++) {
      ins.run(
        oldBucket + ip * 100,
        oldBucket + ip * 100 + 50,
        1,
        "tcp",
        "",
        1,
        504,
        "10.2.0.4",
        "cdn.example.net",
        `198.51.100.${ip}`,
        443,
        100,
        1000,
        oldBucket,
        0,
        "other",
        "",
      );
    }
    db.exec("COMMIT");

    const res = getAwareness({ range: "1h", search: "", minScore: 0, limit: 50 }, now);
    const byId = new Map(res.users.map((u) => [u.userId, u]));

    expect(byId.has(501)).toBe(false);
    expect(byId.get(502)?.events ?? []).toEqual([]);
    expect(byId.has(503)).toBe(false);
    expect(byId.has(504)).toBe(false);
  });
});
