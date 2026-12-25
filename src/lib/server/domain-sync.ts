import "server-only";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_DOMAIN_SYNC_SETTINGS,
  DOMAIN_SOURCES,
  DOMAIN_SYNC_INTERVALS,
  isDomainSyncInterval,
  normalizeDomainSyncSettings,
  type DomainSourceDef,
  type DomainSyncSettingsInput,
} from "@/lib/shared/domain-sources";
import { parseDomainListText } from "@/lib/shared/domain-list";
import { isHighRiskCategory, isValidDomain, normalizeDomain, TRACKER_CATEGORY_LABEL } from "@/lib/shared/risk";
import type {
  DomainSyncResultDTO,
  DomainSyncSourceResultDTO,
  DomainSyncViewDTO,
} from "@/lib/shared/dto";
import { CURATED_TRACKER_CATEGORIES } from "@/lib/server/tracker-categories";
import {
  getMeta,
  openDb,
  replaceTrackerDomains,
  seedTrackerFileIfMissing,
  setMeta,
  storeEnabled,
  trackerFilePath,
} from "@/lib/server/db";
import { invalidateMemoPrefix } from "@/lib/server/memo";
import { isDemoMode } from "@/lib/server/demo";

export type DomainSyncErrorCode = "invalid_argument" | "busy" | "store_disabled" | "sync_error";

export class DomainSyncError extends Error {
  readonly code: DomainSyncErrorCode;
  readonly status: number;

  constructor(code: DomainSyncErrorCode, message: string, status: number) {
    super(message);
    this.name = "DomainSyncError";
    this.code = code;
    this.status = status;
  }
}

export function isDomainSyncError(err: unknown): err is DomainSyncError {
  return err instanceof DomainSyncError;
}

const META_SETTINGS = "domain_sync.settings";
const META_STATE = "domain_sync.state";
const HOUR_MS = 60 * 60_000;
const FETCH_TIMEOUT_MS = 60_000;
const MAX_FETCH_BYTES = 40 * 1024 * 1024;
const FETCH_CONCURRENCY = 4;

type StoredSettings = DomainSyncSettingsInput & { updatedAt: number };

type StoredState = {
  lastRunAt: number;
  lastOkAt: number;
  lastErrorAt: number;
  lastError: string | null;
  failures: number;
  nextRunAt: number;
  lastResult: DomainSyncResultDTO | null;
};

type MemberRow = { domain: string; source: string; category: string };

type FileEntry = { domain: string; category: string | null };

type FetchedSource = {
  def: DomainSourceDef;
  ok: boolean;
  lines: number;
  domains: string[];
  error: string | null;
};

type SyncSourceResult = DomainSyncSourceResultDTO & { def: DomainSourceDef };

const g = globalThis as unknown as {
  __sogaDomainSyncBusy?: boolean;
  __sogaDomainSyncStarted?: boolean;
  __sogaDomainSyncUncaughtFailures?: number;
  __sogaDomainSyncRetryAfter?: number;
};

const curated = new Map<string, string>(Object.entries(CURATED_TRACKER_CATEGORIES));

function curatedFor(domain: string): string | null {
  const parts = domain.split(".");
  for (let i = 0; i <= parts.length - 2; i++) {
    const hit = curated.get(parts.slice(i).join("."));
    if (hit) return hit;
  }
  return null;
}

function emptyState(): StoredState {
  return {
    lastRunAt: 0,
    lastOkAt: 0,
    lastErrorAt: 0,
    lastError: null,
    failures: 0,
    nextRunAt: 0,
    lastResult: null,
  };
}

