import "server-only";
import type { DatabaseSync } from "node:sqlite";

const MINUTE_MS = 60_000;
const FIVE_MIN_MS = 5 * MINUTE_MS;
const FIFTEEN_MIN_MS = 15 * MINUTE_MS;
const HOUR_MS = 3_600_000;
const META_BACKFILL = "rollup_needs_backfill";
const META_LATEST_STALE = "rollup_latest_stale";
const META_CUM_MAX_HOUR = "rollup_cum_max_hour";
const META_CUM_VALID_FROM = "rollup_cum_valid_from";

export type WindowSlice = {
  from: number;
  to: number;
  firstFullHour: number;
  lastFullHour: number;
  hasFullHours: boolean;
  edges: [number, number][];
};

export type SpanSlice = {
  from: number;
  to: number;
  firstFull: number;
  lastFull: number;
  hasFull: boolean;
  edges: [number, number][];
};

export type CumMeta = {
  maxHour: number | null;
  validFrom: number;
};

function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(",");
}

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Splits `[from, to)` into an interior range of complete aligned `spanMs`
 * buckets `[firstFull, lastFull)` plus at most two partial edge ranges
 * (each strictly `< spanMs`). Every minute in `[from, to)` is covered once.
 */
export function splitSpan(from: number, to: number, spanMs: number): SpanSlice {
  const firstFull = Math.ceil(from / spanMs) * spanMs;
  const lastFull = Math.floor(to / spanMs) * spanMs;
  const hasFull = firstFull < lastFull;
  const edges: [number, number][] = [];
  if (!hasFull) {
    if (from < to) edges.push([from, to]);
  } else {
    if (from < firstFull) edges.push([from, firstFull]);
    if (lastFull < to) edges.push([lastFull, to]);
  }
  return { from, to, firstFull, lastFull, hasFull, edges };
}

/**
 * Like `splitSpan`, but collapses boundary partial buckets into full aligned
 * buckets whenever no samples exist outside `[from, to)` inside those boundary
 * buckets (exact mathematically: zero samples exist in the extended padding).
 */
export function splitSpanBounded(
  from: number,
  to: number,
  spanMs: number,
  minSampleBucket: number | null,
  maxSampleBucket: number | null,
): SpanSlice {
  let effTo = to;
  if (maxSampleBucket != null && maxSampleBucket < to) {
    const rightBucket = Math.floor(to / spanMs) * spanMs;
    if (to > rightBucket && rightBucket >= from) {
      effTo = rightBucket + spanMs;
    }
  }
  let effFrom = from;
  if (minSampleBucket != null && minSampleBucket >= from) {
    const leftBucket = Math.floor(from / spanMs) * spanMs;
    if (from > leftBucket && leftBucket + spanMs <= effTo) {
      effFrom = leftBucket;
    }
  }
  return splitSpan(effFrom, effTo, spanMs);
}

/**
 * Splits `[from, to)` into an interior range of complete aligned hours
 * `[firstFullHour, lastFullHour)` plus at most two partial edge ranges
 * (each strictly < 60 minutes). Every minute in `[from, to)` is covered once.
 */
export function splitWindow(from: number, to: number): WindowSlice {
  const s = splitSpan(from, to, HOUR_MS);
  return {
    from: s.from,
    to: s.to,
    firstFullHour: s.firstFull,
    lastFullHour: s.lastFull,
    hasFullHours: s.hasFull,
    edges: s.edges,
  };
}

/**
 * Like `splitWindow`, but collapses boundary partial hours into full aligned
 * hours whenever no samples exist outside `[from, to)` inside those boundary
 * hours (exact mathematically: zero samples exist in the extended padding).
 */
export function splitWindowBounded(
  from: number,
  to: number,
  minSampleBucket: number | null,
  maxSampleBucket: number | null,
): WindowSlice {
  const s = splitSpanBounded(from, to, HOUR_MS, minSampleBucket, maxSampleBucket);
  return {
    from: s.from,
    to: s.to,
    firstFullHour: s.firstFull,
    lastFullHour: s.lastFull,
    hasFullHours: s.hasFull,
    edges: s.edges,
  };
}

function getMetaStr(db: DatabaseSync, key: string): string | null {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value?: string } | undefined;
  return row?.value ?? null;
}

function setMetaStr(db: DatabaseSync, key: string, value: string) {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    key,
    value,
  );
}

function getMetaFlag(db: DatabaseSync, key: string): boolean {
  return getMetaStr(db, key) === "1";
}

function setMetaFlag(db: DatabaseSync, key: string, on: boolean) {
  setMetaStr(db, key, on ? "1" : "0");
}

export function getCumMeta(db: DatabaseSync): CumMeta {
  const row = db
    .prepare(
      `SELECT (SELECT value FROM meta WHERE key = '${META_CUM_MAX_HOUR}') AS mx,
              (SELECT value FROM meta WHERE key = '${META_CUM_VALID_FROM}') AS vf`,
    )
    .get() as { mx: string | null; vf: string | null };
  const mxNum = row.mx != null && row.mx !== "" ? Number(row.mx) : NaN;
  const vfNum = row.vf != null && row.vf !== "" ? Number(row.vf) : 0;
  return {
    maxHour: Number.isFinite(mxNum) ? mxNum : null,
    validFrom: Number.isFinite(vfNum) ? vfNum : 0,
  };
}

/** Mark an existing pre-v3 database so rollups are backfilled before first read. */
export function markRollupBackfillNeeded(db: DatabaseSync) {
  const hasSamples = db.prepare("SELECT 1 FROM samples LIMIT 1").get();
  if (hasSamples) setMetaFlag(db, META_BACKFILL, true);
}

