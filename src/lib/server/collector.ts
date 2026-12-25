import "server-only";
import fs from "node:fs";
import { callTool } from "@/lib/mcp/client";
import { AccessQuerySchema, type AccessRow } from "@/lib/soga/types";
import {
  dbPath,
  ensureTrackerDomains,
  getMeta,
  matchTracker,
  openDb,
  setMeta,
  storeEnabled,
  trackerDomainCount,
} from "@/lib/server/db";
import { invalidateMemoPrefix } from "@/lib/server/memo";
import { fastSampleCount, purgeSamplesAndRollupsInTx, refreshBucketRollupsInTx } from "@/lib/server/rollups";

/**
 * Low-rate collector for the local SQLite history store.
 *
 * The MCP access-log backend caps page_size at 200 and page*page_size at 2000,
 * and its ClickHouse pool is shared / fragile. Instead of trying to mirror
 * every connection (hundreds of thousands per hour), we pull one 200-row
 * sample per completed minute, alternating "top by down" and "latest by
 * start_time", and store the exact total/up/down returned for that minute.
 * One query per minute; failures back off exponentially.
 */

export const COLLECTOR_CYCLE_MS = 60_000;

const DEFAULT_INITIAL_BACKFILL_MIN = 6;
const DEFAULT_CATCHUP_MIN = 3;
const MAX_MANUAL_MINUTES = 30;

function envInt(name: string, fallback: number, min: number, max: number): number {
  const text = process.env[name]?.trim();
  if (!text) return fallback;
  const raw = Number(text);
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(raw)));
}

export function retentionHours(): number {
  return envInt("HISTORY_RETENTION_HOURS", 72, 1, 24 * 30);
}

function intervalMs(): number {
  return envInt("COLLECTOR_INTERVAL_SEC", 60, 30, 3600) * 1000;
}

function collectorEnabled(): boolean {
  return process.env.COLLECTOR_ENABLED !== "0" && storeEnabled();
}

type CollectorStateRow = {
  running: number;
  last_run_at: number;
  last_ok_at: number;
  last_error_at: number;
  last_error: string;
  failures: number;
  next_run_at: number;
  cycle_sec: number;
};

export type CollectorRunResult = {
  ok: boolean;
  collected: number;
  failed: number;
  note: string;
  nextRunAt: number;
  error?: string;
};

export type CollectorStatus = {
  enabled: boolean;
  running: boolean;
  lastRunAt: number;
  lastOkAt: number;
  lastErrorAt: number;
  lastError: string | null;
  failures: number;
  nextRunAt: number;
  cycleSec: number;
  intervalSec: number;
  retentionHours: number;
  lastBucket: number | null;
  firstBucket: number | null;
  samples: number;
  cyclesOk: number;
  cyclesFailed: number;
  trackerDomains: number;
  dbSizeBytes: number;
};

function db() {
  return openDb();
}

function readState(): CollectorStateRow {
  return db().prepare("SELECT * FROM collector_state WHERE id = 1").get() as unknown as CollectorStateRow;
}

function writeState(patch: Partial<CollectorStateRow>) {
  const cur = readState();
  const next = { ...cur, ...patch };
  db()
    .prepare(
      `UPDATE collector_state SET running = ?, last_run_at = ?, last_ok_at = ?, last_error_at = ?, last_error = ?,
       failures = ?, next_run_at = ?, cycle_sec = ? WHERE id = 1`,
    )
    .run(
      next.running,
      next.last_run_at,
      next.last_ok_at,
      next.last_error_at,
      next.last_error,
      next.failures,
      next.next_run_at,
      next.cycle_sec,
    );
}

function backoffMs(failures: number): number {
  const base = Math.max(intervalMs(), 30_000);
  return Math.min(15 * 60_000, base * 2 ** Math.min(Math.max(failures, 1) - 1, 5));
}

function nextScheduledRun(now: number): number {
  const interval = intervalMs();
  // Align to completed minute boundaries (+5s buffer) while respecting COLLECTOR_INTERVAL_SEC.
  return Math.floor(now / 60_000) * 60_000 + Math.max(60_000, interval) + 5_000;
}

function errorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/acquire conn timeout/i.test(raw)) return "面板访问日志后端（ClickHouse）连接池繁忙，稍后自动重试";
  if (/busy/i.test(raw)) return "面板访问记录查询繁忙，稍后自动重试";
  return raw.slice(0, 300);
}

type Classified = AccessRow & { tracker: number; category: string; trackerDomain: string };