function readJson<T>(key: string): T | null {
  try {
    const raw = getMeta(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  setMeta(key, JSON.stringify(value));
}

function readSettings(): StoredSettings {
  const raw = readJson<Record<string, unknown>>(META_SETTINGS);
  if (!raw) return { ...DEFAULT_DOMAIN_SYNC_SETTINGS, updatedAt: 0 };
  const normalized = normalizeDomainSyncSettings(raw);
  const updatedAt = typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0;
  return { ...normalized, updatedAt };
}

function readState(): StoredState {
  const raw = readJson<Partial<StoredState>>(META_STATE);
  if (!raw || typeof raw !== "object") return emptyState();
  return {
    lastRunAt: Number(raw.lastRunAt) || 0,
    lastOkAt: Number(raw.lastOkAt) || 0,
    lastErrorAt: Number(raw.lastErrorAt) || 0,
    lastError: typeof raw.lastError === "string" && raw.lastError ? raw.lastError : null,
    failures: Number.isFinite(Number(raw.failures)) ? Math.max(0, Math.floor(Number(raw.failures))) : 0,
    nextRunAt: Number(raw.nextRunAt) || 0,
    lastResult: raw.lastResult && typeof raw.lastResult === "object" ? raw.lastResult : null,
  };
}

function writeState(state: StoredState) {
  writeJson(META_STATE, state);
}

function intervalMsOf(settings: Pick<DomainSyncSettingsInput, "intervalHours">): number {
  return settings.intervalHours * HOUR_MS;
}

function backoffMs(failures: number): number {
  return Math.min(6 * HOUR_MS, 10 * 60_000 * 2 ** Math.min(Math.max(failures, 1) - 1, 5));
}

function nextRunAfter(settings: DomainSyncSettingsInput, now: number, failures: number): number {
  if (!settings.enabled) return 0;
  const interval = intervalMsOf(settings);
  if (failures <= 0) return now + interval;
  return now + Math.min(interval, backoffMs(failures));
}

function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 300);
}

function readMembers(): Map<string, { source: string; category: string }> {
  const out = new Map<string, { source: string; category: string }>();
  try {
    const rows = openDb()
      .prepare("SELECT domain, source, category FROM domain_sync_members")
      .all() as unknown as MemberRow[];
    for (const row of rows) out.set(row.domain, { source: row.source, category: row.category });
  } catch {
    /* treated as empty */
  }
  return out;
}

function replaceMembers(
  members: Map<string, { source: string; category: string }>,
  previous: Map<string, { source: string; category: string }>,
) {
  const conn = openDb();
  const toDelete: string[] = [];
  for (const domain of previous.keys()) {
    if (!members.has(domain)) toDelete.push(domain);
  }
  const toUpsert: [string, string, string][] = [];
  for (const [domain, member] of members) {
    const prev = previous.get(domain);
    if (!prev || prev.source !== member.source || prev.category !== member.category) {
      toUpsert.push([domain, member.source, member.category]);
    }
  }
  if (toDelete.length === 0 && toUpsert.length === 0) return;
  const del = conn.prepare("DELETE FROM domain_sync_members WHERE domain = ?");
  const ins = conn.prepare(
    "INSERT INTO domain_sync_members (domain, source, category) VALUES (?, ?, ?) ON CONFLICT(domain) DO UPDATE SET source = excluded.source, category = excluded.category",
  );
  conn.exec("BEGIN IMMEDIATE");
  try {
    for (const domain of toDelete) del.run(domain);
    for (const [domain, source, category] of toUpsert) ins.run(domain, source, category);
    conn.exec("COMMIT");
  } catch (err) {
    conn.exec("ROLLBACK");
    throw err;
  }
}

function readExistingFile(file: string): Map<string, FileEntry> {
  const out = new Map<string, FileEntry>();
  let text = "";
  try {
    text = fs.readFileSync(/* turbopackIgnore: true */ file, "utf8");
  } catch {
    return out;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    line = line.replace(/^(?:0\.0\.0\.0|127\.0\.0\.1|::)\s+/, "");
    const [hostPart, catPart] = line.split(/[,\s]+/);
    const domain = normalizeDomain(hostPart ?? "");
    if (!isValidDomain(domain) || out.has(domain)) continue;
    const category = (catPart ?? "").trim().toLowerCase() || null;
    out.set(domain, { domain, category });
  }
  return out;
}