/**
 * Fast O(72 rows) total sample count when rollups are clean, falling back to
 * `COUNT(*) FROM samples` only when backfill or dirty buckets are pending.
 */
export function fastSampleCount(db: DatabaseSync): number {
  const status = db
    .prepare(
      `SELECT (SELECT value FROM meta WHERE key = '${META_BACKFILL}') AS bf,
              (SELECT bucket_ts FROM rollup_dirty LIMIT 1) AS dirty`,
    )
    .get() as { bf: string | null; dirty: number | null };
  if (status.bf !== "1" && status.dirty == null) {
    const row = db.prepare("SELECT COALESCE(SUM(samples), 0) AS c FROM rollup_hour_fleet").get() as { c: number };
    return Number(row.c ?? 0);
  }
  return Number((db.prepare("SELECT COUNT(*) AS c FROM samples").get() as { c: number }).c ?? 0);
}

function refreshMinuteTables(db: DatabaseSync, bucket: number) {
  db.prepare("DELETE FROM rollup_minute_user WHERE bucket_ts = ?").run(bucket);
  db.prepare("DELETE FROM rollup_minute_domain WHERE bucket_ts = ?").run(bucket);
  db.prepare(
    `INSERT INTO rollup_minute_user
     SELECT bucket_ts, user_id, COUNT(*), COALESCE(SUM(up),0), COALESCE(SUM(down),0), COALESCE(SUM(tracker),0),
            COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'malware' THEN 1 ELSE 0 END),0),
            COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'phishing' THEN 1 ELSE 0 END),0),
            COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'fraud' THEN 1 ELSE 0 END),0),
            COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'scam' THEN 1 ELSE 0 END),0),
            COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'gambling' THEN 1 ELSE 0 END),0),
            COALESCE(SUM(CASE WHEN tracker = 1 AND category IN ('malware','phishing','fraud','scam','gambling') THEN 1 ELSE 0 END),0),
            COUNT(DISTINCT CASE WHEN tracker = 1 AND tracker_domain <> '' THEN tracker_domain END),
            COUNT(DISTINCT CASE WHEN tracker = 1 AND tracker_domain <> '' AND category IN ('malware','phishing','fraud','scam','gambling') THEN tracker_domain END),
            COUNT(DISTINCT host),
            COUNT(DISTINCT NULLIF(dest_port, 0)),
            COUNT(DISTINCT NULLIF(dest_ip, ''))
     FROM samples WHERE bucket_ts = ? GROUP BY bucket_ts, user_id`,
  ).run(bucket);
  db.prepare(
    `INSERT INTO rollup_minute_domain
     SELECT bucket_ts, user_id, tracker_domain, category, COUNT(*), COALESCE(SUM(up),0), COALESCE(SUM(down),0)
     FROM samples
     WHERE bucket_ts = ? AND tracker = 1 AND tracker_domain <> ''
     GROUP BY bucket_ts, user_id, tracker_domain, category`,
  ).run(bucket);
}

function refreshSubHourFleetBucket(db: DatabaseSync, table: "rollup_5m_fleet" | "rollup_15m_fleet", bucketTs: number, spanMs: number) {
  db.prepare(`DELETE FROM ${table} WHERE bucket_ts = ?`).run(bucketTs);
  db.prepare(
    `INSERT INTO ${table}
     SELECT ?, SUM(conns), SUM(tracker),
            COUNT(DISTINCT user_id), COUNT(DISTINCT CASE WHEN tracker > 0 THEN user_id END)
     FROM rollup_minute_user WHERE bucket_ts >= ? AND bucket_ts < ?
     HAVING COUNT(*) > 0`,
  ).run(bucketTs, bucketTs, bucketTs + spanMs);
}

function refreshHourFleet(db: DatabaseSync, hourTs: number) {
  const hourEnd = hourTs + HOUR_MS;
  db.prepare("DELETE FROM rollup_hour_fleet WHERE hour_ts = ?").run(hourTs);
  db.prepare(
    `INSERT INTO rollup_hour_fleet
     SELECT ?, SUM(conns), SUM(up), SUM(down), SUM(tracker),
            COUNT(DISTINCT user_id), COUNT(DISTINCT CASE WHEN tracker > 0 THEN user_id END)
     FROM rollup_minute_user WHERE bucket_ts >= ? AND bucket_ts < ?
     HAVING COUNT(*) > 0`,
  ).run(hourTs, hourTs, hourEnd);
}