function classifyRows(rows: AccessRow[]): Classified[] {
  return rows.map((r) => {
    const hit = matchTracker(r.host || "");
    return { ...r, tracker: hit ? 1 : 0, category: hit ? hit.category : "other", trackerDomain: hit ? hit.domain : "" };
  });
}

function insertBucket(bucket: number, data: { total: number; up: number; down: number; rows: AccessRow[] }, latencyMs: number) {
  const rows = classifyRows(data.rows);
  const conn = db();
  const ins = conn.prepare(
    `INSERT OR IGNORE INTO samples
      (start_time, end_time, finished, network, site, node_id, user_id, user_ip, host, dest_ip, dest_port, up, down, bucket_ts, tracker, category, tracker_domain)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const now = Date.now();
  let inserted = 0;
  conn.exec("BEGIN IMMEDIATE");
  try {
    for (const r of rows) {
      const res = ins.run(
        r.start_time,
        r.end_time,
        r.finished ? 1 : 0,
        r.network || "",
        r.site || "",
        r.node_id,
        r.user_id,
        r.user_ip || "",
        r.host || "",
        r.dest_ip || "",
        r.dest_port || 0,
        r.up || 0,
        r.down || 0,
        bucket,
        r.tracker,
        r.category,
        r.trackerDomain,
      );
      inserted += Number(res.changes || 0);
    }
    conn
      .prepare(
        `INSERT INTO cycles (bucket_ts, collected_at, ok, rows, latency_ms, note) VALUES (?, ?, 1, ?, ?, NULL)
         ON CONFLICT(bucket_ts) DO UPDATE SET collected_at = excluded.collected_at, ok = 1, rows = excluded.rows, latency_ms = excluded.latency_ms, note = NULL`,
      )
      .run(bucket, now, inserted, latencyMs);
    conn
      .prepare(
        `INSERT INTO totals (bucket_ts, total, up, down, collected_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(bucket_ts) DO UPDATE SET total = excluded.total, up = excluded.up, down = excluded.down, collected_at = excluded.collected_at`,
      )
      .run(bucket, data.total, data.up, data.down, now);
    if (inserted > 0 || conn.prepare("SELECT 1 FROM rollup_dirty WHERE bucket_ts = ?").get(bucket)) {
      refreshBucketRollupsInTx(conn, bucket);
    }
    conn.exec("COMMIT");
  } catch (err) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      /* preserve original error */
    }
    throw err;
  }
  invalidateMemoPrefix("awareness:");
  invalidateMemoPrefix("access-history");
  return inserted;
}

function markFailed(bucket: number, note: string, latencyMs: number) {
  const conn = db();
  conn
    .prepare(
      `INSERT INTO cycles (bucket_ts, collected_at, ok, rows, latency_ms, note) VALUES (?, ?, 0, 0, ?, ?)
       ON CONFLICT(bucket_ts) DO UPDATE SET collected_at = excluded.collected_at, ok = 0, rows = 0, latency_ms = excluded.latency_ms, note = excluded.note`,
    )
    .run(bucket, Date.now(), latencyMs, note.slice(0, 300));
}

async function collectBucket(bucket: number): Promise<{ rows: number; latencyMs: number }> {
  // Alternate sort orders so the sample covers heavy connections and a
  // chronological slice of the minute.
  const sort = Math.floor(bucket / 60_000) % 2 === 0 ? "down" : "start_time";
  const args = {
    start_from: bucket,
    start_to: bucket + 59_999,
    page: 1,
    page_size: 200,
    sort,
    desc: true,
  };
  const t0 = Date.now();
  try {
    const res = await callTool("access_log.query", args, AccessQuerySchema, { cacheMs: 0, timeoutMs: 20_000 });
    const latencyMs = Date.now() - t0;
    const rows = insertBucket(
      bucket,
      { total: res.data.total, up: res.data.up, down: res.data.down, rows: res.data.list },
      latencyMs,
    );
    return { rows, latencyMs };
  } catch (err) {
    const latencyMs = Date.now() - t0;
    const note = errorText(err);
    try {
      markFailed(bucket, note, latencyMs);
    } catch {
      /* ignore secondary db error */
    }
    throw Object.assign(new Error(note), { latencyMs });
  }
}

function purgeOld(now: number) {
  const cutoff = Math.floor(now / 60_000) * 60_000 - retentionHours() * 3_600_000;
  const conn = db();
  conn.exec("BEGIN IMMEDIATE");
  try {
    purgeSamplesAndRollupsInTx(conn, cutoff);
    conn.prepare("DELETE FROM cycles WHERE bucket_ts < ?").run(cutoff);
    conn.prepare("DELETE FROM totals WHERE bucket_ts < ?").run(cutoff);
    conn.exec("COMMIT");
  } catch (err) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      /* preserve original error */
    }
    throw err;
  }
  invalidateMemoPrefix("awareness:");
  invalidateMemoPrefix("access-history");
  setMeta("last_purge_at", String(now));
  try {
    conn.exec("PRAGMA wal_checkpoint(PASSIVE)");
  } catch {
    /* ignore */
  }
}

function missingBuckets(currentMin: number, lookbackMin: number): number[] {
  const latest = currentMin - 60_000;
  const earliest = currentMin - lookbackMin * 60_000;
  const done = db()
    .prepare("SELECT bucket_ts FROM cycles WHERE ok = 1 AND bucket_ts >= ? AND bucket_ts <= ?")
    .all(earliest, latest) as { bucket_ts: number }[];
  const doneSet = new Set(done.map((r) => r.bucket_ts));
  const out: number[] = [];
  for (let b = earliest; b <= latest; b += 60_000) if (!doneSet.has(b)) out.push(b);
  return out;
}

type RunOpts = {
  manual?: boolean;
  maxBuckets?: number;
  lookbackMinutes?: number;
};

async function runOnce(opts: RunOpts = {}): Promise<CollectorRunResult> {
  const g = globalThis as unknown as { __sogaCollectorBusy?: boolean };
  if (g.__sogaCollectorBusy) {
    let nextRunAt = 0;
    try {
      nextRunAt = readState().next_run_at;
    } catch {
      /* database may be unavailable */
    }
    return { ok: false, collected: 0, failed: 0, note: "采集正在进行中", nextRunAt };
  }
  g.__sogaCollectorBusy = true;
  try {
    const conn = db();
    try {
      ensureTrackerDomains();
    } catch {
      /* keep collecting without tracker matches */
    }
    const state = readState();
    const now = Date.now();
    if (!opts.manual && now < state.next_run_at) {
      return { ok: true, collected: 0, failed: 0, note: "等待下次调度", nextRunAt: state.next_run_at };
    }
    const currentMin = Math.floor(now / 60_000) * 60_000;
    const okCount = (conn.prepare("SELECT COUNT(*) AS c FROM cycles WHERE ok = 1").get() as { c: number }).c;
    const initialBackfill = envInt("COLLECTOR_INITIAL_BACKFILL_MIN", DEFAULT_INITIAL_BACKFILL_MIN, 0, 30);
    const catchup = envInt("COLLECTOR_CATCHUP_MIN", DEFAULT_CATCHUP_MIN, 1, 10);
    const lookback = opts.lookbackMinutes ?? (okCount === 0 && initialBackfill > 0 ? initialBackfill : catchup);
    const maxBuckets = Math.max(1, Math.min(opts.maxBuckets ?? envInt("COLLECTOR_MAX_BUCKETS", 3, 1, 10), MAX_MANUAL_MINUTES));

    let pending = missingBuckets(currentMin, Math.max(1, lookback));
    // Oldest first so history fills in order.
    pending = pending.slice(0, maxBuckets);

    const nextMinute = nextScheduledRun(now);
    if (pending.length === 0) {
      writeState({ last_run_at: now, running: 1, next_run_at: nextMinute, cycle_sec: Math.round(intervalMs() / 1000) });
      return { ok: true, collected: 0, failed: 0, note: "最新窗口已采集", nextRunAt: nextMinute };
    }

    let collected = 0;
    for (const bucket of pending) {
      try {
        await collectBucket(bucket);
        collected++;
      } catch (err) {
        const failAt = Date.now();
        const failures = state.failures + 1;
        const nextRunAt = failAt + backoffMs(failures);
        const note = err instanceof Error ? err.message : String(err);
        writeState({
          running: 1,
          last_run_at: failAt,
          last_ok_at: collected > 0 ? failAt : state.last_ok_at,
          last_error_at: failAt,
          last_error: note,
          failures,
          next_run_at: nextRunAt,
          cycle_sec: Math.round(intervalMs() / 1000),
        });
        return { ok: false, collected, failed: 1, note, nextRunAt, error: note };
      }
    }

    const doneAt = Date.now();
    const nextRunAt = nextScheduledRun(doneAt);
    writeState({
      running: 1,
      last_run_at: doneAt,
      last_ok_at: doneAt,
      last_error: "",
      failures: 0,
      next_run_at: nextRunAt,
      cycle_sec: Math.round(intervalMs() / 1000),
    });

    const lastPurge = Number(getMeta("last_purge_at") ?? 0);
    if (Date.now() - lastPurge > 5 * 60_000) {
      try {
        purgeOld(Date.now());
      } catch {
        /* purge is best-effort */
      }
    }
    return { ok: true, collected, failed: 0, note: `已采集 ${collected} 个分钟窗口`, nextRunAt };
  } finally {
    g.__sogaCollectorBusy = false;
  }
}

export function runCollectorNow(opts: { minutes?: number } = {}): Promise<CollectorRunResult> {
  const minutes = Math.max(1, Math.min(opts.minutes ?? 5, MAX_MANUAL_MINUTES));
  // `manual: true` bypasses next_run_at inside runOnce without clobbering an active backoff when busy.
  return runOnce({ manual: true, lookbackMinutes: minutes, maxBuckets: minutes });
}

/** Clear exponential backoff so the collector retries promptly after MCP config changes. */
export function resetCollectorBackoff() {
  if (!storeEnabled()) return;
  try {
    writeState({ next_run_at: 0, failures: 0, last_error: "" });
  } catch {
    /* ignore if db unavailable */
  }
}

export function startCollector() {
  if (!collectorEnabled()) return;
  const g = globalThis as unknown as { __sogaCollectorStarted?: boolean };
  if (g.__sogaCollectorStarted) return;
  g.__sogaCollectorStarted = true;
  try {
    ensureTrackerDomains();
    writeState({ running: 1, cycle_sec: Math.round(intervalMs() / 1000) });
  } catch {
    /* surfaced via collectorStatus */
  }
  const tick = async () => {
    try {
      const state = readState();
      const now = Date.now();
      if (now >= state.next_run_at) {
        const res = await runOnce();
        if (res.ok && res.collected > 0) {
          console.log(`[collector] ${res.note}`);
        } else if (!res.ok) {
          console.warn(`[collector] 采集失败：${res.error ?? res.note}`);
        }
      }
    } catch (err) {
      console.warn(`[collector] ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      const delay = 10_000;
      const t = setTimeout(tick, delay);
      if (typeof t.unref === "function") t.unref();
    }
  };
  const first = setTimeout(tick, 1_500);
  if (typeof first.unref === "function") first.unref();
}

