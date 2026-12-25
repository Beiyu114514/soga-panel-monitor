import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { AWARENESS_RANGE_MS, type AwarenessDTO, type AwarenessDomainDTO, type AwarenessRangeKey, type AwarenessUserDTO } from "@/lib/shared/dto";
import { scoreRisk, scoreRiskValue } from "@/lib/shared/risk";
import { BEHAVIOR_EVENT_WEIGHT, BEHAVIOR_THRESHOLDS, detectBehaviorEvents } from "@/lib/shared/risk-events";
import type { AwarenessQuery } from "@/lib/shared/awareness-params";
import { formatShortDateTime } from "@/lib/shared/format";
import { openDb, ensureTrackerDomains } from "@/lib/server/db";
import { collectorStatus } from "@/lib/server/collector";
import { memo } from "@/lib/server/memo";
import {
  ensureRollupsSynced,
  getCumMeta,
  splitSpanBounded,
  splitWindow,
  splitWindowBounded,
  type CumMeta,
  type WindowSlice,
} from "@/lib/server/rollups";

const HOUR_MS = 3_600_000;
const HIGH_RISK_CAT_SQL = "('malware','phishing','fraud','scam','gambling')";

type SqlParam = string | number | null;

function n(v: unknown): number {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
}

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(",");
}

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

type CandidateRow = {
  user_id: number;
  conns: number;
  up: number;
  down: number;
  tracker_conns: number;
  malware_conns: number;
  phishing_conns: number;
  fraud_conns: number;
  scam_conns: number;
  gambling_conns: number;
  high_risk_conns: number;
  scan_conns: number;
  scan_ports: number;
  scan_ips: number;
  behavior_weight: number;
};

type DomainDetailRow = {
  tracker_domains: number;
  high_risk_domains: number;
};

type RecentMinuteRow = {
  bucket: number;
  conns: number;
  up: number;
  down: number;
  tracker: number;
  malware: number;
  phishing: number;
  fraud: number;
  scam: number;
  gambling: number;
  td: number;
  highRiskTd: number;
  hosts: number;
  ports: number;
  ips: number;
};

function trendSpan(range: AwarenessRangeKey): number {
  if (range === "1h") return 5 * 60_000;
  if (range === "6h") return 15 * 60_000;
  return HOUR_MS;
}

function labelForRange(range: AwarenessRangeKey): string {
  return range === "1h" ? "1 小时" : range === "6h" ? "6 小时" : range === "24h" ? "24 小时" : "3 天";
}

function computeCandidateBehaviorWeight(c: CandidateRow): { matches: boolean; weight: number } {
  const portScan =
    c.scan_ports >= BEHAVIOR_THRESHOLDS.portScanPorts && c.scan_conns >= BEHAVIOR_THRESHOLDS.portScanConnections;
  const ipScan =
    c.scan_ips >= BEHAVIOR_THRESHOLDS.ipScanIps && c.scan_conns >= BEHAVIOR_THRESHOLDS.ipScanConnections;
  const btPt =
    c.up >= BEHAVIOR_THRESHOLDS.btPtMinUpBytes &&
    c.conns >= BEHAVIOR_THRESHOLDS.btPtMinConnections &&
    c.up >= (c.up + c.down) * BEHAVIOR_THRESHOLDS.btPtMinUpShare;
  const mass = c.conns >= BEHAVIOR_THRESHOLDS.massConnections;
  const weight =
    (portScan ? BEHAVIOR_EVENT_WEIGHT.port_scan : 0) +
    (ipScan ? BEHAVIOR_EVENT_WEIGHT.ip_scan : 0) +
    (btPt ? BEHAVIOR_EVENT_WEIGHT.bt_pt : 0) +
    (mass ? BEHAVIOR_EVENT_WEIGHT.mass_connections : 0);
  const matches = c.tracker_conns > 0 || mass || portScan || ipScan || btPt;
  return { matches, weight };
}

function compareCandidates(a: CandidateRow, b: CandidateRow): number {
  return (
    Number(b.high_risk_conns > 0 || b.behavior_weight > 0) -
      Number(a.high_risk_conns > 0 || a.behavior_weight > 0) ||
    b.high_risk_conns - a.high_risk_conns ||
    b.behavior_weight - a.behavior_weight ||
    b.tracker_conns - a.tracker_conns ||
    b.conns - a.conns
  );
}

function mergeUserAgg(map: Map<number, CandidateRow>, row: Record<string, unknown>) {
  const uid = n(row.user_id);
  const cur = map.get(uid);
  if (!cur) {
    map.set(uid, {
      user_id: uid,
      conns: n(row.conns),
      up: n(row.up),
      down: n(row.down),
      tracker_conns: n(row.tracker_conns),
      malware_conns: n(row.malware_conns),
      phishing_conns: n(row.phishing_conns),
      fraud_conns: n(row.fraud_conns),
      scam_conns: n(row.scam_conns),
      gambling_conns: n(row.gambling_conns),
      high_risk_conns: n(row.high_risk_conns),
      scan_conns: 0,
      scan_ports: 0,
      scan_ips: 0,
      behavior_weight: 0,
    });
  } else {
    cur.conns += n(row.conns);
    cur.up += n(row.up);
    cur.down += n(row.down);
    cur.tracker_conns += n(row.tracker_conns);
    cur.malware_conns += n(row.malware_conns);
    cur.phishing_conns += n(row.phishing_conns);
    cur.fraud_conns += n(row.fraud_conns);
    cur.scam_conns += n(row.scam_conns);
    cur.gambling_conns += n(row.gambling_conns);
    cur.high_risk_conns += n(row.high_risk_conns);
  }
}

function subtractUserAgg(map: Map<number, CandidateRow>, row: Record<string, unknown>) {
  const uid = n(row.user_id);
  const cur = map.get(uid);
  if (!cur) return;
  cur.conns -= n(row.conns);
  cur.up -= n(row.up);
  cur.down -= n(row.down);
  cur.tracker_conns -= n(row.tracker_conns);
  cur.malware_conns -= n(row.malware_conns);
  cur.phishing_conns -= n(row.phishing_conns);
  cur.fraud_conns -= n(row.fraud_conns);
  cur.scam_conns -= n(row.scam_conns);
  cur.gambling_conns -= n(row.gambling_conns);
  cur.high_risk_conns -= n(row.high_risk_conns);
  if (cur.conns <= 0) map.delete(uid);
}

function attachTrailingScanStats(
  db: DatabaseSync,
  aggMap: Map<number, CandidateRow>,
  scanFrom: number,
  scanTo: number,
  userFilter?: number[],
) {
  if (aggMap.size === 0) return;
  const applyRows = (rows: Record<string, unknown>[]) => {
    for (const r of rows) {
      const cur = aggMap.get(n(r.user_id));
      if (!cur) continue;
      cur.scan_conns = n(r.scan_conns);
      cur.scan_ports = n(r.scan_ports);
      cur.scan_ips = n(r.scan_ips);
    }
  };
  if (!userFilter) {
    applyRows(
      db
        .prepare(
          `SELECT user_id,
                  COUNT(*) AS scan_conns,
                  COUNT(DISTINCT NULLIF(dest_port, 0)) AS scan_ports,
                  COUNT(DISTINCT NULLIF(dest_ip, '')) AS scan_ips
           FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?
           GROUP BY user_id`,
        )
        .all(scanFrom, scanTo) as Record<string, unknown>[],
    );
    return;
  }
  for (const part of chunks(userFilter, 200)) {
    const ph = placeholders(part.length);
    applyRows(
      db
        .prepare(
          `SELECT user_id,
                  COUNT(*) AS scan_conns,
                  COUNT(DISTINCT NULLIF(dest_port, 0)) AS scan_ports,
                  COUNT(DISTINCT NULLIF(dest_ip, '')) AS scan_ips
           FROM samples WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id IN (${ph})
           GROUP BY user_id`,
        )
        .all(scanFrom, scanTo, ...part) as Record<string, unknown>[],
    );
  }
}