function readHeaderSyncedAt(file: string): number {
  let fd: number | null = null;
  try {
    fd = fs.openSync(/* turbopackIgnore: true */ file, "r");
    const buf = Buffer.alloc(4096);
    const bytes = fs.readSync(fd, buf, 0, buf.length, 0);
    const head = buf.subarray(0, bytes).toString("utf8");
    const match = /^#\s*Last synced:\s*(\S+)/m.exec(head);
    if (!match) return 0;
    const ts = Date.parse(match[1]);
    return Number.isFinite(ts) ? ts : 0;
  } catch {
    return 0;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
}

async function readTextLimited(res: Response, maxBytes: number): Promise<string> {
  const cl = res.headers.get("content-length");
  if (cl != null) {
    const size = Number(cl);
    if (Number.isFinite(size) && size > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error("响应超过 40MB 上限");
    }
  }
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) throw new Error("响应超过 40MB 上限");
    return text;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let total = 0;
  const parts: string[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("响应超过 40MB 上限");
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
  } finally {
    reader.releaseLock();
  }
  return parts.join("");
}

async function fetchText(url: string): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "soga-monitor-domain-sync/1.0", Accept: "text/plain, application/json, */*" },
        cache: "no-store",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await readTextLimited(res, MAX_FETCH_BYTES);
    } catch (err) {
      lastError = err;
      if (err instanceof Error && err.message.includes("超过 40MB 上限")) break;
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1_500));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (true) {
      const idx = next++;
      if (idx >= items.length) break;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

async function fetchSource(def: DomainSourceDef): Promise<FetchedSource> {
  const all = new Set<string>();
  let lines = 0;
  try {
    if (def.files.length === 0) {
      for (const raw of def.inlineDomains ?? []) {
        lines++;
        const domain = normalizeDomain(raw);
        if (isValidDomain(domain)) all.add(domain);
      }
    }
    for (const file of def.files) {
      const text = await fetchText(file.url);
      const parsed = parseDomainListText(text, file.format ?? "plain");
      lines += parsed.lines;
      for (const domain of parsed.domains) all.add(domain);
    }
    if (all.size === 0) {
      return { def, ok: false, lines, domains: [], error: def.files.length === 0 ? "内置域名列表为空" : "解析结果为空" };
    }
    return { def, ok: true, lines, domains: [...all], error: null };
  } catch (err) {
    return { def, ok: false, lines, domains: [], error: errorText(err) };
  }
}

function writeFileAtomic(file: string, text: string) {
  fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    fs.writeFileSync(/* turbopackIgnore: true */ tmp, text, "utf8");
    fs.renameSync(/* turbopackIgnore: true */ tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(/* turbopackIgnore: true */ tmp);
    } catch {
      /* ignore */
    }
    const code = (err as NodeJS.ErrnoException)?.code;
    // Some Docker mounts make the file writable but not its directory; fall
    // back to an in-place write in that case.
    if (code === "EACCES" || code === "EPERM" || code === "EXDEV") {
      fs.writeFileSync(/* turbopackIgnore: true */ file, text, "utf8");
      return;
    }
    throw err;
  }
}

function buildHeader(selected: DomainSourceDef[], finishedAt: number, trigger: "manual" | "schedule"): string[] {
  return [
    "# Public domain blocklist for soga-monitor (TRACKER detection)",
    "# Base/local entries are preserved; base source: StevenBlack/hosts (https://github.com/StevenBlack/hosts, MIT) + local additions.",
    "# Managed lists are auto-synced from:",
    ...selected.map(
      (s) => `# - ${s.name} (${s.projectUrl}, ${s.license}) -> ${s.category}`,
    ),
    `# Last synced: ${new Date(finishedAt).toISOString()} (${trigger})`,
    `# One domain per line, optional ',category' (${Object.keys(TRACKER_CATEGORY_LABEL).join("/")}).`,
    "# Suffix matching is applied (subdomains are covered).",
  ];
}

