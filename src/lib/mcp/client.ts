import "server-only";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { z } from "zod";
import { READ_ONLY_TOOLS, type ReadOnlyTool } from "@/lib/soga/types";
import { effectiveMcp } from "@/lib/server/mcp-settings";

export class SogaToolError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "SogaToolError";
    this.code = code;
  }
}

export function isSogaError(err: unknown): err is SogaToolError {
  return err instanceof SogaToolError;
}

export function errorPayload(err: unknown): { code: string; message: string } {
  if (isSogaError(err)) return { code: err.code, message: err.message };
  const message = err instanceof Error ? err.message : String(err);
  return { code: "upstream_error", message };
}

type CallOptions = {
  timeoutMs?: number;
  cacheMs?: number;
  /** bypass cache */
  fresh?: boolean;
};

type CacheEntry = { value: unknown; at: number };
type Health = {
  lastOkAt: number;
  lastErrorAt: number;
  lastError: string | null;
  lastLatencyMs: number;
  calls: number;
  startedAt: number;
};

interface SogaGlobals {
  __sogaMCP?: Promise<Client>;
  __sogaCache?: Map<string, CacheEntry>;
  __sogaInflight?: Map<string, Promise<unknown>>;
  __sogaEpoch?: number;
  __sogaGate?: Gate;
  __sogaAccessGate?: Gate;
  __sogaHealth?: Health;
}

const g = globalThis as unknown as SogaGlobals;

const cache: Map<string, CacheEntry> = (g.__sogaCache ??= new Map());
const inflight: Map<string, Promise<unknown>> = (g.__sogaInflight ??= new Map());
const health: Health = (g.__sogaHealth ??= {
  lastOkAt: 0,
  lastErrorAt: 0,
  lastError: null,
  lastLatencyMs: 0,
  calls: 0,
  startedAt: Date.now(),
});

/** A tiny FIFO gate with a concurrency cap and a minimum spacing between starts. */
class Gate {
  private running = 0;
  private lastStart = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private queue: Array<() => void> = [];
  constructor(
    private max: number,
    private spacingMs: number,
  ) {}
  private pump() {
    if (this.running >= this.max || this.queue.length === 0) return;
    const wait = Math.max(0, this.lastStart + this.spacingMs - Date.now());
    if (wait > 0) {
      if (!this.timer) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this.pump();
        }, wait);
      }
      return;
    }
    const next = this.queue.shift()!;
    this.running++;
    this.lastStart = Date.now();
    next();
    this.pump();
  }
  run<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push(() => {
        fn()
          .then(resolve, reject)
          .finally(() => {
            this.running--;
            this.pump();
          });
      });
      this.pump();
    });
  }
}

// The panel serialises heavy access-log queries; parallel calls come back busy.
const gate: Gate = (g.__sogaGate ??= new Gate(5, 0));
const accessGate: Gate = (g.__sogaAccessGate ??= new Gate(1, 900));

function env() {
  // Saved settings (SQLite) take priority over the environment.
  const cfg = effectiveMcp();
  if (!cfg.url) throw new SogaToolError("config_error", "尚未配置 MCP 服务器地址（设置 → 数据源，或 SOGA_MCP_URL）");
  if (!cfg.credential) throw new SogaToolError("config_error", "尚未配置 MCP 认证密钥（设置 → 数据源，或 SOGA_MCP_TOKEN）");
  return { url: cfg.url, token: `Bearer ${cfg.credential}` };
}

async function connect(): Promise<Client> {
  if (g.__sogaMCP) {
    try {
      return await g.__sogaMCP;
    } catch {
      g.__sogaMCP = undefined;
    }
  }
  const p = (async () => {
    const { url, token } = env();
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: token } },
    });
    const client = new Client({ name: "soga-monitor", version: "1.0.0" });
    await client.connect(transport);
    return client;
  })();
  g.__sogaMCP = p;
  try {
    return await p;
  } catch (err) {
    g.__sogaMCP = undefined;
    const raw = err instanceof Error ? err.message : String(err);
    const friendly = /unauthori[sz]ed|\b401\b/i.test(raw)
      ? "MCP 认证失败（401），请检查 SOGA_MCP_TOKEN 是否有效"
      : /ECONNREFUSED|ENOTFOUND|fetch failed|timeout/i.test(raw)
        ? `无法连接 soga-panel MCP：${raw}`
        : raw;
    throw new SogaToolError("unreachable", friendly);
  }
}

async function resetConnection() {
  const p = g.__sogaMCP;
  g.__sogaMCP = undefined;
  try {
    const client = await p;
    await client?.close();
  } catch {
    /* ignore */
  }
}

function parseToolError(content: unknown): { code: string; message: string } {
  let text = "";
  if (Array.isArray(content)) {
    text = content
      .filter((c): c is { type: string; text?: string } => !!c && typeof c === "object")
      .filter((c) => c.type === "text" && typeof c.text === "string")
      .map((c) => c.text as string)
      .join("\n");
  }
  try {
    const parsed = JSON.parse(text) as { code?: string; message?: string };
    if (parsed && typeof parsed === "object" && parsed.code) {
      return { code: String(parsed.code), message: String(parsed.message ?? parsed.code) };
    }
  } catch {
    /* not json */
  }
  return { code: "tool_error", message: text || "MCP 工具返回错误" };
}

function parsePayload(result: { structuredContent?: unknown; content?: unknown }): unknown {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent;
  }
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter((c): c is { type: string; text?: string } => !!c && typeof c === "object")
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text as string)
    .join("");
  if (!text) throw new SogaToolError("empty_response", "MCP 返回了空结果");
  try {
    return JSON.parse(text);
  } catch {
    throw new SogaToolError("invalid_response", "MCP 返回的内容不是合法 JSON");
  }
}