function addRawHoursToAggMap(db: DatabaseSync, aggMap: Map<number, CandidateRow>, startHr: number, endHr: number) {
  if (endHr <= startHr) return;
  const hrs = (endHr - startHr) / HOUR_MS;
  if (hrs === 1) {
    // Single exact hour: PK (user_id, hour_ts) guarantees unique user_id -> zero GROUP BY.
    const rows = db
      .prepare(
        `SELECT user_id, conns, up, down, tracker AS tracker_conns,
                malware AS malware_conns, phishing AS phishing_conns, fraud AS fraud_conns,
                scam AS scam_conns, gambling AS gambling_conns, high_risk AS high_risk_conns
         FROM rollup_hour_user
         WHERE hour_ts = ?`,
      )
      .all(startHr) as Record<string, unknown>[];
    for (const r of rows) mergeUserAgg(aggMap, r);
    return;
  }
  // When spanning >= 12 full hours, unary `+hour_ts` bypasses the secondary hour index
  // so SQLite streams the clustered PK (user_id, hour_ts) in user_id order (zero temp B-tree).
  const hrPredicate = hrs >= 12 ? "+hour_ts >= ? AND +hour_ts < ?" : "hour_ts >= ? AND hour_ts < ?";
  const rows = db
    .prepare(
      `SELECT user_id, SUM(conns) AS conns, SUM(up) AS up, SUM(down) AS down, SUM(tracker) AS tracker_conns,
              SUM(malware) AS malware_conns, SUM(phishing) AS phishing_conns, SUM(fraud) AS fraud_conns,
              SUM(scam) AS scam_conns, SUM(gambling) AS gambling_conns, SUM(high_risk) AS high_risk_conns
       FROM rollup_hour_user
       WHERE ${hrPredicate}
       GROUP BY user_id`,
    )
    .all(startHr, endHr) as Record<string, unknown>[];
  for (const r of rows) mergeUserAgg(aggMap, r);
}

/**
 * Aggregates aligned hours `[fullStart, fullEnd)` into `aggMap` in O(active users)
 * using completed-hour cumulative prefix sums (`cum[endHr] - cum[prevHr]`) plus
 * at most 1 open hour from `rollup_hour_user`.
 */
function addFullHoursToAggMap(
  db: DatabaseSync,
  aggMap: Map<number, CandidateRow>,
  fullStart: number,
  fullEnd: number,
  cumMeta: CumMeta,
) {
  if (fullEnd <= fullStart) return;
  const cumStart = Math.max(fullStart, cumMeta.validFrom);
  const cumEnd = cumMeta.maxHour != null ? Math.min(fullEnd, cumMeta.maxHour + HOUR_MS) : cumStart;

  if (cumEnd - cumStart >= 2 * HOUR_MS) {
    addRawHoursToAggMap(db, aggMap, fullStart, cumStart);

    const endHr = (
      db.prepare("SELECT MAX(hour_ts) AS h FROM rollup_hour_user_cum WHERE hour_ts < ?").get(cumEnd) as {
        h: number | null;
      }
    ).h;
    const prevHr = (
      db.prepare("SELECT MAX(hour_ts) AS h FROM rollup_hour_user_cum WHERE hour_ts < ?").get(cumStart) as {
        h: number | null;
      }
    ).h;

    if (endHr != null && (prevHr == null || endHr > prevHr)) {
      const rows =
        prevHr == null
          ? (db
              .prepare(
                `SELECT user_id, conns, up, down, tracker AS tracker_conns,
                        malware AS malware_conns, phishing AS phishing_conns, fraud AS fraud_conns,
                        scam AS scam_conns, gambling AS gambling_conns, high_risk AS high_risk_conns
                 FROM rollup_hour_user_cum
                 WHERE hour_ts = ?`,
              )
              .all(endHr) as Record<string, unknown>[])
          : (db
              .prepare(
                `SELECT e.user_id,
                        e.conns - COALESCE(p.conns, 0) AS conns,
                        e.up - COALESCE(p.up, 0) AS up,
                        e.down - COALESCE(p.down, 0) AS down,
                        e.tracker - COALESCE(p.tracker, 0) AS tracker_conns,
                        e.malware - COALESCE(p.malware, 0) AS malware_conns,
                        e.phishing - COALESCE(p.phishing, 0) AS phishing_conns,
                        e.fraud - COALESCE(p.fraud, 0) AS fraud_conns,
                        e.scam - COALESCE(p.scam, 0) AS scam_conns,
                        e.gambling - COALESCE(p.gambling, 0) AS gambling_conns,
                        e.high_risk - COALESCE(p.high_risk, 0) AS high_risk_conns
                 FROM rollup_hour_user_cum e
                 LEFT JOIN rollup_hour_user_cum p ON p.hour_ts = ? AND p.user_id = e.user_id
                 WHERE e.hour_ts = ? AND e.conns > COALESCE(p.conns, 0)`,
              )
              .all(prevHr, endHr) as Record<string, unknown>[]);
      for (const r of rows) mergeUserAgg(aggMap, r);
    }

    addRawHoursToAggMap(db, aggMap, cumEnd, fullEnd);
    return;
  }

  addRawHoursToAggMap(db, aggMap, fullStart, fullEnd);
}

