import "server-only";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA_SQL, SCHEMA_VERSION } from "@/lib/server/schema";
import { CURATED_TRACKER_CATEGORIES } from "@/lib/server/tracker-categories";
import { invalidateMemoPrefix } from "@/lib/server/memo";
import { markRollupBackfillNeeded } from "@/lib/server/rollups";

/**
 * Local SQLite history store (node:sqlite, no native build step).
 * A single connection is shared per process; WAL keeps readers unblocked
 * while the collector writes once a minute.
 */

export type StoreInfo = {
  enabled: boolean;
  path: string;
  error: string | null;
};

const g = globalThis as unknown as {
  __sogaDb?: DatabaseSync;
  __sogaDbError?: string | null;
  __sogaDbPath?: string;
  __sogaDomainsStamp?: string;
  __sogaDomainsCount?: number;
  __sogaTrackerEpoch?: number;
};

export function storeEnabled(): boolean {
  return process.env.SOGA_DB_DISABLED !== "1";
}

export function dbPath(): string {
  return path.resolve(/* turbopackIgnore: true */ process.env.SOGA_DB_PATH || path.join(process.cwd(), "data", "soga-monitor.db"));
}

export function trackerFilePath(): string {
  return path.resolve(/* turbopackIgnore: true */ process.env.SOGA_TRACKER_LIST || path.join(process.cwd(), "data", "public-domains.txt"));
}

/**
 * In container deployments where SOGA_TRACKER_LIST points into a persistent
 * volume (e.g. /data/public-domains.txt), initialise it once from the image's
 * bundled SOGA_TRACKER_SEED file if missing.
 */
export function seedTrackerFileIfMissing(targetFile: string = trackerFilePath()): boolean {
  if (fs.existsSync(/* turbopackIgnore: true */ targetFile)) return false;
  const rawSeed = process.env.SOGA_TRACKER_SEED?.trim();
  if (!rawSeed) return false;
  const seed = path.resolve(/* turbopackIgnore: true */ rawSeed);
  if (seed === targetFile || !fs.existsSync(/* turbopackIgnore: true */ seed)) return false;
  const dir = path.dirname(targetFile);
  const tmp = path.join(dir, `.${path.basename(targetFile)}.${process.pid}.seed.tmp`);
  try {
    fs.mkdirSync(/* turbopackIgnore: true */ dir, { recursive: true });
    fs.copyFileSync(/* turbopackIgnore: true */ seed, tmp);
    fs.renameSync(/* turbopackIgnore: true */ tmp, targetFile);
    return true;
  } catch {
    try {
      fs.unlinkSync(/* turbopackIgnore: true */ tmp);
    } catch {
      /* ignore */
    }
    return fs.existsSync(/* turbopackIgnore: true */ targetFile);
  }
}