async function performSync(trigger: "manual" | "schedule"): Promise<DomainSyncResultDTO> {
  if (!storeEnabled()) {
    throw new DomainSyncError("store_disabled", "本地数据库已关闭（SOGA_DB_DISABLED=1），无法同步域名库", 503);
  }
  const settings = readSettings();
  const selected = DOMAIN_SOURCES.filter((source) => settings.sourceIds.includes(source.id));
  if (selected.length === 0) throw new DomainSyncError("invalid_argument", "未选择任何域名来源", 400);
  const file = trackerFilePath();
  seedTrackerFileIfMissing(file);
  const startedAt = Date.now();

  // 1. Fetch & parse every selected source independently with bounded concurrency
  //    while preserving registry priority order in `fetched`.
  const fetched = await mapWithConcurrency(selected, FETCH_CONCURRENCY, fetchSource);

  // 2. Split existing file into previously-managed and base/local entries.
  const existing = readExistingFile(file);
  const previousMembers = readMembers();
  const previousBySource = new Map<string, { domain: string; category: string }[]>();
  for (const [domain, member] of previousMembers) {
    const list = previousBySource.get(member.source) ?? [];
    list.push({ domain, category: member.category });
    previousBySource.set(member.source, list);
  }
  const legacy = new Map<string, string>();
  const hadMembers = previousMembers.size > 0;
  if (!hadMembers) {
    for (const entry of existing.values()) {
      if (entry.category && isHighRiskCategory(entry.category)) legacy.set(entry.domain, entry.category);
    }
  }
  const baseEntries: FileEntry[] = [];
  for (const entry of existing.values()) {
    if (hadMembers ? previousMembers.has(entry.domain) : legacy.has(entry.domain)) continue;
    baseEntries.push(entry);
  }
  const existingManagedCount = Math.max(0, existing.size - baseEntries.length);

  // 3. Merge managed domains in registry priority order, preserving old entries
  //    for sources whose fetch failed.
  const managed = new Map<string, { source: string; category: string }>();
  const resultsById = new Map<string, SyncSourceResult>();
  for (const item of fetched) {
    const result: SyncSourceResult = {
      def: item.def,
      id: item.def.id,
      name: item.def.name,
      category: item.def.category,
      ok: item.ok,
      lines: item.lines,
      domains: item.domains.length,
      added: 0,
      preserved: false,
      error: item.error,
    };
    if (item.ok) {
      let added = 0;
      for (const domain of item.domains) {
        if (managed.has(domain)) continue;
        // Never downgrade an explicit source category (e.g. malware/phishing/fraud/card3ds)
        // via curated ad/analytics suffixes; only refine generic blocklist sources.
        const category =
          item.def.category === "blocklist" ? (curatedFor(domain) ?? "blocklist") : item.def.category;
        managed.set(domain, { source: item.def.id, category });
        added++;
      }
      result.added = added;
    } else if (hadMembers) {
      let preserved = 0;
      for (const member of previousBySource.get(item.def.id) ?? []) {
        if (managed.has(member.domain)) continue;
        managed.set(member.domain, { source: item.def.id, category: member.category });
        preserved++;
      }
      result.added = preserved;
      result.preserved = preserved > 0;
    }
    resultsById.set(item.def.id, result);
  }

  const failedItems = fetched.filter((item) => !item.ok);
  // Keep legacy high-risk entries across consecutive partial failures until a
  // full sync succeeds, so repeated outages cannot wipe bundled high-risk lists.
  let legacyPreserved = 0;
  if (failedItems.length > 0) {
    if (!hadMembers && legacy.size > 0) {
      for (const [domain, category] of legacy) {
        if (!managed.has(domain)) {
          managed.set(domain, { source: "legacy", category });
          legacyPreserved++;
        }
      }
    } else if (hadMembers) {
      for (const member of previousBySource.get("legacy") ?? []) {
        if (!managed.has(member.domain)) {
          managed.set(member.domain, { source: "legacy", category: member.category });
          legacyPreserved++;
        }
      }
    }
    if (legacyPreserved > 0) {
      for (const item of failedItems) {
        const row = resultsById.get(item.def.id);
        if (row) row.preserved = true;
      }
    }
  }

  const sourceResults: DomainSyncSourceResultDTO[] = selected.map((def) => {
    const row = resultsById.get(def.id)!;
    return {
      id: row.id,
      name: row.name,
      category: row.category,
      ok: row.ok,
      lines: row.lines,
      domains: row.domains,
      added: row.added,
      preserved: row.preserved,
      error: row.error,
    };
  });
  const finishedFetchAt = Date.now();

  // 4. No source (or no remote source when remote sources are selected)
  //    succeeded: keep the current file and membership untouched.
  const remoteFetched = fetched.filter((item) => item.def.files.length > 0);
  const allRemoteFailed = remoteFetched.length > 0 && !remoteFetched.some((item) => item.ok);
  if (!fetched.some((item) => item.ok) || allRemoteFailed) {
    const error = failedItems.map((item) => `${item.def.name}: ${item.error}`).join("; ").slice(0, 500);
    const prevState = readState();
    const failures = prevState.failures + 1;
    const result: DomainSyncResultDTO = {
      ok: false,
      trigger,
      startedAt,
      finishedAt: finishedFetchAt,
      durationMs: finishedFetchAt - startedAt,
      totalEntries: existing.size,
      managedEntries: existingManagedCount,
      baseEntries: baseEntries.length,
      categoryCounts: {},
      sources: sourceResults,
      note: allRemoteFailed
        ? "所有远程来源拉取失败，现有域名库保持不变"
        : "所有来源拉取失败，现有域名库保持不变",
      error,
    };
    writeState({
      ...prevState,
      lastRunAt: finishedFetchAt,
      lastErrorAt: finishedFetchAt,
      lastError: error,
      failures,
      nextRunAt: nextRunAfter(settings, finishedFetchAt, failures),
      lastResult: result,
    });
    return result;
  }

  // 5. Compose and write the merged, deduplicated file.
  const existingSize = existing.size;
  existing.clear();
  previousBySource.clear();
  legacy.clear();

  const finalMap = new Map<string, string | null>();
  for (const [domain, member] of managed) finalMap.set(domain, member.category);
  for (const entry of baseEntries) if (!finalMap.has(entry.domain)) finalMap.set(entry.domain, entry.category);
  const ordered = [...finalMap.keys()].sort();
  const categoryCounts: Record<string, number> = {};
  for (const domain of ordered) {
    const explicit = finalMap.get(domain);
    const category = explicit ?? curatedFor(domain) ?? "blocklist";
    categoryCounts[category] = (categoryCounts[category] ?? 0) + 1;
  }
  const body = ordered.map((domain) => {
    const cat = finalMap.get(domain);
    return cat ? `${domain},${cat}` : domain;
  });
  const finishedAt = Date.now();
  const text = [...buildHeader(selected, finishedAt, trigger), ...body].join("\n") + "\n";
  let writeError: string | null = null;
  try {
    writeFileAtomic(file, text);
  } catch (err) {
    writeError = errorText(err);
  }
  if (writeError) {
    const prevState = readState();
    const failures = prevState.failures + 1;
    const error = `写入域名库文件失败: ${writeError}`.slice(0, 500);
    const result: DomainSyncResultDTO = {
      ok: false,
      trigger,
      startedAt,
      finishedAt,
      durationMs: finishedAt - startedAt,
      totalEntries: existingSize,
      managedEntries: existingManagedCount,
      baseEntries: baseEntries.length,
      categoryCounts: {},
      sources: sourceResults,
      note: "域名库文件写入失败，现有域名库保持不变",
      error,
    };
    writeState({
      ...prevState,
      lastRunAt: finishedAt,
      lastErrorAt: finishedAt,
      lastError: error,
      failures,
      nextRunAt: nextRunAfter(settings, finishedAt, failures),
      lastResult: result,
    });
    return result;
  }

  // 6. Persist membership delta, sync tracker_domains directly from finalMap (no re-read/re-parse).
  let reloadError: string | null = null;
  try {
    replaceMembers(managed, previousMembers);
    previousMembers.clear();
    const loaded = replaceTrackerDomains(finalMap, file);
    if (loaded.error) reloadError = loaded.error;
    invalidateMemoPrefix("awareness:");
  } catch (err) {
    reloadError = errorText(err);
  }
  const failedCount = sourceResults.filter((s) => !s.ok).length;
  const ok = failedCount === 0 && !reloadError;
  let error: string | null = null;
  if (failedCount > 0) {
    error = sourceResults
      .filter((s) => !s.ok)
      .map((s) => `${s.name}: ${s.error ?? "失败"}`)
      .join("; ")
      .slice(0, 500);
    if (reloadError) error = `${error}; 重载失败: ${reloadError}`;
  } else if (reloadError) {
    error = `域名库已写入但重新载入失败: ${reloadError}`;
  }
  const baseCount = ordered.length - managed.size;
  const note =
    failedCount === 0
      ? `同步完成：${ordered.length.toLocaleString("en-US")} 个域名（管理 ${managed.size.toLocaleString("en-US")} / 保留基础 ${baseCount.toLocaleString("en-US")}）`
      : `部分来源失败（${failedCount}/${sourceResults.length}），已保留失败来源的旧条目并更新其余来源`;
  const result: DomainSyncResultDTO = {
    ok,
    trigger,
    startedAt,
    finishedAt,
    durationMs: finishedAt - startedAt,
    totalEntries: ordered.length,
    managedEntries: managed.size,
    baseEntries: baseCount,
    categoryCounts,
    sources: sourceResults,
    note,
    error,
  };
  const prevState = readState();
  const failures = ok ? 0 : prevState.failures + 1;
  writeState({
    lastRunAt: finishedAt,
    lastOkAt: ok ? finishedAt : prevState.lastOkAt,
    lastErrorAt: ok ? prevState.lastErrorAt : finishedAt,
    lastError: error,
    failures,
    nextRunAt: nextRunAfter(settings, finishedAt, failures),
    lastResult: result,
  });
  return result;
}