function collectCandidatesFromRollups(
  db: DatabaseSync,
  slice: WindowSlice,
  scanFrom: number,
  scanTo: number,
  bounds: { isLatestWindow: boolean; minSampleBucket: number | null; from: number },
  userFilter?: number[],
): CandidateRow[] {
  const aggMap = new Map<number, CandidateRow>();
  const fullHoursCount = slice.hasFullHours ? (slice.lastFullHour - slice.firstFullHour) / HOUR_MS : 0;

  // Live full-retention fast path: when querying up to the latest data and at most
  // 6h of older samples sit before `from`, read `rollup_user_total` (~1 row/user,
  // zero GROUP BY) and subtract the small prefix `[minSampleBucket, from)` if any.
  const useTotalFastPath =
    !userFilter &&
    bounds.isLatestWindow &&
    bounds.minSampleBucket != null &&
    bounds.minSampleBucket >= bounds.from - 6 * HOUR_MS &&
    fullHoursCount >= 12;

  if (useTotalFastPath) {
    const totalRows = db
      .prepare(
        `SELECT user_id, conns, up, down, tracker AS tracker_conns,
                malware AS malware_conns, phishing AS phishing_conns, fraud AS fraud_conns,
                scam AS scam_conns, gambling AS gambling_conns, high_risk AS high_risk_conns
         FROM rollup_user_total`,
      )
      .all() as Record<string, unknown>[];
    for (const r of totalRows) mergeUserAgg(aggMap, r);

    if (bounds.minSampleBucket! < bounds.from) {
      const preSlice = splitWindow(bounds.minSampleBucket!, bounds.from);
      if (preSlice.hasFullHours) {
        const rows = db
          .prepare(
            `SELECT user_id, SUM(conns) AS conns, SUM(up) AS up, SUM(down) AS down, SUM(tracker) AS tracker_conns,
                    SUM(malware) AS malware_conns, SUM(phishing) AS phishing_conns, SUM(fraud) AS fraud_conns,
                    SUM(scam) AS scam_conns, SUM(gambling) AS gambling_conns, SUM(high_risk) AS high_risk_conns
             FROM rollup_hour_user
             WHERE hour_ts >= ? AND hour_ts < ?
             GROUP BY user_id`,
          )
          .all(preSlice.firstFullHour, preSlice.lastFullHour) as Record<string, unknown>[];
        for (const r of rows) subtractUserAgg(aggMap, r);
      }
      for (const [eFrom, eTo] of preSlice.edges) {
        const rows = db
          .prepare(
            `SELECT user_id, SUM(conns) AS conns, SUM(up) AS up, SUM(down) AS down, SUM(tracker) AS tracker_conns,
                    SUM(malware) AS malware_conns, SUM(phishing) AS phishing_conns, SUM(fraud) AS fraud_conns,
                    SUM(scam) AS scam_conns, SUM(gambling) AS gambling_conns, SUM(high_risk) AS high_risk_conns
             FROM rollup_minute_user
             WHERE bucket_ts >= ? AND bucket_ts < ?
             GROUP BY user_id`,
          )
          .all(eFrom, eTo) as Record<string, unknown>[];
        for (const r of rows) subtractUserAgg(aggMap, r);
      }
    }
  } else if (!userFilter) {
    const cumMeta = getCumMeta(db);
    let fullStart = slice.firstFullHour;
    const fullEnd = slice.lastFullHour;
    let hasFull = slice.hasFullHours;
    const addEdges: [number, number][] = [];
    const subEdges: [number, number][] = [];

    // Left-edge complement: when a partial leading hour exceeds 30m and `cum`
    // covers the extended full-hour range for free, include that hour in the
    // cumulative range and subtract its shorter `<30m` complement prefix.
    for (const [eFrom, eTo] of slice.edges) {
      const prevHr = eTo - HOUR_MS;
      const canComplement =
        hasFull &&
        eTo === fullStart &&
        eTo - eFrom > 30 * 60_000 &&
        cumMeta.maxHour != null &&
        prevHr >= cumMeta.validFrom &&
        Math.min(fullEnd, cumMeta.maxHour + HOUR_MS) - prevHr >= 2 * HOUR_MS;
      if (canComplement) {
        fullStart = prevHr;
        hasFull = true;
        if (prevHr < eFrom) subEdges.push([prevHr, eFrom]);
      } else {
        addEdges.push([eFrom, eTo]);
      }
    }

    if (hasFull) {
      addFullHoursToAggMap(db, aggMap, fullStart, fullEnd, cumMeta);
    }
    for (const [eFrom, eTo] of addEdges) {
      const rows = db
        .prepare(
          `SELECT user_id, SUM(conns) AS conns, SUM(up) AS up, SUM(down) AS down, SUM(tracker) AS tracker_conns,
                  SUM(malware) AS malware_conns, SUM(phishing) AS phishing_conns, SUM(fraud) AS fraud_conns,
                  SUM(scam) AS scam_conns, SUM(gambling) AS gambling_conns, SUM(high_risk) AS high_risk_conns
           FROM rollup_minute_user
           WHERE bucket_ts >= ? AND bucket_ts < ?
           GROUP BY user_id`,
        )
        .all(eFrom, eTo) as Record<string, unknown>[];
      for (const r of rows) mergeUserAgg(aggMap, r);
    }
    for (const [sFrom, sTo] of subEdges) {
      const rows = db
        .prepare(
          `SELECT user_id, SUM(conns) AS conns, SUM(up) AS up, SUM(down) AS down, SUM(tracker) AS tracker_conns,
                  SUM(malware) AS malware_conns, SUM(phishing) AS phishing_conns, SUM(fraud) AS fraud_conns,
                  SUM(scam) AS scam_conns, SUM(gambling) AS gambling_conns, SUM(high_risk) AS high_risk_conns
           FROM rollup_minute_user
           WHERE bucket_ts >= ? AND bucket_ts < ?
           GROUP BY user_id`,
        )
        .all(sFrom, sTo) as Record<string, unknown>[];
      for (const r of rows) subtractUserAgg(aggMap, r);
    }
  } else {
    for (const part of chunks(userFilter, 200)) {
      const ph = placeholders(part.length);
      if (slice.hasFullHours) {
        const rows = db
          .prepare(
            `SELECT user_id, SUM(conns) AS conns, SUM(up) AS up, SUM(down) AS down, SUM(tracker) AS tracker_conns,
                    SUM(malware) AS malware_conns, SUM(phishing) AS phishing_conns, SUM(fraud) AS fraud_conns,
                    SUM(scam) AS scam_conns, SUM(gambling) AS gambling_conns, SUM(high_risk) AS high_risk_conns
             FROM rollup_hour_user
             WHERE user_id IN (${ph}) AND hour_ts >= ? AND hour_ts < ?
             GROUP BY user_id`,
          )
          .all(...part, slice.firstFullHour, slice.lastFullHour) as Record<string, unknown>[];
        for (const r of rows) mergeUserAgg(aggMap, r);
      }
      for (const [eFrom, eTo] of slice.edges) {
        const rows = db
          .prepare(
            `SELECT user_id, SUM(conns) AS conns, SUM(up) AS up, SUM(down) AS down, SUM(tracker) AS tracker_conns,
                    SUM(malware) AS malware_conns, SUM(phishing) AS phishing_conns, SUM(fraud) AS fraud_conns,
                    SUM(scam) AS scam_conns, SUM(gambling) AS gambling_conns, SUM(high_risk) AS high_risk_conns
             FROM rollup_minute_user
             WHERE user_id IN (${ph}) AND bucket_ts >= ? AND bucket_ts < ?
             GROUP BY user_id`,
          )
          .all(...part, eFrom, eTo) as Record<string, unknown>[];
        for (const r of rows) mergeUserAgg(aggMap, r);
      }
    }
  }

  attachTrailingScanStats(db, aggMap, scanFrom, scanTo, userFilter);

  const filtered: CandidateRow[] = [];
  for (const c of aggMap.values()) {
    const { matches, weight } = computeCandidateBehaviorWeight(c);
    if (!matches) continue;
    c.behavior_weight = weight;
    filtered.push(c);
  }
  filtered.sort(compareCandidates);
  return filtered.slice(0, 500);
}

