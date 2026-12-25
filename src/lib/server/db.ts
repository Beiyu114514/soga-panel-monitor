import "server-only";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA_SQL, SCHEMA_VERSION } from "@/lib/server/schema";
import { CURATED_TRACKER_CATEGORIES } from "@/lib/server/tracker-categories";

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
    const versionRow = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
    const existingVersion = versionRow?.user_version ?? 0;
    if (existingVersion > SCHEMA_VERSION) {
      throw new Error(`数据库版本 ${existingVersion} 高于当前程序支持的 ${SCHEMA_VERSION}`);
    }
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
    if (existingVersion < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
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
  g2.__sogaTrackerSet = undefined;
  g2.__sogaTrackerVersion = undefined;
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

/**
 * Load the bundled tracker list into SQLite the first time, and again when the
 * file changes (mtime + size). Domains that were added locally with another
 * source are preserved.
 */
export function ensureTrackerDomains(): { count: number; loaded: boolean; error: string | null } {
  const db = openDb();
  const file = trackerFilePath();
  seedTrackerFileIfMissing(file);
  const existing = (db.prepare("SELECT COUNT(*) AS c FROM tracker_domains").get() as { c: number }).c;
  const persistedStamp = g.__sogaDomainsStamp ?? (getMeta("tracker_source") === file ? getMeta("tracker_stamp") : null);
  let stamp = "missing";
  let text = "";
  try {
    const st = fs.statSync(/* turbopackIgnore: true */ file);
    stamp = `${st.mtimeMs}:${st.size}`;
    if (persistedStamp === stamp && existing > 0) {
      g.__sogaDomainsStamp = stamp;
      return { count: existing, loaded: false, error: null };
    }
    text = fs.readFileSync(/* turbopackIgnore: true */ file, "utf8");
  } catch {
    stamp = "missing";
  }
  if (stamp === "missing" || !text) {
    return { count: existing, loaded: false, error: existing === 0 ? `找不到公开域名库文件 ${file}` : null };
  }
  // Parse lazily to keep this module free of a client-shared import cycle.
  const valid = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
  const curated = new Map<string, string>(Object.entries(CURATED_TRACKER_CATEGORIES));
  const curatedCategory = (domain: string): string | null => {
    const parts = domain.split(".");
    for (let i = 0; i <= parts.length - 2; i++) {
      const hit = curated.get(parts.slice(i).join("."));
      if (hit) return hit;
    }
    return null;
  };
  const domains = new Map<string, string>();
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    line = line.replace(/^(?:0\.0\.0\.0|127\.0\.0\.1|::)\s+/, "");
    const [hostPart, catPart] = line.split(/[,\s]+/);
    const d = (hostPart ?? "").toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
    if (!valid.test(d) || domains.has(d)) continue;
    const cat = (catPart ?? "").trim().toLowerCase();
    domains.set(d, cat || curatedCategory(d) || "blocklist");
  }
  // Always include the curated suffixes even if the list file lacks them.
  for (const [d, cat] of curated) if (!domains.has(d)) domains.set(d, cat);
  if (domains.size === 0) {
    return { count: existing, loaded: false, error: "公开域名库为空或格式不正确" };
  }
  const now = Date.now();
  const ins = db.prepare(
    "INSERT INTO tracker_domains (domain, category, source, updated_at) VALUES (?, ?, 'bundled', ?) ON CONFLICT(domain) DO UPDATE SET category = excluded.category, source = 'bundled', updated_at = excluded.updated_at",
  );
  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM tracker_domains WHERE source = 'bundled'");
    for (const [domain, category] of domains) ins.run(domain, category, now);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    return { count: existing, loaded: false, error: err instanceof Error ? err.message : String(err) };
  }
  setMeta("tracker_source", file);
  setMeta("tracker_stamp", stamp);
  g.__sogaDomainsStamp = stamp;
  const count = (db.prepare("SELECT COUNT(*) AS c FROM tracker_domains").get() as { c: number }).c;
  return { count, loaded: true, error: null };
}

export type TrackerMatch = { category: string; domain: string };

/** Loads the domain set once per process for in-memory suffix matching. */
const g2 = globalThis as unknown as {
  __sogaTrackerSet?: Map<string, string>;
  __sogaTrackerVersion?: string;
};

export function trackerSet(): Map<string, string> {
  const db = openDb();
  const row = db.prepare("SELECT COUNT(*) AS c, MAX(updated_at) AS u FROM tracker_domains").get() as {
    c: number;
    u: number | null;
  };
  const version = `${row.u ?? 0}:${row.c}`;
  if (g2.__sogaTrackerSet && g2.__sogaTrackerVersion === version) return g2.__sogaTrackerSet;
  const set = new Map<string, string>();
  for (const r of db.prepare("SELECT domain, category FROM tracker_domains").iterate() as Iterable<{
    domain: string;
    category: string;
  }>) {
    set.set(r.domain, r.category);
  }
  g2.__sogaTrackerSet = set;
  g2.__sogaTrackerVersion = version;
  return set;
}

/** Drop in-memory/DB file stamps so the next ensureTrackerDomains() re-reads the file. */
export function invalidateTrackerDomainsCache() {
  g.__sogaDomainsStamp = undefined;
  g2.__sogaTrackerSet = undefined;
  g2.__sogaTrackerVersion = undefined;
  try {
    if (storeEnabled()) setMeta("tracker_stamp", "");
  } catch {
    /* ignore if database is unavailable */
  }
}

export function matchTracker(host: string): TrackerMatch | null {
  const h = host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (!h || !h.includes(".") || h.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(h)) return null;
  const set = trackerSet();
  const parts = h.split(".");
  for (let i = 0; i <= parts.length - 2; i++) {
    const candidate = parts.slice(i).join(".");
    const category = set.get(candidate);
    if (category) return { category, domain: candidate };
  }
  return null;
}