function refreshHourTables(db: DatabaseSync, hourTs: number) {
  const hourEnd = hourTs + HOUR_MS;
  refreshHourFleet(db, hourTs);

  db.prepare("DELETE FROM rollup_hour_user WHERE hour_ts = ?").run(hourTs);
  db.prepare(
    `INSERT INTO rollup_hour_user
     SELECT user_id, ?, SUM(conns), SUM(up), SUM(down), SUM(tracker),
            SUM(malware), SUM(phishing), SUM(fraud), SUM(scam), SUM(gambling), SUM(high_risk), MAX(bucket_ts)
     FROM rollup_minute_user WHERE bucket_ts >= ? AND bucket_ts < ?
     GROUP BY user_id`,
  ).run(hourTs, hourTs, hourEnd);

  db.prepare("DELETE FROM rollup_hour_domain WHERE hour_ts = ?").run(hourTs);
  db.prepare(
    `INSERT INTO rollup_hour_domain
     SELECT user_id, ?, tracker_domain, category, SUM(conns), SUM(up), SUM(down)
     FROM rollup_minute_domain WHERE bucket_ts >= ? AND bucket_ts < ?
     GROUP BY user_id, tracker_domain, category`,
  ).run(hourTs, hourTs, hourEnd);

  db.prepare("DELETE FROM rollup_hour_domain_agg WHERE hour_ts = ?").run(hourTs);
  db.prepare(
    `INSERT INTO rollup_hour_domain_agg
     SELECT ?, tracker_domain, category, SUM(conns), SUM(up), SUM(down)
     FROM rollup_hour_domain WHERE hour_ts = ?
     GROUP BY tracker_domain, category`,
  ).run(hourTs, hourTs);

  db.prepare("DELETE FROM rollup_hour_user_ip WHERE hour_ts = ?").run(hourTs);
  db.prepare(
    `INSERT INTO rollup_hour_user_ip
     SELECT user_id, ?, user_ip, node_id, COUNT(*)
     FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?
     GROUP BY user_id, user_ip, node_id`,
  ).run(hourTs, hourTs, hourEnd);
}

/**
 * Scoped hour refresh touching ONLY `userIds` and `domains` affected by a
 * single minute insert/purge. Keeps per-minute WAL dirty pages ~30x smaller
 * than deleting and reinserting the full hour across all users.
 */
function refreshHourForSubset(
  db: DatabaseSync,
  hourTs: number,
  userIds: number[],
  domains: [string, string][],
) {
  const hourEnd = hourTs + HOUR_MS;
  refreshHourFleet(db, hourTs);

  for (const part of chunks(userIds, 200)) {
    const ph = placeholders(part.length);
    db.prepare(`DELETE FROM rollup_hour_user WHERE hour_ts = ? AND user_id IN (${ph})`).run(hourTs, ...part);
    db.prepare(
      `INSERT INTO rollup_hour_user
       SELECT user_id, ?, SUM(conns), SUM(up), SUM(down), SUM(tracker),
              SUM(malware), SUM(phishing), SUM(fraud), SUM(scam), SUM(gambling), SUM(high_risk), MAX(bucket_ts)
       FROM rollup_minute_user WHERE user_id IN (${ph}) AND bucket_ts >= ? AND bucket_ts < ?
       GROUP BY user_id`,
    ).run(hourTs, ...part, hourTs, hourEnd);

    db.prepare(`DELETE FROM rollup_hour_domain WHERE hour_ts = ? AND user_id IN (${ph})`).run(hourTs, ...part);
    db.prepare(
      `INSERT INTO rollup_hour_domain
       SELECT user_id, ?, tracker_domain, category, SUM(conns), SUM(up), SUM(down)
       FROM rollup_minute_domain WHERE user_id IN (${ph}) AND bucket_ts >= ? AND bucket_ts < ?
       GROUP BY user_id, tracker_domain, category`,
    ).run(hourTs, ...part, hourTs, hourEnd);

    db.prepare(`DELETE FROM rollup_hour_user_ip WHERE hour_ts = ? AND user_id IN (${ph})`).run(hourTs, ...part);
    db.prepare(
      `INSERT INTO rollup_hour_user_ip
       SELECT user_id, ?, user_ip, node_id, COUNT(*)
       FROM samples WHERE user_id IN (${ph}) AND bucket_ts >= ? AND bucket_ts < ?
       GROUP BY user_id, user_ip, node_id`,
    ).run(hourTs, ...part, hourTs, hourEnd);
  }

  if (domains.length > 0) {
    const delDomAgg = db.prepare(
      "DELETE FROM rollup_hour_domain_agg WHERE hour_ts = ? AND tracker_domain = ? AND category = ?",
    );
    const insDomAgg = db.prepare(
      `INSERT INTO rollup_hour_domain_agg
       SELECT ?, tracker_domain, category, SUM(conns), SUM(up), SUM(down)
       FROM rollup_hour_domain
       WHERE tracker_domain = ? AND category = ? AND hour_ts = ?
       GROUP BY tracker_domain, category`,
    );
    for (const [dom, cat] of domains) {
      delDomAgg.run(hourTs, dom, cat);
      insDomAgg.run(hourTs, dom, cat, hourTs);
    }
  }
}

function refreshUserTotalsForUsers(db: DatabaseSync, userIds: number[]) {
  for (const part of chunks(userIds, 200)) {
    const ph = placeholders(part.length);
    db.prepare(`DELETE FROM rollup_user_total WHERE user_id IN (${ph})`).run(...part);
    db.prepare(
      `INSERT INTO rollup_user_total
       SELECT user_id, SUM(conns), SUM(up), SUM(down), SUM(tracker),
              SUM(malware), SUM(phishing), SUM(fraud), SUM(scam), SUM(gambling), SUM(high_risk), MAX(last_bucket)
       FROM rollup_hour_user WHERE user_id IN (${ph})
       GROUP BY user_id`,
    ).run(...part);
  }
}

function rebuildAllUserTotals(db: DatabaseSync) {
  db.exec(`
    DELETE FROM rollup_user_total;
    INSERT INTO rollup_user_total
    SELECT user_id, SUM(conns), SUM(up), SUM(down), SUM(tracker),
           SUM(malware), SUM(phishing), SUM(fraud), SUM(scam), SUM(gambling), SUM(high_risk), MAX(last_bucket)
    FROM rollup_hour_user GROUP BY user_id;
  `);
}