export function collectorStatus(): CollectorStatus {
  const base: CollectorStatus = {
    enabled: collectorEnabled(),
    running: false,
    lastRunAt: 0,
    lastOkAt: 0,
    lastErrorAt: 0,
    lastError: null,
    failures: 0,
    nextRunAt: 0,
    cycleSec: 60,
    intervalSec: Math.round(intervalMs() / 1000),
    retentionHours: retentionHours(),
    lastBucket: null,
    firstBucket: null,
    samples: 0,
    cyclesOk: 0,
    cyclesFailed: 0,
    trackerDomains: 0,
    dbSizeBytes: 0,
  };
  if (!storeEnabled()) return base;
  try {
    const conn = db();
    const st = readState();
    const range = conn
      .prepare(
        "SELECT (SELECT MIN(bucket_ts) FROM samples) AS a, (SELECT MAX(bucket_ts) FROM samples) AS b",
      )
      .get() as {
      a: number | null;
      b: number | null;
    };
    const samples = fastSampleCount(conn);
    const cycleCounts = conn
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END), 0) AS ok,
                COALESCE(SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END), 0) AS failed
         FROM cycles`,
      )
      .get() as { ok: number; failed: number };
    const domains = trackerDomainCount();
    return {
      ...base,
      running: Boolean(st.running),
      lastRunAt: st.last_run_at,
      lastOkAt: st.last_ok_at,
      lastErrorAt: st.last_error_at,
      lastError: st.last_error || null,
      failures: st.failures,
      nextRunAt: st.next_run_at,
      cycleSec: st.cycle_sec,
      lastBucket: range.b ?? null,
      firstBucket: range.a ?? null,
      samples,
      cyclesOk: cycleCounts.ok,
      cyclesFailed: cycleCounts.failed,
      trackerDomains: domains,
      dbSizeBytes: dbFileSize(),
    };
  } catch (err) {
    return { ...base, lastError: err instanceof Error ? err.message : String(err) };
  }
}

export function dbFileSize(): number {
  try {
    const p = dbPath();
    let total = 0;
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        total += fs.statSync(/* turbopackIgnore: true */ p + suffix).size;
      } catch {
        /* ignore */
      }
    }
    return total;
  } catch {
    return 0;
  }
}