export async function runDomainSyncNow(trigger: "manual" | "schedule" = "manual"): Promise<DomainSyncResultDTO> {
  if (g.__sogaDomainSyncBusy) throw new DomainSyncError("busy", "域名库同步正在进行中", 409);
  g.__sogaDomainSyncBusy = true;
  try {
    return await performSync(trigger);
  } finally {
    g.__sogaDomainSyncBusy = false;
  }
}

export function saveDomainSyncSettings(input: unknown): DomainSyncViewDTO {
  if (!storeEnabled()) {
    throw new DomainSyncError("store_disabled", "本地数据库已关闭（SOGA_DB_DISABLED=1），无法保存域名同步设置", 503);
  }
  const raw = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  if (typeof raw.enabled !== "boolean") throw new DomainSyncError("invalid_argument", "enabled 必须是布尔值", 400);
  if (!isDomainSyncInterval(raw.intervalHours)) {
    throw new DomainSyncError("invalid_argument", `同步间隔只能是 ${DOMAIN_SYNC_INTERVALS.join(" / ")} 小时`, 400);
  }
  if (!Array.isArray(raw.sourceIds)) throw new DomainSyncError("invalid_argument", "sourceIds 必须是数组", 400);
  const validIds = new Set(DOMAIN_SOURCES.map((source) => source.id));
  if (raw.sourceIds.some((id) => typeof id !== "string" || !validIds.has(id))) {
    throw new DomainSyncError("invalid_argument", "包含未知的域名来源", 400);
  }
  if (raw.sourceIds.length === 0) throw new DomainSyncError("invalid_argument", "至少选择一个域名来源", 400);
  const normalized = normalizeDomainSyncSettings(raw);
  if (normalized.sourceIds.length === 0) throw new DomainSyncError("invalid_argument", "至少选择一个域名来源", 400);
  const saved: StoredSettings = { ...normalized, updatedAt: Date.now() };
  writeJson(META_SETTINGS, saved);
  const prev = readState();
  const nextRunAt = saved.enabled ? Date.now() + 5_000 : 0;
  writeState({ ...prev, nextRunAt, failures: 0, lastError: saved.enabled ? prev.lastError : null });
  g.__sogaDomainSyncUncaughtFailures = 0;
  g.__sogaDomainSyncRetryAfter = 0;
  return getDomainSyncView();
}