function clearCumRollups(db: DatabaseSync) {
  db.exec("DELETE FROM rollup_hour_user_cum");
  setMetaStr(db, META_CUM_MAX_HOUR, "");
  setMetaStr(db, META_CUM_VALID_FROM, "0");
}

/**
 * Advances `rollup_hour_user_cum` forward across all completed hours strictly
 * before the latest open hour in `rollup_hour_fleet`. Zero writes during the
 * 59 in-progress minutes of an hour; ~5 ms once per hour on rollover.
 */
function advanceCumRollups(db: DatabaseSync) {
  const maxFleet = (db.prepare("SELECT MAX(hour_ts) AS h FROM rollup_hour_fleet").get() as { h: number | null }).h;
  if (maxFleet == null) {
    clearCumRollups(db);
    return;
  }

  let { maxHour } = getCumMeta(db);
  // If the newest fleet hour shrunk back to/below `maxHour`, truncate stale snapshots.
  if (maxHour != null && maxHour >= maxFleet) {
    db.prepare("DELETE FROM rollup_hour_user_cum WHERE hour_ts >= ?").run(maxFleet);
    const remainingMax = (
      db.prepare("SELECT MAX(hour_ts) AS h FROM rollup_hour_user_cum").get() as { h: number | null }
    ).h;
    if (remainingMax == null) {
      setMetaStr(db, META_CUM_MAX_HOUR, "");
      setMetaStr(db, META_CUM_VALID_FROM, "0");
      maxHour = null;
    } else {
      setMetaStr(db, META_CUM_MAX_HOUR, String(remainingMax));
      maxHour = remainingMax;
    }
  }

  // If cumulative snapshots have grown stale with >2x vanished users over weeks,
  // compact cleanly once (keeps table bounded to active retention window).
  if (maxHour != null && maxFleet > maxHour + HOUR_MS) {
    const snapUsers = (
      db.prepare("SELECT COUNT(*) AS c FROM rollup_hour_user_cum WHERE hour_ts = ?").get(maxHour) as { c: number }
    ).c;
    const liveUsers = (db.prepare("SELECT COUNT(*) AS c FROM rollup_user_latest").get() as { c: number }).c;
    if (snapUsers > liveUsers * 2 + 500) {
      rebuildAllCumRollups(db);
      return;
    }
  }

  const pending = (
    maxHour == null
      ? db.prepare("SELECT hour_ts FROM rollup_hour_fleet WHERE hour_ts < ? ORDER BY hour_ts ASC").all(maxFleet)
      : db
          .prepare("SELECT hour_ts FROM rollup_hour_fleet WHERE hour_ts > ? AND hour_ts < ? ORDER BY hour_ts ASC")
          .all(maxHour, maxFleet)
  ) as { hour_ts: number }[];
  if (pending.length === 0) return;

  const insFirst = db.prepare(
    `INSERT INTO rollup_hour_user_cum
     SELECT ?, user_id, conns, up, down, tracker, malware, phishing, fraud, scam, gambling, high_risk, last_bucket
     FROM rollup_hour_user WHERE hour_ts = ?`,
  );
  const insStep = db.prepare(
    `INSERT INTO rollup_hour_user_cum
     SELECT ?, user_id,
            SUM(conns), SUM(up), SUM(down), SUM(tracker),
            SUM(malware), SUM(phishing), SUM(fraud), SUM(scam), SUM(gambling), SUM(high_risk),
            MAX(last_bucket)
     FROM (
       SELECT user_id, conns, up, down, tracker, malware, phishing, fraud, scam, gambling, high_risk, last_bucket
       FROM rollup_hour_user_cum WHERE hour_ts = ?
       UNION ALL
       SELECT user_id, conns, up, down, tracker, malware, phishing, fraud, scam, gambling, high_risk, last_bucket
       FROM rollup_hour_user WHERE hour_ts = ?
     )
     GROUP BY user_id`,
  );

  for (const { hour_ts: hr } of pending) {
    if (maxHour == null) {
      insFirst.run(hr, hr);
    } else {
      insStep.run(hr, maxHour, hr);
    }
    maxHour = hr;
  }
  setMetaStr(db, META_CUM_MAX_HOUR, String(maxHour));
}

function rebuildAllCumRollups(db: DatabaseSync) {
  clearCumRollups(db);
  advanceCumRollups(db);
}

function syncCumAfterHourMutation(db: DatabaseSync, minMutatedHour: number) {
  const { maxHour, validFrom } = getCumMeta(db);
  if (maxHour == null) {
    advanceCumRollups(db);
    return;
  }
  if (minMutatedHour < validFrom) {
    rebuildAllCumRollups(db);
    return;
  }
  if (minMutatedHour <= maxHour) {
    db.prepare("DELETE FROM rollup_hour_user_cum WHERE hour_ts >= ?").run(minMutatedHour);
    const remainingMax = (
      db.prepare("SELECT MAX(hour_ts) AS h FROM rollup_hour_user_cum").get() as { h: number | null }
    ).h;
    if (remainingMax == null) {
      setMetaStr(db, META_CUM_MAX_HOUR, "");
      setMetaStr(db, META_CUM_VALID_FROM, "0");
    } else {
      setMetaStr(db, META_CUM_MAX_HOUR, String(remainingMax));
    }
  }
  advanceCumRollups(db);
}