export function openDb(): DatabaseSync {
  if (g.__sogaDb) return g.__sogaDb;
  if (!storeEnabled()) throw new Error("本地历史库已通过 SOGA_DB_DISABLED=1 关闭");
  const file = dbPath();
  try {
    fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("PRAGMA cache_size = -32768");
    db.exec("PRAGMA temp_store = MEMORY");
    const versionRow = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
    const existingVersion = versionRow?.user_version ?? 0;
    if (existingVersion > SCHEMA_VERSION) {
      throw new Error(`数据库版本 ${existingVersion} 高于当前程序支持的 ${SCHEMA_VERSION}`);
    }
    const rollupSchemaReady =
      existingVersion === SCHEMA_VERSION &&
      (
        db
          .prepare(
            `SELECT COUNT(*) AS c FROM sqlite_master
             WHERE (type = 'table' AND name IN ('rollup_user_total','rollup_15m_fleet','rollup_5m_fleet','rollup_hour_user_cum'))
                OR (type = 'index' AND name IN ('rollup_user_domain_latest_ts','rollup_user_host_latest_ts'))
                OR (type = 'trigger' AND name IN ('samples_ai_dirty','samples_ad_dirty','samples_au_dirty'))`,
          )
          .get() as { c: number }
      ).c === 9;
    if (!rollupSchemaReady) {
      db.exec(SCHEMA_SQL);
      // Lightweight in-place migrations for databases created by earlier builds.
      const cols = db.prepare("PRAGMA table_info(samples)").all() as { name: string }[];
      if (!cols.some((c) => c.name === "site")) {
        db.exec("ALTER TABLE samples ADD COLUMN site TEXT NOT NULL DEFAULT ''");
      }
      if (!cols.some((c) => c.name === "tracker_domain")) {
        db.exec("ALTER TABLE samples ADD COLUMN tracker_domain TEXT NOT NULL DEFAULT ''");
        db.exec("UPDATE samples SET tracker_domain = host WHERE tracker = 1 AND tracker_domain = ''");
      }
      if (
        existingVersion < 3 ||
        ((!db.prepare("SELECT 1 FROM rollup_user_total LIMIT 1").get() ||
          !db.prepare("SELECT 1 FROM rollup_15m_fleet LIMIT 1").get()) &&
          db.prepare("SELECT 1 FROM samples LIMIT 1").get())
      ) {
        markRollupBackfillNeeded(db);
      }
      if (existingVersion < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    } else if (
      !db.prepare("SELECT 1 FROM rollup_user_total LIMIT 1").get() &&
      !db.prepare("SELECT 1 FROM rollup_dirty LIMIT 1").get() &&
      db.prepare("SELECT 1 FROM samples LIMIT 1").get()
    ) {
      // Self-heal if samples exist in a v3 DB whose rollups were left empty without dirty markers.
      markRollupBackfillNeeded(db);
    }
    g.__sogaDb = db;
    g.__sogaDbError = null;
    g.__sogaDbPath = file;
    return db;
  } catch (err) {
    g.__sogaDbError = err instanceof Error ? err.message : String(err);
    throw err;
  }
}

export function storeInfo(): StoreInfo {
  const enabled = storeEnabled();
  let error: string | null = null;
  if (enabled) {
    try {
      openDb();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }
  return { enabled, path: g.__sogaDbPath ?? dbPath(), error: g.__sogaDbError ?? error };
}

export function closeDb() {
  try {
    g.__sogaDb?.close();
  } catch {
    /* ignore */
  }
  g.__sogaDb = undefined;
  g.__sogaDbPath = undefined;
  g.__sogaDomainsStamp = undefined;
  g.__sogaDomainsCount = undefined;
  g.__sogaTrackerEpoch = (g.__sogaTrackerEpoch ?? 0) + 1;
  g2.__sogaTrackerSet = undefined;
  g2.__sogaTrackerVersion = undefined;
  g2.__sogaTrackerStmt = undefined;
  g2.__sogaMatchCache?.clear();
}

export function getMeta(key: string): string | null {
  const row = openDb().prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value?: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(key: string, value: string) {
  openDb()
    .prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, value);
}

const CURATED_MAP = new Map<string, string>(Object.entries(CURATED_TRACKER_CATEGORIES));

function curatedCategoryFor(domain: string): string | null {
  const parts = domain.split(".");
  for (let i = 0; i <= parts.length - 2; i++) {
    const hit = CURATED_MAP.get(parts.slice(i).join("."));
    if (hit) return hit;
  }
  return null;
}

/**
 * Incrementally sync the `source = 'bundled'` rows in `tracker_domains` with
 * `target` (mutating `target` to hold only inserted/changed entries) so daily
 * updates avoid rewriting unchanged rows.
 */
function syncBundledTrackerTable(db: DatabaseSync, target: Map<string, string>): number {
  const now = Date.now();
  const toDelete: string[] = [];
  for (const r of db.prepare("SELECT domain, category FROM tracker_domains WHERE source = 'bundled'").iterate() as Iterable<{
    domain: string;
    category: string;
  }>) {
    const nextCat = target.get(r.domain);
    if (nextCat === undefined) {
      toDelete.push(r.domain);
    } else if (nextCat === r.category) {
      target.delete(r.domain);
    }
  }
  if (toDelete.length > 0 || target.size > 0) {
    const del = db.prepare("DELETE FROM tracker_domains WHERE domain = ? AND source = 'bundled'");
    const ins = db.prepare(
      "INSERT INTO tracker_domains (domain, category, source, updated_at) VALUES (?, ?, 'bundled', ?) ON CONFLICT(domain) DO UPDATE SET category = excluded.category, source = 'bundled', updated_at = excluded.updated_at",
    );
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const domain of toDelete) del.run(domain);
      for (const [domain, category] of target) ins.run(domain, category, now);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  const count = (db.prepare("SELECT COUNT(*) AS c FROM tracker_domains").get() as { c: number }).c;
  g.__sogaDomainsCount = count;
  g.__sogaTrackerEpoch = (g.__sogaTrackerEpoch ?? 0) + 1;
  g2.__sogaTrackerSet = undefined;
  g2.__sogaTrackerVersion = undefined;
  g2.__sogaMatchCache?.clear();
  invalidateMemoPrefix("awareness:");
  return count;
}

/**
 * Sync an already-parsed domain map directly into SQLite (used by domain-sync
 * to avoid re-reading and regex-parsing the 12 MB file it just wrote).
 */
export function replaceTrackerDomains(
  entries: Map<string, string | null>,
  file: string = trackerFilePath(),
): { count: number; error: string | null } {
  const db = openDb();
  const domains = new Map<string, string>();
  for (const [domain, explicit] of entries) {
    domains.set(domain, explicit || curatedCategoryFor(domain) || "blocklist");
  }
  for (const [d, cat] of CURATED_MAP) if (!domains.has(d)) domains.set(d, cat);
  if (domains.size === 0) {
    return { count: trackerDomainCount(), error: "公开域名库为空或格式不正确" };
  }
  let stamp = "";
  try {
    const st = fs.statSync(/* turbopackIgnore: true */ file);
    stamp = `${st.mtimeMs}:${st.size}`;
  } catch {
    stamp = "";
  }
  try {
    const count = syncBundledTrackerTable(db, domains);
    setMeta("tracker_source", file);
    if (stamp) setMeta("tracker_stamp", stamp);
    g.__sogaDomainsStamp = stamp || undefined;
    return { count, error: null };
  } catch (err) {
    invalidateTrackerDomainsCache();
    return { count: g.__sogaDomainsCount ?? 0, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Cached row count of `tracker_domains`, avoiding repeated full B-tree scans. */
export function trackerDomainCount(): number {
  if (g.__sogaDomainsCount !== undefined) return g.__sogaDomainsCount;
  const count = (openDb().prepare("SELECT COUNT(*) AS c FROM tracker_domains").get() as { c: number }).c;
  g.__sogaDomainsCount = count;
  return count;
}

/**
 * Load the bundled tracker list into SQLite the first time, and again when the
 * file changes (mtime + size). Domains that were added locally with another
 * source are preserved.
 */
export function ensureTrackerDomains(): { count: number; loaded: boolean; error: string | null } {
  const db = openDb();
  const file = trackerFilePath();
  seedTrackerFileIfMissing(file);
  let stamp = "missing";
  try {
    const st = fs.statSync(/* turbopackIgnore: true */ file);
    stamp = `${st.mtimeMs}:${st.size}`;
  } catch {
    stamp = "missing";
  }
  // Fast path: in-memory stamp matches and we already know the count — zero SQL queries.
  if (stamp !== "missing" && g.__sogaDomainsStamp === stamp && (g.__sogaDomainsCount ?? 0) > 0) {
    return { count: g.__sogaDomainsCount!, loaded: false, error: null };
  }
  const existing = trackerDomainCount();
  const persistedStamp = g.__sogaDomainsStamp ?? (getMeta("tracker_source") === file ? getMeta("tracker_stamp") : null);
  if (stamp !== "missing" && persistedStamp === stamp && existing > 0) {
    g.__sogaDomainsStamp = stamp;
    return { count: existing, loaded: false, error: null };
  }
  let text = "";
  if (stamp !== "missing") {
    try {
      text = fs.readFileSync(/* turbopackIgnore: true */ file, "utf8");
    } catch {
      stamp = "missing";
    }
  }
  if (stamp === "missing" || !text) {
    return { count: existing, loaded: false, error: existing === 0 ? `找不到公开域名库文件 ${file}` : null };
  }
  // Parse lazily to keep this module free of a client-shared import cycle.
  const valid = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
  const domains = new Map<string, string>();
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    line = line.replace(/^(?:0\.0\.0\.0|127\.0\.0\.1|::)\s+/, "");
    const [hostPart, catPart] = line.split(/[,\s]+/);
    const d = (hostPart ?? "").toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
    if (!valid.test(d) || domains.has(d)) continue;
    const cat = (catPart ?? "").trim().toLowerCase();
    domains.set(d, cat || curatedCategoryFor(d) || "blocklist");
  }
  // Always include the curated suffixes even if the list file lacks them.
  for (const [d, cat] of CURATED_MAP) if (!domains.has(d)) domains.set(d, cat);
  if (domains.size === 0) {
    return { count: existing, loaded: false, error: "公开域名库为空或格式不正确" };
  }
  try {
    const count = syncBundledTrackerTable(db, domains);
    setMeta("tracker_source", file);
    setMeta("tracker_stamp", stamp);
    g.__sogaDomainsStamp = stamp;
    return { count, loaded: true, error: null };
  } catch (err) {
    return { count: existing, loaded: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export type TrackerMatch = { category: string; domain: string };

const MATCH_CACHE_MAX = 4096;

/** Per-process tracker lookup caches (avoid holding all 418k domains in V8 heap). */
const g2 = globalThis as unknown as {
  __sogaTrackerSet?: Map<string, string>;
  __sogaTrackerVersion?: number;
  __sogaTrackerStmt?: ReturnType<DatabaseSync["prepare"]>;
  __sogaMatchCache?: Map<string, TrackerMatch | null>;
};

export function trackerSet(): Map<string, string> {
  const epoch = g.__sogaTrackerEpoch ?? 0;
  if (g2.__sogaTrackerSet && g2.__sogaTrackerVersion === epoch) return g2.__sogaTrackerSet;
  const db = openDb();
  const set = new Map<string, string>();
  for (const r of db.prepare("SELECT domain, category FROM tracker_domains").iterate() as Iterable<{
    domain: string;
    category: string;
  }>) {
    set.set(r.domain, r.category);
  }
  g2.__sogaTrackerSet = set;
  g2.__sogaTrackerVersion = epoch;
  return set;
}

/** Drop in-memory/DB file stamps so the next ensureTrackerDomains() re-reads the file. */
export function invalidateTrackerDomainsCache() {
  g.__sogaDomainsStamp = undefined;
  g.__sogaDomainsCount = undefined;
  g.__sogaTrackerEpoch = (g.__sogaTrackerEpoch ?? 0) + 1;
  g2.__sogaTrackerSet = undefined;
  g2.__sogaTrackerVersion = undefined;
  g2.__sogaMatchCache?.clear();
  try {
    if (storeEnabled()) setMeta("tracker_stamp", "");
  } catch {
    /* ignore if database is unavailable */
  }
}

export function matchTracker(host: string): TrackerMatch | null {
  const h = host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (!h || !h.includes(".") || h.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(h)) return null;
  const cache = (g2.__sogaMatchCache ??= new Map());
  if (cache.has(h)) {
    const hit = cache.get(h) ?? null;
    cache.delete(h);
    cache.set(h, hit);
    return hit;
  }
  const db = openDb();
  const stmt = (g2.__sogaTrackerStmt ??= db.prepare("SELECT category FROM tracker_domains WHERE domain = ?"));
  const parts = h.split(".");
  let match: TrackerMatch | null = null;
  for (let i = 0; i <= parts.length - 2; i++) {
    const candidate = parts.slice(i).join(".");
    const row = stmt.get(candidate) as { category?: string } | undefined;
    if (row?.category) {
      match = { category: row.category, domain: candidate };
      break;
    }
  }
  cache.set(h, match);
  if (cache.size > MATCH_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return match;
}