export function getDomainSyncView(): DomainSyncViewDTO {
  let storeError: string | null = null;
  let settings: StoredSettings = { ...DEFAULT_DOMAIN_SYNC_SETTINGS, updatedAt: 0 };
  let state = emptyState();
  const enabled = storeEnabled();
  if (enabled) {
    try {
      settings = readSettings();
      state = readState();
    } catch (err) {
      storeError = errorText(err);
    }
  }
  return {
    storeEnabled: enabled,
    storeError,
    demo: isDemoMode(),
    intervals: [...DOMAIN_SYNC_INTERVALS],
    settings: {
      enabled: settings.enabled,
      intervalHours: settings.intervalHours,
      sourceIds: settings.sourceIds,
      updatedAt: settings.updatedAt,
    },
    status: {
      running: Boolean(g.__sogaDomainSyncBusy),
      enabled: settings.enabled,
      intervalHours: settings.intervalHours,
      sourceIds: settings.sourceIds,
      lastRunAt: state.lastRunAt,
      lastOkAt: state.lastOkAt,
      lastErrorAt: state.lastErrorAt,
      lastError: state.lastError,
      failures: state.failures,
      nextRunAt: settings.enabled ? state.nextRunAt || 0 : 0,
      outputFile: trackerFilePath(),
      managedDomains: state.lastResult?.managedEntries ?? 0,
      baseDomains: state.lastResult?.baseEntries ?? 0,
      lastResult: state.lastResult,
    },
  };
}