function upsertLatestForBucket(db: DatabaseSync, bucket: number) {
  db.prepare(
    `INSERT INTO rollup_host_latest (host, last_bucket)
     SELECT host, MAX(bucket_ts) FROM samples WHERE bucket_ts = ? GROUP BY host
     ON CONFLICT(host) DO UPDATE SET last_bucket = MAX(last_bucket, excluded.last_bucket)`,
  ).run(bucket);

  db.prepare(
    `INSERT INTO rollup_user_latest (user_id, last_bucket, last_tracker_bucket)
     SELECT user_id, bucket_ts, CASE WHEN tracker > 0 THEN bucket_ts ELSE 0 END
     FROM rollup_minute_user WHERE bucket_ts = ?
     ON CONFLICT(user_id) DO UPDATE SET
       last_bucket = MAX(last_bucket, excluded.last_bucket),
       last_tracker_bucket = MAX(last_tracker_bucket, excluded.last_tracker_bucket)`,
  ).run(bucket);

  db.prepare(
    `INSERT INTO rollup_domain_latest (tracker_domain, last_bucket)
     SELECT tracker_domain, MAX(bucket_ts) FROM rollup_minute_domain WHERE bucket_ts = ? GROUP BY tracker_domain
     ON CONFLICT(tracker_domain) DO UPDATE SET last_bucket = MAX(last_bucket, excluded.last_bucket)`,
  ).run(bucket);

  db.prepare(
    `INSERT INTO rollup_user_domain_latest (user_id, tracker_domain, category, last_bucket)
     SELECT user_id, tracker_domain, category, MAX(bucket_ts)
     FROM rollup_minute_domain WHERE bucket_ts = ? GROUP BY user_id, tracker_domain, category
     ON CONFLICT(user_id, tracker_domain, category) DO UPDATE SET last_bucket = MAX(last_bucket, excluded.last_bucket)`,
  ).run(bucket);

  db.prepare(
    `INSERT INTO rollup_user_host_latest (user_id, host, last_bucket)
     SELECT user_id, host, MAX(bucket_ts) FROM samples WHERE bucket_ts = ? GROUP BY user_id, host
     ON CONFLICT(user_id, host) DO UPDATE SET last_bucket = MAX(last_bucket, excluded.last_bucket)`,
  ).run(bucket);
}

function rebuildAllLatestTables(db: DatabaseSync) {
  db.exec(`
    DELETE FROM rollup_host_latest;
    DELETE FROM rollup_user_latest;
    DELETE FROM rollup_domain_latest;
    DELETE FROM rollup_user_domain_latest;
    DELETE FROM rollup_user_host_latest;

    INSERT INTO rollup_host_latest (host, last_bucket)
    SELECT host, MAX(bucket_ts) FROM samples GROUP BY host;

    INSERT INTO rollup_user_latest (user_id, last_bucket, last_tracker_bucket)
    SELECT user_id, MAX(bucket_ts), COALESCE(MAX(CASE WHEN tracker > 0 THEN bucket_ts END), 0)
    FROM rollup_minute_user GROUP BY user_id;

    INSERT INTO rollup_domain_latest (tracker_domain, last_bucket)
    SELECT tracker_domain, MAX(bucket_ts) FROM rollup_minute_domain GROUP BY tracker_domain;

    INSERT INTO rollup_user_domain_latest (user_id, tracker_domain, category, last_bucket)
    SELECT user_id, tracker_domain, category, MAX(bucket_ts)
    FROM rollup_minute_domain GROUP BY user_id, tracker_domain, category;

    INSERT INTO rollup_user_host_latest (user_id, host, last_bucket)
    SELECT user_id, host, MAX(bucket_ts) FROM samples GROUP BY user_id, host;
  `);
  setMetaFlag(db, META_LATEST_STALE, false);
}

/**
 * Full one-shot rebuild of all rollup tables from `samples`.
 * Runs once when upgrading an existing pre-v3 DB or when many buckets are dirty.
 */