export function getAwareness(query: AwarenessQuery, now = Date.now()): AwarenessDTO {
  const db = openDb();
  try {
    ensureTrackerDomains();
  } catch {
    /* tracker list may be missing; matching simply yields nothing */
  }
  ensureRollupsSynced(db);

  const to = Math.floor(now / 60_000) * 60_000;
  const from = to - AWARENESS_RANGE_MS[query.range];
  const globalBounds = db
    .prepare("SELECT (SELECT MIN(bucket_ts) FROM samples) AS a, (SELECT MAX(bucket_ts) FROM samples) AS b")
    .get() as { a: number | null; b: number | null };
  const minSampleBucket = globalBounds.a;
  const maxSampleBucket = globalBounds.b;
  const isLatestWindow = maxSampleBucket == null || maxSampleBucket < to;
  const slice = splitWindowBounded(from, to, minSampleBucket, maxSampleBucket);
  const warnings: string[] = [];

  // ── Fleet totals (rollup_hour_fleet + edge rollup_minute_user + latest) ──
  let samples = 0;
  let sampledUp = 0;
  let sampledDown = 0;
  let trackerConnections = 0;

  if (slice.hasFullHours) {
    const hr = db
      .prepare(
        `SELECT COALESCE(SUM(samples),0) AS samples, COALESCE(SUM(up),0) AS up,
                COALESCE(SUM(down),0) AS down, COALESCE(SUM(tracker),0) AS tracker
         FROM rollup_hour_fleet WHERE hour_ts >= ? AND hour_ts < ?`,
      )
      .get(slice.firstFullHour, slice.lastFullHour) as Record<string, unknown>;
    samples += n(hr.samples);
    sampledUp += n(hr.up);
    sampledDown += n(hr.down);
    trackerConnections += n(hr.tracker);
  }
  for (const [eFrom, eTo] of slice.edges) {
    const ed = db
      .prepare(
        `SELECT COALESCE(SUM(conns),0) AS samples, COALESCE(SUM(up),0) AS up,
                COALESCE(SUM(down),0) AS down, COALESCE(SUM(tracker),0) AS tracker
         FROM rollup_minute_user WHERE bucket_ts >= ? AND bucket_ts < ?`,
      )
      .get(eFrom, eTo) as Record<string, unknown>;
    samples += n(ed.samples);
    sampledUp += n(ed.up);
    sampledDown += n(ed.down);
    trackerConnections += n(ed.tracker);
  }

  let fleetUsers = 0;
  let fleetTrackerUsers = 0;
  let fleetHosts = 0;
  let fleetTrackerDomains = 0;
  if (samples > 0) {
    if (isLatestWindow) {
      fleetUsers = n(
        (db.prepare("SELECT COUNT(*) AS c FROM rollup_user_latest WHERE last_bucket >= ?").get(from) as { c: number })
          .c,
      );
      fleetTrackerUsers = n(
        (
          db.prepare("SELECT COUNT(*) AS c FROM rollup_user_latest WHERE last_tracker_bucket >= ?").get(from) as {
            c: number;
          }
        ).c,
      );
      fleetHosts = n(
        (db.prepare("SELECT COUNT(*) AS c FROM rollup_host_latest WHERE last_bucket >= ?").get(from) as { c: number })
          .c,
      );
      fleetTrackerDomains = n(
        (db.prepare("SELECT COUNT(*) AS c FROM rollup_domain_latest WHERE last_bucket >= ?").get(from) as { c: number })
          .c,
      );
    } else {
      const exactFleet = db
        .prepare(
          `SELECT COUNT(DISTINCT user_id) AS users,
                  COUNT(DISTINCT CASE WHEN tracker = 1 THEN user_id END) AS tracker_users,
                  COUNT(DISTINCT host) AS hosts,
                  COUNT(DISTINCT CASE WHEN tracker = 1 AND tracker_domain <> '' THEN tracker_domain END) AS tracker_domains
           FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?`,
        )
        .get(from, to) as Record<string, unknown>;
      fleetUsers = n(exactFleet.users);
      fleetTrackerUsers = n(exactFleet.tracker_users);
      fleetHosts = n(exactFleet.hosts);
      fleetTrackerDomains = n(exactFleet.tracker_domains);
    }
  }

  const cyclesOk = n(
    (db.prepare("SELECT COUNT(*) AS c FROM cycles WHERE ok = 1 AND bucket_ts >= ? AND bucket_ts < ?").get(from, to) as {
      c: number;
    }).c,
  );
  const spanRow = db
    .prepare(
      `SELECT (SELECT MIN(bucket_ts) FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?) AS a,
              (SELECT MAX(bucket_ts) FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?) AS b`,
    )
    .get(from, to, from, to) as { a: number | null; b: number | null };
  const exactRow = db
    .prepare(
      "SELECT COUNT(*) AS minutes, COALESCE(SUM(total),0) AS total, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down FROM totals WHERE bucket_ts >= ? AND bucket_ts < ?",
    )
    .get(from, to) as Record<string, unknown>;

  const expectedCycles = Math.round(AWARENESS_RANGE_MS[query.range] / 60_000);

  // ── Trend (rollup_hour_fleet / rollup_15m_fleet / rollup_5m_fleet + tiny partial edges) ──
  const span = trendSpan(query.range);
  let trend: { ts: number; sampled: number; tracker: number; users: number; trackerUsers: number }[] = [];
  if (samples > 0) {
    const [fleetTable, fleetCol] =
      span === HOUR_MS
        ? (["rollup_hour_fleet", "hour_ts"] as const)
        : span === 15 * 60_000
          ? (["rollup_15m_fleet", "bucket_ts"] as const)
          : (["rollup_5m_fleet", "bucket_ts"] as const);
    const tSlice = splitSpanBounded(from, to, span, minSampleBucket, maxSampleBucket);
    const byTs = new Map<number, { ts: number; sampled: number; tracker: number; users: number; trackerUsers: number }>();
    if (tSlice.hasFull) {
      const rows = db
        .prepare(
          `SELECT ${fleetCol} AS ts, samples AS sampled, tracker, users, tracker_users
           FROM ${fleetTable} WHERE ${fleetCol} >= ? AND ${fleetCol} < ? ORDER BY ${fleetCol} ASC`,
        )
        .all(tSlice.firstFull, tSlice.lastFull) as Record<string, unknown>[];
      for (const r of rows) {
        const ts = n(r.ts);
        byTs.set(ts, {
          ts,
          sampled: n(r.sampled),
          tracker: n(r.tracker),
          users: n(r.users),
          trackerUsers: n(r.tracker_users),
        });
      }
    }
    for (const [eFrom, eTo] of tSlice.edges) {
      const rows = db
        .prepare(
          `SELECT CAST(bucket_ts / ? AS INTEGER) * ? AS ts,
                  SUM(conns) AS sampled, SUM(tracker) AS tracker,
                  COUNT(DISTINCT user_id) AS users,
                  COUNT(DISTINCT CASE WHEN tracker > 0 THEN user_id END) AS tracker_users
           FROM rollup_minute_user WHERE bucket_ts >= ? AND bucket_ts < ?
           GROUP BY ts ORDER BY ts ASC`,
        )
        .all(span, span, eFrom, eTo) as Record<string, unknown>[];
      for (const r of rows) {
        const ts = n(r.ts);
        byTs.set(ts, {
          ts,
          sampled: n(r.sampled),
          tracker: n(r.tracker),
          users: n(r.users),
          trackerUsers: n(r.tracker_users),
        });
      }
    }
    trend = [...byTs.values()].sort((a, b) => a.ts - b.ts);
  }

  // ── Tracker domain ranking (2-phase: top 20 counts first, then users for those 20) ──
  const topDomains: AwarenessDomainDTO[] = [];
  if (trackerConnections > 0) {
    const domTotals = new Map<string, { host: string; category: string; conns: number; up: number; down: number }>();
    const addDomRow = (r: Record<string, unknown>) => {
      const host = String(r.tracker_domain);
      const category = String(r.category);
      const key = `${host}\0${category}`;
      const cur = domTotals.get(key);
      if (!cur) {
        domTotals.set(key, { host, category, conns: n(r.conns), up: n(r.up), down: n(r.down) });
      } else {
        cur.conns += n(r.conns);
        cur.up += n(r.up);
        cur.down += n(r.down);
      }
    };
    if (slice.hasFullHours) {
      const rows = db
        .prepare(
          `SELECT tracker_domain, category, SUM(conns) AS conns, SUM(up) AS up, SUM(down) AS down
           FROM rollup_hour_domain_agg WHERE hour_ts >= ? AND hour_ts < ?
           GROUP BY tracker_domain, category`,
        )
        .all(slice.firstFullHour, slice.lastFullHour) as Record<string, unknown>[];
      for (const r of rows) addDomRow(r);
    }
    for (const [eFrom, eTo] of slice.edges) {
      const rows = db
        .prepare(
          `SELECT tracker_domain, category, SUM(conns) AS conns, SUM(up) AS up, SUM(down) AS down
           FROM rollup_minute_domain WHERE bucket_ts >= ? AND bucket_ts < ?
           GROUP BY tracker_domain, category`,
        )
        .all(eFrom, eTo) as Record<string, unknown>[];
      for (const r of rows) addDomRow(r);
    }
    const ranked20 = [...domTotals.values()]
      .sort((a, b) => b.conns - a.conns || a.host.localeCompare(b.host) || a.category.localeCompare(b.category))
      .slice(0, 20);
    if (ranked20.length > 0) {
      if (isLatestWindow) {
        const userStmt = db.prepare(
          "SELECT COUNT(*) AS u FROM rollup_user_domain_latest WHERE tracker_domain = ? AND category = ? AND last_bucket >= ?",
        );
        for (const d of ranked20) {
          const u = n((userStmt.get(d.host, d.category, from) as { u: number }).u);
          topDomains.push({
            host: d.host,
            category: d.category,
            tracker: true,
            connections: d.conns,
            users: u,
            up: d.up,
            down: d.down,
          });
        }
      } else {
        const hrStmt = db.prepare(
          "SELECT DISTINCT user_id FROM rollup_hour_domain WHERE tracker_domain = ? AND category = ? AND hour_ts >= ? AND hour_ts < ?",
        );
        const minStmt = db.prepare(
          "SELECT DISTINCT user_id FROM rollup_minute_domain WHERE tracker_domain = ? AND category = ? AND bucket_ts >= ? AND bucket_ts < ?",
        );
        for (const d of ranked20) {
          const usersSet = new Set<number>();
          if (slice.hasFullHours) {
            for (const r of hrStmt.all(d.host, d.category, slice.firstFullHour, slice.lastFullHour) as {
              user_id: number;
            }[]) {
              usersSet.add(n(r.user_id));
            }
          }
          for (const [eFrom, eTo] of slice.edges) {
            for (const r of minStmt.all(d.host, d.category, eFrom, eTo) as { user_id: number }[]) {
              usersSet.add(n(r.user_id));
            }
          }
          topDomains.push({
            host: d.host,
            category: d.category,
            tracker: true,
            connections: d.conns,
            users: usersSet.size,
            up: d.up,
            down: d.down,
          });
        }
      }
    }
  }

  // ── User ranking ─────────────────────────────────────────────────────────
  const scanFrom = Math.max(from, to - 10 * 60_000);
  const candBounds = { isLatestWindow, minSampleBucket, from };
  let candidates: CandidateRow[] = [];
  if (samples > 0) {
    if (!query.search) {
      candidates = collectCandidatesFromRollups(db, slice, scanFrom, to, candBounds);
    } else if (/^\d{1,12}$/.test(query.search)) {
      candidates = collectCandidatesFromRollups(db, slice, scanFrom, to, candBounds, [Number(query.search)]);
    } else {
      const isIp = /^\d{1,3}(?:\.\d{1,3}){1,3}\.?$/.test(query.search) || query.search.includes(":");
      const matchParam: SqlParam = isIp
        ? `${escapeLike(query.search)}%`
        : `%${escapeLike(query.search.toLowerCase())}%`;
      const matchedSet = new Set<number>();
      if (isIp) {
        if (slice.hasFullHours) {
          for (const r of db
            .prepare(
              `SELECT DISTINCT user_id FROM rollup_hour_user_ip
               WHERE hour_ts >= ? AND hour_ts < ? AND user_ip LIKE ? ESCAPE '\\' LIMIT 2000`,
            )
            .all(slice.firstFullHour, slice.lastFullHour, matchParam) as { user_id: number }[]) {
            matchedSet.add(n(r.user_id));
          }
        }
        for (const [eFrom, eTo] of slice.edges) {
          if (matchedSet.size >= 2000) break;
          for (const r of db
            .prepare(
              `SELECT DISTINCT user_id FROM samples
               WHERE bucket_ts >= ? AND bucket_ts < ? AND user_ip LIKE ? ESCAPE '\\' LIMIT 2000`,
            )
            .all(eFrom, eTo, matchParam) as { user_id: number }[]) {
            matchedSet.add(n(r.user_id));
            if (matchedSet.size >= 2000) break;
          }
        }
      } else if (isLatestWindow) {
        for (const r of db
          .prepare(
            `SELECT DISTINCT user_id FROM rollup_user_host_latest
             WHERE last_bucket >= ? AND host LIKE ? ESCAPE '\\' LIMIT 2000`,
          )
          .all(from, matchParam) as { user_id: number }[]) {
          matchedSet.add(n(r.user_id));
        }
      } else {
        for (const r of db
          .prepare(
            `SELECT DISTINCT user_id FROM samples
             WHERE bucket_ts >= ? AND bucket_ts < ? AND host LIKE ? ESCAPE '\\' LIMIT 2000`,
          )
          .all(from, to, matchParam) as { user_id: number }[]) {
          matchedSet.add(n(r.user_id));
        }
      }
      if (matchedSet.size > 0) {
        candidates = collectCandidatesFromRollups(db, slice, scanFrom, to, candBounds, [...matchedSet]);
      }
    }
  }

  // ── Candidate domain diversity (from rollups) + score-pruned host diversity ─
  const candidateIds = candidates.map((c) => c.user_id);
  const domainDetailMap = new Map<number, DomainDetailRow>();
  if (candidateIds.length > 0) {
    if (isLatestWindow) {
      for (const part of chunks(candidateIds, 200)) {
        const rows = db
          .prepare(
            `SELECT user_id,
                    COUNT(DISTINCT tracker_domain) AS tracker_domains,
                    COUNT(DISTINCT CASE WHEN category IN ${HIGH_RISK_CAT_SQL} THEN tracker_domain END) AS high_risk_domains
             FROM rollup_user_domain_latest
             WHERE user_id IN (${placeholders(part.length)}) AND last_bucket >= ?
             GROUP BY user_id`,
          )
          .all(...part, from) as Record<string, unknown>[];
        for (const r of rows) {
          domainDetailMap.set(n(r.user_id), {
            tracker_domains: n(r.tracker_domains),
            high_risk_domains: n(r.high_risk_domains),
          });
        }
      }
    } else {
      for (const part of chunks(candidateIds, 200)) {
        const ph = placeholders(part.length);
        const perUserAll = new Map<number, Set<string>>();
        const perUserHigh = new Map<number, Set<string>>();
        const highSet = new Set(["malware", "phishing", "fraud", "scam", "gambling"]);
        const addPair = (uid: number, td: string, cat: string) => {
          let s = perUserAll.get(uid);
          if (!s) {
            s = new Set();
            perUserAll.set(uid, s);
          }
          s.add(td);
          if (highSet.has(cat)) {
            let hs = perUserHigh.get(uid);
            if (!hs) {
              hs = new Set();
              perUserHigh.set(uid, hs);
            }
            hs.add(td);
          }
        };
        if (slice.hasFullHours) {
          for (const r of db
            .prepare(
              `SELECT user_id, tracker_domain, category FROM rollup_hour_domain
               WHERE user_id IN (${ph}) AND hour_ts >= ? AND hour_ts < ?`,
            )
            .all(...part, slice.firstFullHour, slice.lastFullHour) as {
            user_id: number;
            tracker_domain: string;
            category: string;
          }[]) {
            addPair(n(r.user_id), r.tracker_domain, r.category);
          }
        }
        for (const [eFrom, eTo] of slice.edges) {
          for (const r of db
            .prepare(
              `SELECT user_id, tracker_domain, category FROM rollup_minute_domain
               WHERE user_id IN (${ph}) AND bucket_ts >= ? AND bucket_ts < ?`,
            )
            .all(...part, eFrom, eTo) as { user_id: number; tracker_domain: string; category: string }[]) {
            addPair(n(r.user_id), r.tracker_domain, r.category);
          }
        }
        for (const uid of part) {
          const allS = perUserAll.get(uid);
          if (allS) {
            domainDetailMap.set(uid, {
              tracker_domains: allS.size,
              high_risk_domains: perUserHigh.get(uid)?.size ?? 0,
            });
          }
        }
      }
    }
  }

  // Exact upper-bound pruning for distinctHosts: hostDiversity contributes at most +3 pts
  // (use +4 safety margin), so only boundary candidates need COUNT(DISTINCT host).
  const minScore = Math.max(1, query.minScore);
  const preScored = candidates.map((c) => {
    const dd = domainDetailMap.get(c.user_id) ?? { tracker_domains: 0, high_risk_domains: 0 };
    const events = detectBehaviorEvents({
      connections: c.conns,
      up: c.up,
      down: c.down,
      distinctPorts: c.scan_ports,
      distinctIps: c.scan_ips,
      scanConnections: c.scan_conns,
    });
    const baseScore = scoreRiskValue({
      connections: c.conns,
      trackerConnections: c.tracker_conns,
      trackerDomains: dd.tracker_domains,
      distinctHosts: 0,
      up: c.up,
      down: c.down,
      highRiskDomains: dd.high_risk_domains,
      behaviorEvents: events.map((e) => e.category),
      categories: {
        malware: c.malware_conns,
        phishing: c.phishing_conns,
        fraud: c.fraud_conns,
        scam: c.scam_conns,
        gambling: c.gambling_conns,
      },
    });
    return { row: c, dd, events, baseScore };
  });
  preScored.sort(
    (a, b) =>
      b.baseScore - a.baseScore ||
      b.row.tracker_conns - a.row.tracker_conns ||
      b.row.conns - a.row.conns,
  );
  const cutoff =
    preScored.length >= query.limit ? Math.max(minScore, preScored[query.limit - 1].baseScore) : minScore;
  const hostCandidates = preScored.filter((item) => item.baseScore + 4 >= cutoff);
  const hostCountMap = new Map<number, number>();
  if (hostCandidates.length > 0) {
    const needIds = hostCandidates.map((x) => x.row.user_id);
    for (const part of chunks(needIds, 200)) {
      const ph = placeholders(part.length);
      const rows = isLatestWindow
        ? (db
            .prepare(
              `SELECT user_id, COUNT(*) AS hosts FROM rollup_user_host_latest
               WHERE user_id IN (${ph}) AND last_bucket >= ? GROUP BY user_id`,
            )
            .all(...part, from) as Record<string, unknown>[])
        : (db
            .prepare(
              `SELECT user_id, COUNT(DISTINCT host) AS hosts FROM samples
               WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id IN (${ph}) GROUP BY user_id`,
            )
            .all(from, to, ...part) as Record<string, unknown>[]);
      for (const r of rows) hostCountMap.set(n(r.user_id), n(r.hosts));
    }
  }

  // Rank with numeric-only scoreRiskValue() and defer full scoreRisk() (reason &
  // locale-formatted breakdown allocation) until after slicing to the visible page.
  const ranked = hostCandidates
    .map((item) => {
      const hosts = hostCountMap.get(item.row.user_id) ?? 0;
      const score = scoreRiskValue({
        connections: item.row.conns,
        trackerConnections: item.row.tracker_conns,
        trackerDomains: item.dd.tracker_domains,
        distinctHosts: hosts,
        up: item.row.up,
        down: item.row.down,
        highRiskDomains: item.dd.high_risk_domains,
        behaviorEvents: item.events.map((e) => e.category),
        categories: {
          malware: item.row.malware_conns,
          phishing: item.row.phishing_conns,
          fraud: item.row.fraud_conns,
          scam: item.row.scam_conns,
          gambling: item.row.gambling_conns,
        },
      });
      return { item, hosts, score };
    })
    .filter((s) => s.score >= minScore);
  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      b.item.row.tracker_conns - a.item.row.tracker_conns ||
      b.item.row.conns - a.item.row.conns,
  );
  const top = ranked.slice(0, query.limit).map(({ item, hosts }) => ({
    row: item.row,
    detail: {
      tracker_domains: item.dd.tracker_domains,
      high_risk_domains: item.dd.high_risk_domains,
      hosts,
    },
    risk: scoreRisk({
      connections: item.row.conns,
      trackerConnections: item.row.tracker_conns,
      trackerDomains: item.dd.tracker_domains,
      distinctHosts: hosts,
      up: item.row.up,
      down: item.row.down,
      highRiskDomains: item.dd.high_risk_domains,
      behaviorEvents: item.events.map((e) => e.category),
      categories: {
        malware: item.row.malware_conns,
        phishing: item.row.phishing_conns,
        fraud: item.row.fraud_conns,
        scam: item.row.scam_conns,
        gambling: item.row.gambling_conns,
      },
    }),
    events: item.events,
  }));
  const topIds = top.map((t) => t.row.user_id);

  // ── Details for the visible page (all from rollups / narrow trailing window) ─
  const ipMap = new Map<number, string[]>();
  const nodeMap = new Map<number, number[]>();
  const domainMap = new Map<number, AwarenessDomainDTO[]>();
  const categoryMap = new Map<number, Map<string, number>>();
  const recentRows = new Map<number, RecentMinuteRow[]>();
  const recent10 = new Map<number, { tracker: number; domains: number }>();

  for (const part of chunks(topIds, 200)) {
    const ph = placeholders(part.length);

    // IP + node attribution from rollup_hour_user_ip + edge samples
    const ipAgg = new Map<string, { uid: number; ip: string; nodeId: number; c: number }>();
    const addIp = (uid: number, ip: string, nodeId: number, c: number) => {
      const k = `${uid}\0${ip}\0${nodeId}`;
      const cur = ipAgg.get(k);
      if (cur) cur.c += c;
      else ipAgg.set(k, { uid, ip, nodeId, c });
    };
    if (slice.hasFullHours) {
      const rows = db
        .prepare(
          `SELECT user_id, user_ip, node_id, SUM(conns) AS c
           FROM rollup_hour_user_ip
           WHERE user_id IN (${ph}) AND hour_ts >= ? AND hour_ts < ?
           GROUP BY user_id, user_ip, node_id`,
        )
        .all(...part, slice.firstFullHour, slice.lastFullHour) as Record<string, unknown>[];
      for (const r of rows) addIp(n(r.user_id), String(r.user_ip ?? ""), n(r.node_id), n(r.c));
    }
    for (const [eFrom, eTo] of slice.edges) {
      const rows = db
        .prepare(
          `SELECT user_id, user_ip, node_id, COUNT(*) AS c
           FROM samples WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id IN (${ph})
           GROUP BY user_id, user_ip, node_id`,
        )
        .all(eFrom, eTo, ...part) as Record<string, unknown>[];
      for (const r of rows) addIp(n(r.user_id), String(r.user_ip ?? ""), n(r.node_id), n(r.c));
    }
    const ipList = [...ipAgg.values()].sort((a, b) => a.uid - b.uid || b.c - a.c);
    for (const r of ipList) {
      if (r.ip && ipMap.get(r.uid)?.length !== 2 && !(ipMap.get(r.uid) ?? []).includes(r.ip)) {
        const list = ipMap.get(r.uid) ?? [];
        list.push(r.ip);
        ipMap.set(r.uid, list);
      }
      const nodes = nodeMap.get(r.uid) ?? [];
      if (nodes.length < 2 && !nodes.includes(r.nodeId)) {
        nodes.push(r.nodeId);
        nodeMap.set(r.uid, nodes);
      }
    }

    // Per-user tracker domains + category counts from rollup_hour_domain + edge rollup_minute_domain
    const domAgg = new Map<string, { uid: number; host: string; cat: string; conns: number; up: number; down: number }>();
    const addUserDom = (r: Record<string, unknown>) => {
      const uid = n(r.user_id);
      const host = String(r.host);
      const cat = String(r.category);
      const k = `${uid}\0${host}\0${cat}`;
      const cur = domAgg.get(k);
      if (cur) {
        cur.conns += n(r.conns);
        cur.up += n(r.up);
        cur.down += n(r.down);
      } else {
        domAgg.set(k, { uid, host, cat, conns: n(r.conns), up: n(r.up), down: n(r.down) });
      }
    };
    if (slice.hasFullHours) {
      const rows = db
        .prepare(
          `SELECT user_id, tracker_domain AS host, category, SUM(conns) AS conns, SUM(up) AS up, SUM(down) AS down
           FROM rollup_hour_domain
           WHERE user_id IN (${ph}) AND hour_ts >= ? AND hour_ts < ?
           GROUP BY user_id, tracker_domain, category`,
        )
        .all(...part, slice.firstFullHour, slice.lastFullHour) as Record<string, unknown>[];
      for (const r of rows) addUserDom(r);
    }
    for (const [eFrom, eTo] of slice.edges) {
      const rows = db
        .prepare(
          `SELECT user_id, tracker_domain AS host, category, SUM(conns) AS conns, SUM(up) AS up, SUM(down) AS down
           FROM rollup_minute_domain
           WHERE user_id IN (${ph}) AND bucket_ts >= ? AND bucket_ts < ?
           GROUP BY user_id, tracker_domain, category`,
        )
        .all(...part, eFrom, eTo) as Record<string, unknown>[];
      for (const r of rows) addUserDom(r);
    }
    const domSorted = [...domAgg.values()].sort(
      (a, b) => a.uid - b.uid || b.conns - a.conns || a.host.localeCompare(b.host) || a.cat.localeCompare(b.cat),
    );
    const seenDomains = new Map<number, Set<string>>();
    for (const r of domSorted) {
      const cats = categoryMap.get(r.uid) ?? new Map<string, number>();
      cats.set(r.cat, (cats.get(r.cat) ?? 0) + r.conns);
      categoryMap.set(r.uid, cats);

      const seen = seenDomains.get(r.uid) ?? new Set<string>();
      if (seen.has(r.host)) continue;
      seen.add(r.host);
      seenDomains.set(r.uid, seen);
      const list = domainMap.get(r.uid) ?? [];
      if (list.length < 12) {
        list.push({
          host: r.host,
          category: r.cat,
          tracker: true,
          connections: r.conns,
          up: r.up,
          down: r.down,
        });
        domainMap.set(r.uid, list);
      }
    }
  }

  // Rolling 10-minute peak over the last hour — direct read from rollup_minute_user!
  const recentFrom = Math.max(from, to - 60 * 60_000);
  for (const part of chunks(topIds, 200)) {
    const ph = placeholders(part.length);
    const rows = db
      .prepare(
        `SELECT user_id, bucket_ts, conns, up, down, tracker, malware, phishing, fraud, scam, gambling,
                td, high_risk_td, hosts, ports, ips
         FROM rollup_minute_user
         WHERE user_id IN (${ph}) AND bucket_ts >= ? AND bucket_ts < ?
         ORDER BY user_id, bucket_ts`,
      )
      .all(...part, recentFrom, to) as Record<string, unknown>[];
    for (const r of rows) {
      const uid = n(r.user_id);
      const list = recentRows.get(uid) ?? [];
      list.push({
        bucket: n(r.bucket_ts),
        conns: n(r.conns),
        up: n(r.up),
        down: n(r.down),
        tracker: n(r.tracker),
        malware: n(r.malware),
        phishing: n(r.phishing),
        fraud: n(r.fraud),
        scam: n(r.scam),
        gambling: n(r.gambling),
        td: n(r.td),
        highRiskTd: n(r.high_risk_td),
        hosts: n(r.hosts),
        ports: n(r.ports),
        ips: n(r.ips),
      });
      recentRows.set(uid, list);
    }
  }

  // Exact 10-minute tracker signals for the "priority" flag (exclude
  // informational card3ds entries so ordinary 3DS traffic does not flag priority).
  const tenFrom = Math.max(from, to - 10 * 60_000);
  for (const part of chunks(topIds, 200)) {
    const ph = placeholders(part.length);
    const rows = db
      .prepare(
        `SELECT user_id,
                COALESCE(SUM(CASE WHEN tracker = 1 AND category <> 'card3ds' THEN 1 ELSE 0 END),0) AS tracker,
                COUNT(DISTINCT CASE WHEN tracker = 1 AND category <> 'card3ds' THEN tracker_domain END) AS td
         FROM samples WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id IN (${ph})
         GROUP BY user_id`,
      )
      .all(tenFrom, to, ...part) as Record<string, unknown>[];
    for (const r of rows) recent10.set(n(r.user_id), { tracker: n(r.tracker), domains: n(r.td) });
  }

  function peakScore(uid: number, trailingScan: { conns: number; ports: number; ips: number }): number {
    const list = recentRows.get(uid) ?? [];
    if (list.length === 0) return 0;
    const byMinute = new Map(list.map((r) => [r.bucket, r]));
    const firstBucket = Math.floor(recentFrom / 60_000) * 60_000;
    const lastBucket = to - 60_000;
    const windowMs = 10 * 60_000;
    const trailingStart = Math.max(firstBucket, to - windowMs);
    let best = 0;
    for (let start = firstBucket; start <= lastBucket; start += 60_000) {
      let conns = 0;
      let tracker = 0;
      let malware = 0;
      let phishing = 0;
      let fraud = 0;
      let scam = 0;
      let gambling = 0;
      let up = 0;
      let down = 0;
      let td = 0;
      let highRiskTd = 0;
      let hosts = 0;
      let ports = 0;
      let ips = 0;
      for (let m = start; m < start + windowMs && m <= lastBucket; m += 60_000) {
        const r = byMinute.get(m);
        if (!r) continue;
        conns += r.conns;
        tracker += r.tracker;
        malware += r.malware;
        phishing += r.phishing;
        fraud += r.fraud;
        scam += r.scam;
        gambling += r.gambling;
        up += r.up;
        down += r.down;
        td = Math.max(td, r.td);
        highRiskTd = Math.max(highRiskTd, r.highRiskTd);
        hosts = Math.max(hosts, r.hosts);
        ports = Math.max(ports, r.ports);
        ips = Math.max(ips, r.ips);
      }
      if (conns === 0) continue;
      const isTrailing = start === trailingStart;
      const winEvents = detectBehaviorEvents({
        connections: conns,
        up,
        down,
        distinctPorts: isTrailing ? Math.max(ports, trailingScan.ports) : ports,
        distinctIps: isTrailing ? Math.max(ips, trailingScan.ips) : ips,
        scanConnections: isTrailing ? Math.max(conns, trailingScan.conns) : conns,
      });
      const s = scoreRiskValue({
        connections: conns,
        trackerConnections: tracker,
        trackerDomains: td,
        distinctHosts: hosts,
        up,
        down,
        highRiskDomains: highRiskTd,
        behaviorEvents: winEvents.map((e) => e.category),
        categories: { malware, phishing, fraud, scam, gambling },
      });
      if (s > best) best = s;
    }
    return best;
  }

  const users: AwarenessUserDTO[] = top.map((item, index) => {
    const uid = item.row.user_id;
    const domains = domainMap.get(uid) ?? [];
    const cats = [...(categoryMap.get(uid) ?? new Map<string, number>()).entries()]
      .map(([category, connections]) => ({ category, connections }))
      .sort((a, b) => b.connections - a.connections);
    const peak = peakScore(uid, {
      conns: item.row.scan_conns,
      ports: item.row.scan_ports,
      ips: item.row.scan_ips,
    });
    const r10 = recent10.get(uid) ?? { tracker: 0, domains: 0 };
    const priority = r10.domains >= 3 || r10.tracker >= 50 || peak >= 80 || item.events.length > 0;
    return {
      rank: index + 1,
      userId: uid,
      userIps: ipMap.get(uid) ?? [],
      nodeIds: nodeMap.get(uid) ?? [],
      connections: item.row.conns,
      up: item.row.up,
      down: item.row.down,
      trackerConnections: item.row.tracker_conns,
      trackerShare: item.risk.trackerShare,
      trackerDomains: item.detail.tracker_domains,
      distinctHosts: item.detail.hosts,
      score: item.risk.score,
      level: item.risk.level,
      peakScore10m: peak,
      trackerDomains10m: r10.domains,
      trackerConnections10m: r10.tracker,
      priority,
      reasons: item.risk.reasons,
      breakdown: item.risk.breakdown,
      topDomain: domains[0]?.host ?? null,
      topDomains: domains,
      categories: cats,
      events: item.events,
    };
  });

  // ── Warnings ─────────────────────────────────────────────────────────────
  const collector = collectorStatus();
  if (!collector.enabled) {
    warnings.push("本地历史采集已关闭（COLLECTOR_ENABLED=0 或 SOGA_DB_DISABLED=1），页面仅显示已有历史数据");
  }
  if (samples === 0) {
    warnings.push("本地历史库在所选窗口内暂无采样数据：采集器每分钟尝试一次，面板访问日志后端恢复后会自动补齐最近窗口");
  }
  if (collector.lastError && now - collector.lastErrorAt < 15 * 60_000) {
    warnings.push(`最近一次采集失败（${formatShortDateTime(collector.lastErrorAt)}）：${collector.lastError}`);
  }
  if (spanRow.a != null && spanRow.a > from && samples > 0) {
    warnings.push(`本地历史自 ${formatShortDateTime(spanRow.a)} 起累积，所选 ${labelForRange(query.range)} 窗口的前段尚无数据`);
  }
  const coverage = expectedCycles > 0 ? Math.min(1, cyclesOk / expectedCycles) : 0;
  if (samples > 0 && coverage < 0.7 && (spanRow.a == null || spanRow.a <= from)) {
    warnings.push(`当前窗口采集覆盖 ${(coverage * 100).toFixed(1)}%（${cyclesOk} / ${expectedCycles} 分钟），部分时段无数据`);
  }

  return {
    generatedAt: now,
    range: query.range,
    from,
    to,
    coverage: {
      samples,
      cyclesOk,
      expectedCycles,
      coverage,
      firstBucket: spanRow.a,
      lastBucket: spanRow.b,
      exact:
        n(exactRow.minutes) > 0
          ? { minutes: n(exactRow.minutes), total: n(exactRow.total), up: n(exactRow.up), down: n(exactRow.down) }
          : null,
    },
    fleet: {
      sampledConnections: samples,
      sampledUp,
      sampledDown,
      trackerConnections,
      trackerShare: samples > 0 ? trackerConnections / samples : 0,
      users: fleetUsers,
      trackerUsers: fleetTrackerUsers,
      hosts: fleetHosts,
      trackerDomains: fleetTrackerDomains,
    },
    trend,
    users,
    topDomains,
    collector,
    trackerList: { count: collector.trackerDomains },
    warnings,
  };
}

const AWARENESS_TTL_MS = 30_000;

/**
 * Cached entry point for `/api/awareness`. Invalidated automatically whenever
 * the collector commits or purges samples (`awareness:` memo prefix).
 */
export async function getAwarenessCached(
  query: AwarenessQuery,
  opts: { fresh?: boolean } = {},
): Promise<AwarenessDTO> {
  const key = `awareness:${query.range}|${query.search}|${query.minScore}|${query.limit}`;
  const res = await memo(key, AWARENESS_TTL_MS, async () => getAwareness(query), { fresh: opts.fresh });
  return res.data;
}