function isReconnectableTransportError(err: unknown): boolean {
  if (err instanceof SogaToolError) return false;
  const msg = err instanceof Error ? err.message : String(err);
  // Avoid tearing down the shared session or double-loading upstream on timeout or auth failures.
  if (/timed? ?out|abort|unauthori[sz]ed|\b401\b|\b403\b/i.test(msg)) return false;
  return true;
}

async function invoke(name: ReadOnlyTool, args: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
  const run = async () => {
    const client = await connect();
    return client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs });
  };
  const useGate = name === "access_log.query" ? accessGate : gate;
  return useGate.run(async () => {
    const t0 = Date.now();
    try {
      let result;
      try {
        result = await run();
      } catch (err) {
        // A dropped session surfaces as a transport error: reconnect once.
        if (!isReconnectableTransportError(err)) throw err;
        await resetConnection();
        result = await run();
      }
      health.calls++;
      health.lastLatencyMs = Date.now() - t0;
      if (result.isError) {
        const parsed = parseToolError(result.content);
        health.lastErrorAt = Date.now();
        health.lastError = `${name}: ${parsed.code} ${parsed.message}`;
        throw new SogaToolError(parsed.code, parsed.message);
      }
      const payload = parsePayload(result as never);
      health.lastOkAt = Date.now();
      health.lastError = null;
      return payload;
    } catch (err) {
      if (!(err instanceof SogaToolError)) {
        health.lastErrorAt = Date.now();
        health.lastError = `${name}: ${err instanceof Error ? err.message : String(err)}`;
        if (isReconnectableTransportError(err)) {
          await resetConnection();
        }
      }
      throw err;
    }
  });
}

async function invokeWithRetry(
  name: ReadOnlyTool,
  args: Record<string, unknown>,
  timeoutMs: number,
): Promise<unknown> {
  let attempt = 0;
  for (;;) {
    try {
      return await invoke(name, args, timeoutMs);
    } catch (err) {
      const e = err as SogaToolError;
      const retryable = e.code === "busy" && attempt < 3;
      if (!retryable) throw err;
      attempt++;
      await new Promise((r) => setTimeout(r, 700 * attempt + Math.random() * 300));
    }
  }
}

function cacheGet(key: string): CacheEntry | undefined {
  const entry = cache.get(key);
  if (entry !== undefined) {
    cache.delete(key);
    cache.set(key, entry);
  }
  return entry;
}

function cacheSet(key: string, entry: CacheEntry) {
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > 400) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

/**
 * Call a whitelisted read-only tool, with an in-process TTL cache and
 * in-flight de-duplication. Never accepts a tool name from user input.
 */
export async function callTool<S extends z.ZodTypeAny>(
  name: ReadOnlyTool,
  args: Record<string, unknown>,
  schema: S,
  options: CallOptions = {},
): Promise<{ data: z.infer<S>; at: number; stale: boolean }> {
  if (!(READ_ONLY_TOOLS as readonly string[]).includes(name)) {
    throw new SogaToolError("forbidden_tool", `工具 ${name} 不在只读白名单中`);
  }
  const cacheKey = `${name}:${JSON.stringify(args)}`;
  const ttl = options.cacheMs ?? 0;
  if (ttl > 0 && !options.fresh) {
    const entry = cacheGet(cacheKey);
    if (entry && Date.now() - entry.at < ttl) {
      return { data: entry.value as z.infer<S>, at: entry.at, stale: false };
    }
  }
  let p = inflight.get(cacheKey) as Promise<z.infer<S>> | undefined;
  if (!p || options.fresh) {
    const reqEpoch = g.__sogaEpoch ?? 0;
    const next = invokeWithRetry(name, args, options.timeoutMs ?? 25_000)
      .then((raw) => {
        const parsed = schema.parse(raw);
        if (ttl > 0 && (g.__sogaEpoch ?? 0) === reqEpoch && inflight.get(cacheKey) === next) {
          cacheSet(cacheKey, { value: parsed, at: Date.now() });
        }
        return parsed;
      })
      .finally(() => {
        if (inflight.get(cacheKey) === next) inflight.delete(cacheKey);
      });
    p = next;
    inflight.set(cacheKey, next);
  }
  try {
    const data = await p;
    return { data, at: (ttl > 0 ? cache.get(cacheKey)?.at : undefined) ?? Date.now(), stale: false };
  } catch (err) {
    // Serve last known good value when the panel is busy or unreachable.
    if (ttl > 0) {
      const last = cacheGet(cacheKey);
      if (last) {
        return { data: last.value as z.infer<S>, at: last.at, stale: true };
      }
    }
    throw err;
  }
}

export function clearToolCache() {
  g.__sogaEpoch = (g.__sogaEpoch ?? 0) + 1;
  cache.clear();
  inflight.clear();
}

/**
 * Drop the cached client/caches after the endpoint or credential changes so the
 * next call reconnects with the new configuration.
 */
export async function resetMcpConnection() {
  g.__sogaEpoch = (g.__sogaEpoch ?? 0) + 1;
  cache.clear();
  inflight.clear();
  await resetConnection();
}

export function getMcpHealth() {
  const cfg = effectiveMcp();
  return {
    configured: cfg.configured,
    source: cfg.source,
    host: cfg.host,
    connected: Boolean(g.__sogaMCP),
    ...health,
    cacheEntries: cache.size,
  };
}

export function getCacheStats() {
  return { entries: cache.size, inflight: inflight.size };
}