export function backfillAllRollups(db: DatabaseSync) {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`
      DELETE FROM rollup_minute_user;
      DELETE FROM rollup_minute_domain;
      DELETE FROM rollup_5m_fleet;
      DELETE FROM rollup_15m_fleet;
      DELETE FROM rollup_hour_fleet;
      DELETE FROM rollup_hour_user;
      DELETE FROM rollup_hour_domain;
      DELETE FROM rollup_hour_domain_agg;
      DELETE FROM rollup_hour_user_ip;
      DELETE FROM rollup_user_total;

      INSERT INTO rollup_minute_user
      SELECT bucket_ts, user_id, COUNT(*), COALESCE(SUM(up),0), COALESCE(SUM(down),0), COALESCE(SUM(tracker),0),
             COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'malware' THEN 1 ELSE 0 END),0),
             COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'phishing' THEN 1 ELSE 0 END),0),
             COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'fraud' THEN 1 ELSE 0 END),0),
             COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'scam' THEN 1 ELSE 0 END),0),
             COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'gambling' THEN 1 ELSE 0 END),0),
             COALESCE(SUM(CASE WHEN tracker = 1 AND category IN ('malware','phishing','fraud','scam','gambling') THEN 1 ELSE 0 END),0),
             COUNT(DISTINCT CASE WHEN tracker = 1 AND tracker_domain <> '' THEN tracker_domain END),
             COUNT(DISTINCT CASE WHEN tracker = 1 AND tracker_domain <> '' AND category IN ('malware','phishing','fraud','scam','gambling') THEN tracker_domain END),
             COUNT(DISTINCT host),
             COUNT(DISTINCT NULLIF(dest_port, 0)),
             COUNT(DISTINCT NULLIF(dest_ip, ''))
      FROM samples GROUP BY bucket_ts, user_id;

      INSERT INTO rollup_minute_domain
      SELECT bucket_ts, user_id, tracker_domain, category, COUNT(*), COALESCE(SUM(up),0), COALESCE(SUM(down),0)
      FROM samples WHERE tracker = 1 AND tracker_domain <> ''
      GROUP BY bucket_ts, user_id, tracker_domain, category;

      INSERT INTO rollup_5m_fleet
      SELECT CAST(bucket_ts / ${FIVE_MIN_MS} AS INTEGER) * ${FIVE_MIN_MS} AS b5,
             SUM(conns), SUM(tracker),
             COUNT(DISTINCT user_id), COUNT(DISTINCT CASE WHEN tracker > 0 THEN user_id END)
      FROM rollup_minute_user GROUP BY b5;

      INSERT INTO rollup_15m_fleet
      SELECT CAST(bucket_ts / ${FIFTEEN_MIN_MS} AS INTEGER) * ${FIFTEEN_MIN_MS} AS b15,
             SUM(conns), SUM(tracker),
             COUNT(DISTINCT user_id), COUNT(DISTINCT CASE WHEN tracker > 0 THEN user_id END)
      FROM rollup_minute_user GROUP BY b15;

      INSERT INTO rollup_hour_fleet
      SELECT CAST(bucket_ts / ${HOUR_MS} AS INTEGER) * ${HOUR_MS} AS hour_ts,
             SUM(conns), SUM(up), SUM(down), SUM(tracker),
             COUNT(DISTINCT user_id), COUNT(DISTINCT CASE WHEN tracker > 0 THEN user_id END)
      FROM rollup_minute_user GROUP BY hour_ts;

      INSERT INTO rollup_hour_user
      SELECT user_id, CAST(bucket_ts / ${HOUR_MS} AS INTEGER) * ${HOUR_MS} AS hour_ts,
             SUM(conns), SUM(up), SUM(down), SUM(tracker),
             SUM(malware), SUM(phishing), SUM(fraud), SUM(scam), SUM(gambling), SUM(high_risk), MAX(bucket_ts)
      FROM rollup_minute_user GROUP BY user_id, hour_ts;

      INSERT INTO rollup_hour_domain
      SELECT user_id, CAST(bucket_ts / ${HOUR_MS} AS INTEGER) * ${HOUR_MS} AS hour_ts, tracker_domain, category,
             SUM(conns), SUM(up), SUM(down)
      FROM rollup_minute_domain GROUP BY user_id, hour_ts, tracker_domain, category;

      INSERT INTO rollup_hour_domain_agg
      SELECT hour_ts, tracker_domain, category, SUM(conns), SUM(up), SUM(down)
      FROM rollup_hour_domain GROUP BY hour_ts, tracker_domain, category;

      INSERT INTO rollup_hour_user_ip
      SELECT user_id, CAST(bucket_ts / ${HOUR_MS} AS INTEGER) * ${HOUR_MS} AS hour_ts, user_ip, node_id, COUNT(*)
      FROM samples GROUP BY user_id, hour_ts, user_ip, node_id;

      INSERT INTO rollup_user_total
      SELECT user_id, SUM(conns), SUM(up), SUM(down), SUM(tracker),
             SUM(malware), SUM(phishing), SUM(fraud), SUM(scam), SUM(gambling), SUM(high_risk), MAX(last_bucket)
      FROM rollup_hour_user GROUP BY user_id;
    `);
    rebuildAllLatestTables(db);
    rebuildAllCumRollups(db);
    db.exec("DELETE FROM rollup_dirty");
    setMetaFlag(db, META_BACKFILL, false);
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* preserve original error */
    }
    throw err;
  }
}

/**
 * Called inside the collector's `insertBucket()` transaction right after
 * inserting a minute's samples. Updates ONLY users/domains touched by `bucket`
 * so per-minute rollups and WAL commits stay within a few milliseconds.
 */
export function refreshBucketRollupsInTx(db: DatabaseSync, bucket: number) {
  // If a full backfill is already pending (e.g. v2 -> v3 upgrade before first
  // read), skip incremental writes so backfillAllRollups builds cleanly once.
  if (getMetaFlag(db, META_BACKFILL)) return;

  const userSet = new Set<number>();
  const domMap = new Map<string, [string, string]>();

  for (const r of db.prepare("SELECT user_id FROM rollup_minute_user WHERE bucket_ts = ?").all(bucket) as {
    user_id: number;
  }[]) {
    userSet.add(Number(r.user_id));
  }
  for (const r of db
    .prepare("SELECT DISTINCT tracker_domain, category FROM rollup_minute_domain WHERE bucket_ts = ?")
    .all(bucket) as { tracker_domain: string; category: string }[]) {
    domMap.set(`${r.tracker_domain}\0${r.category}`, [r.tracker_domain, r.category]);
  }

  refreshMinuteTables(db, bucket);
  refreshSubHourFleetBucket(db, "rollup_5m_fleet", Math.floor(bucket / FIVE_MIN_MS) * FIVE_MIN_MS, FIVE_MIN_MS);
  refreshSubHourFleetBucket(db, "rollup_15m_fleet", Math.floor(bucket / FIFTEEN_MIN_MS) * FIFTEEN_MIN_MS, FIFTEEN_MIN_MS);

  for (const r of db.prepare("SELECT user_id FROM rollup_minute_user WHERE bucket_ts = ?").all(bucket) as {
    user_id: number;
  }[]) {
    userSet.add(Number(r.user_id));
  }
  for (const r of db
    .prepare("SELECT DISTINCT tracker_domain, category FROM rollup_minute_domain WHERE bucket_ts = ?")
    .all(bucket) as { tracker_domain: string; category: string }[]) {
    domMap.set(`${r.tracker_domain}\0${r.category}`, [r.tracker_domain, r.category]);
  }

  const touchedUsers = [...userSet];
  const touchedDomains = [...domMap.values()];
  const hourTs = Math.floor(bucket / HOUR_MS) * HOUR_MS;
  refreshHourForSubset(db, hourTs, touchedUsers, touchedDomains);
  refreshUserTotalsForUsers(db, touchedUsers);
  upsertLatestForBucket(db, bucket);
  syncCumAfterHourMutation(db, hourTs);
  db.prepare("DELETE FROM rollup_dirty WHERE bucket_ts = ?").run(bucket);
}