export function startDomainSyncScheduler() {
  if (!storeEnabled() || isDemoMode()) return;
  if (g.__sogaDomainSyncStarted) return;
  g.__sogaDomainSyncStarted = true;
  const tick = async () => {
    try {
      const now = Date.now();
      if (now < (g.__sogaDomainSyncRetryAfter ?? 0)) return;
      const settings = readSettings();
      if (settings.enabled) {
        const state = readState();
        // On a fresh database, avoid triggering a full 12-source download 8s after
        // boot if the bundled list file was already synced within the interval.
        if (state.lastRunAt === 0 && state.nextRunAt === 0) {
          const file = trackerFilePath();
          seedTrackerFileIfMissing(file);
          const bundledAt = readHeaderSyncedAt(file);
          const deferred = bundledAt > 0 ? bundledAt + intervalMsOf(settings) : 0;
          if (deferred > now) {
            writeState({ ...state, nextRunAt: deferred });
            return;
          }
        }
        if (now >= (state.nextRunAt || 0)) {
          const res = await runDomainSyncNow("schedule");
          g.__sogaDomainSyncUncaughtFailures = 0;
          g.__sogaDomainSyncRetryAfter = 0;
          if (res.ok) console.log(`[domain-sync] ${res.note}`);
          else console.warn(`[domain-sync] ${res.note}${res.error ? `：${res.error}` : ""}`);
        }
      }
    } catch (err) {
      if (!(isDomainSyncError(err) && err.code === "busy")) {
        const fails = (g.__sogaDomainSyncUncaughtFailures ?? 0) + 1;
        g.__sogaDomainSyncUncaughtFailures = fails;
        g.__sogaDomainSyncRetryAfter = Date.now() + backoffMs(fails);
        console.warn(`[domain-sync] ${errorText(err)}`);
      }
    } finally {
      const t = setTimeout(tick, 30_000);
      if (typeof t.unref === "function") t.unref();
    }
  };
  const first = setTimeout(tick, 8_000);
  if (typeof first.unref === "function") first.unref();
}