/**
 * Called inside `purgeOld()` transaction to delete old `samples` and keep all
 * rollups in lockstep. Prefix deletion preserves exact `last_bucket >= cutoff`
 * and cumulative anchor invariants with zero full rebuild.
 */
export function purgeSamplesAndRollupsInTx(db: DatabaseSync, cutoff: number) {
  // If a full backfill is pending, only trim raw samples + dirty markers;
  // backfillAllRollups will construct every rollup table cleanly on first read.
  if (getMetaFlag(db, META_BACKFILL)) {
    db.prepare("DELETE FROM samples WHERE bucket_ts < ?").run(cutoff);
    db.prepare("DELETE FROM rollup_dirty WHERE bucket_ts < ?").run(cutoff);
    return;
  }

  // Capture stale/dirty flags BEFORE deleting samples (AFTER DELETE trigger mutates both).
  const wasStaleBeforePurge = getMetaFlag(db, META_LATEST_STALE);
  const hadDirtyBeforePurge = db.prepare("SELECT 1 FROM rollup_dirty LIMIT 1").get() != null;

  const affectedUsers =
    !wasStaleBeforePurge && !hadDirtyBeforePurge
      ? (
          db.prepare("SELECT DISTINCT user_id FROM rollup_minute_user WHERE bucket_ts < ?").all(cutoff) as {
            user_id: number;
          }[]
        ).map((r) => Number(r.user_id))
      : [];
  const affectedDomains =
    !wasStaleBeforePurge && !hadDirtyBeforePurge
      ? (
          db
            .prepare("SELECT DISTINCT tracker_domain, category FROM rollup_minute_domain WHERE bucket_ts < ?")
            .all(cutoff) as { tracker_domain: string; category: string }[]
        ).map((r): [string, string] => [r.tracker_domain, r.category])
      : [];

  db.prepare("DELETE FROM samples WHERE bucket_ts < ?").run(cutoff);
  db.prepare("DELETE FROM rollup_minute_user WHERE bucket_ts < ?").run(cutoff);
  db.prepare("DELETE FROM rollup_minute_domain WHERE bucket_ts < ?").run(cutoff);

  const cutoff5m = Math.floor(cutoff / FIVE_MIN_MS) * FIVE_MIN_MS;
  db.prepare("DELETE FROM rollup_5m_fleet WHERE bucket_ts < ?").run(cutoff5m);
  if (cutoff > cutoff5m) refreshSubHourFleetBucket(db, "rollup_5m_fleet", cutoff5m, FIVE_MIN_MS);

  const cutoff15m = Math.floor(cutoff / FIFTEEN_MIN_MS) * FIFTEEN_MIN_MS;
  db.prepare("DELETE FROM rollup_15m_fleet WHERE bucket_ts < ?").run(cutoff15m);
  if (cutoff > cutoff15m) refreshSubHourFleetBucket(db, "rollup_15m_fleet", cutoff15m, FIFTEEN_MIN_MS);

  const cutoffHour = Math.floor(cutoff / HOUR_MS) * HOUR_MS;
  db.prepare("DELETE FROM rollup_hour_fleet WHERE hour_ts < ?").run(cutoffHour);
  db.prepare("DELETE FROM rollup_hour_user WHERE hour_ts < ?").run(cutoffHour);
  db.prepare("DELETE FROM rollup_hour_domain WHERE hour_ts < ?").run(cutoffHour);
  db.prepare("DELETE FROM rollup_hour_domain_agg WHERE hour_ts < ?").run(cutoffHour);
  db.prepare("DELETE FROM rollup_hour_user_ip WHERE hour_ts < ?").run(cutoffHour);

  // Refresh the boundary hour if cutoff sits in the middle of an hour.
  const canUseSubset = !wasStaleBeforePurge && !hadDirtyBeforePurge && affectedUsers.length <= 500;
  if (cutoff > cutoffHour) {
    if (canUseSubset) {
      refreshHourForSubset(db, cutoffHour, affectedUsers, affectedDomains);
    } else {
      refreshHourTables(db, cutoffHour);
    }
  }

  if (canUseSubset) {
    if (affectedUsers.length > 0) refreshUserTotalsForUsers(db, affectedUsers);
  } else {
    rebuildAllUserTotals(db);
  }

  db.prepare("DELETE FROM rollup_host_latest WHERE last_bucket < ?").run(cutoff);
  db.prepare("DELETE FROM rollup_user_latest WHERE last_bucket < ?").run(cutoff);
  db.prepare("UPDATE rollup_user_latest SET last_tracker_bucket = 0 WHERE last_tracker_bucket > 0 AND last_tracker_bucket < ?").run(
    cutoff,
  );
  db.prepare("DELETE FROM rollup_domain_latest WHERE last_bucket < ?").run(cutoff);
  db.prepare("DELETE FROM rollup_user_domain_latest WHERE last_bucket < ?").run(cutoff);
  db.prepare("DELETE FROM rollup_user_host_latest WHERE last_bucket < ?").run(cutoff);

  // Maintain cumulative hour prefix-sum anchor without rebuilding:
  // keep the latest snapshot at/before the purged boundary so `cum[H] - cum[anchor]`
  // cancels all purged history identically.
  const maxFleet = (db.prepare("SELECT MAX(hour_ts) AS h FROM rollup_hour_fleet").get() as { h: number | null }).h;
  if (maxFleet == null) {
    clearCumRollups(db);
  } else {
    const cumMeta = getCumMeta(db);
    if (cumMeta.maxHour != null) {
      const nextValidFrom = Math.max(cumMeta.validFrom, cutoff > cutoffHour ? cutoffHour + HOUR_MS : cutoffHour);
      const anchor = (
        db
          .prepare("SELECT MAX(hour_ts) AS h FROM rollup_hour_user_cum WHERE hour_ts < ?")
          .get(nextValidFrom) as { h: number | null }
      ).h;
      if (anchor != null) {
        db.prepare("DELETE FROM rollup_hour_user_cum WHERE hour_ts < ?").run(anchor);
      }
      if (cumMeta.maxHour < nextValidFrom) {
        clearCumRollups(db);
        advanceCumRollups(db);
      } else {
        setMetaStr(db, META_CUM_VALID_FROM, String(nextValidFrom));
      }
    }
  }

  db.prepare("DELETE FROM rollup_dirty WHERE bucket_ts < ?").run(cutoff);
  // Restore clean flag unless an out-of-band delete/update had already dirtied latest tables.
  if (!wasStaleBeforePurge) setMetaFlag(db, META_LATEST_STALE, false);
}

/**
 * Fast-path sync before reading awareness rollups:
 * - Steady state: single metadata + dirty-table check (~0.01 ms).
 * - After direct SQL inserts/deletes (seed scripts, tests, upgrades): catches up
 *   only the touched buckets/hours or runs a one-time backfill if >300 buckets dirty.
 */
export function ensureRollupsSynced(db: DatabaseSync) {
  const status = db
    .prepare(
      `SELECT (SELECT value FROM meta WHERE key = '${META_BACKFILL}') AS bf,
              (SELECT value FROM meta WHERE key = '${META_LATEST_STALE}') AS st,
              (SELECT bucket_ts FROM rollup_dirty LIMIT 1) AS dirty`,
    )
    .get() as { bf: string | null; st: string | null; dirty: number | null };

  if (status.bf === "1") {
    backfillAllRollups(db);
    return;
  }
  const hasDirty = status.dirty != null;
  const latestStale = status.st === "1";
  if (!hasDirty && !latestStale) return;

  const dirtyRows = hasDirty
    ? (db.prepare("SELECT bucket_ts FROM rollup_dirty ORDER BY bucket_ts ASC").all() as { bucket_ts: number }[])
    : [];
  if (dirtyRows.length > 300) {
    backfillAllRollups(db);
    return;
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    const dirty5m = new Set<number>();
    const dirty15m = new Set<number>();
    const dirtyHours = new Set<number>();
    const touchedUsers = new Set<number>();
    for (const { bucket_ts: bucket } of dirtyRows) {
      if (!latestStale) {
        for (const r of db.prepare("SELECT user_id FROM rollup_minute_user WHERE bucket_ts = ?").all(bucket) as {
          user_id: number;
        }[]) {
          touchedUsers.add(Number(r.user_id));
        }
      }
      refreshMinuteTables(db, bucket);
      if (!latestStale) {
        for (const r of db.prepare("SELECT user_id FROM rollup_minute_user WHERE bucket_ts = ?").all(bucket) as {
          user_id: number;
        }[]) {
          touchedUsers.add(Number(r.user_id));
        }
      }
      dirty5m.add(Math.floor(bucket / FIVE_MIN_MS) * FIVE_MIN_MS);
      dirty15m.add(Math.floor(bucket / FIFTEEN_MIN_MS) * FIFTEEN_MIN_MS);
      dirtyHours.add(Math.floor(bucket / HOUR_MS) * HOUR_MS);
      if (!latestStale) upsertLatestForBucket(db, bucket);
    }
    for (const b5 of dirty5m) refreshSubHourFleetBucket(db, "rollup_5m_fleet", b5, FIVE_MIN_MS);
    for (const b15 of dirty15m) refreshSubHourFleetBucket(db, "rollup_15m_fleet", b15, FIFTEEN_MIN_MS);
    for (const hourTs of dirtyHours) {
      refreshHourTables(db, hourTs);
    }
    if (latestStale) {
      rebuildAllUserTotals(db);
      rebuildAllLatestTables(db);
      rebuildAllCumRollups(db);
    } else {
      if (touchedUsers.size > 0) {
        if (touchedUsers.size <= 500) refreshUserTotalsForUsers(db, [...touchedUsers]);
        else rebuildAllUserTotals(db);
      }
      if (dirtyHours.size > 0) {
        const minDirtyHour = Math.min(...dirtyHours);
        syncCumAfterHourMutation(db, minDirtyHour);
      }
    }
    if (dirtyRows.length > 0) {
      db.exec("DELETE FROM rollup_dirty");
    }
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* preserve original error */
    }
    throw err;
  }
}
