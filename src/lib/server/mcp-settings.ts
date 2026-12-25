import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { dbPath, getMeta, setMeta, storeEnabled } from "@/lib/server/db";
import type { McpProbeDTO, McpSettingsViewDTO, McpSource } from "@/lib/shared/dto";
import {
  normalizeMcpCredential,
  resolveMcp,
  resolveProbeCredential,
  sameUrlOrigin,
  stripUrlCredentials,
  validateMcpUrl,
} from "@/lib/shared/mcp-config";

/**
 * MCP endpoint settings stored in the local SQLite database.
 *
 * Values saved here take priority over SOGA_MCP_URL / SOGA_MCP_TOKEN from the
 * environment. The auth credential is encrypted at rest (AES-256-GCM) with a
 * key file next to the database; plaintext is never returned to the browser,
 * logged, or written anywhere else.
 */

const META_URL = "mcp.url";
const META_KEY = "mcp.credential.enc";
const META_AT = "mcp.updated_at";
const KEY_FILE = ".mcp-key";

export type EffectiveMcp = {
  url: string;
  credential: string;
  source: McpSource;
  host: string;
  configured: boolean;
};

type SavedRow = { url: string; credential: string | null; updatedAt: number } | null;
type Cache = { value: SavedRow; at: number };

const g = globalThis as unknown as { __sogaMcpSaved?: Cache; __sogaMcpKeyWarning?: string };
const CACHE_MS = 3_000;

function keyFile(): string {
  return path.join(path.dirname(dbPath()), KEY_FILE);
}

function readLocalKey(): Buffer | null {
  const file = keyFile();
  try {
    const text = fs.readFileSync(/* turbopackIgnore: true */ file, "utf8").trim();
    if (!text) return null;
    const key = Buffer.from(text, "base64url");
    if (key.length !== 32) {
      g.__sogaMcpKeyWarning = `密钥文件 ${KEY_FILE} 长度无效（应为 32 字节）`;
      return null;
    }
    g.__sogaMcpKeyWarning = undefined;
    return key;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code && code !== "ENOENT") {
      g.__sogaMcpKeyWarning = err instanceof Error ? err.message : String(err);
    }
    return null;
  }
}

function ensureLocalKey(): Buffer {
  const existing = readLocalKey();
  if (existing) return existing;
  const file = keyFile();
  const key = crypto.randomBytes(32);
  try {
    fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(file), { recursive: true });
    fs.writeFileSync(/* turbopackIgnore: true */ file, key.toString("base64url"), { mode: 0o600, flag: "wx" });
    g.__sogaMcpKeyWarning = undefined;
    return key;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "EEXIST") {
      const raced = readLocalKey();
      if (raced) return raced;
    }
    const message = err instanceof Error ? err.message : String(err);
    g.__sogaMcpKeyWarning = message;
    throw new Error(`无法持久化 MCP 密钥文件（${KEY_FILE}）：${message}`);
  }
}

function seal(plain: string): string {
  const key = ensureLocalKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), enc.toString("base64url")].join(".");
}

function unseal(sealed: string): string | null {
  const parts = sealed.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const key = readLocalKey();
    if (!key) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1], "base64url"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
    const out = Buffer.concat([decipher.update(Buffer.from(parts[3], "base64url")), decipher.final()]);
    return out.toString("utf8");
  } catch {
    return null;
  }
}

function readSaved(force = false): SavedRow {
  if (!storeEnabled()) return null;
  const cached = g.__sogaMcpSaved;
  if (!force && cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  let value: SavedRow = null;
  try {
    const url = getMeta(META_URL) ?? "";
    if (url) {
      const sealed = getMeta(META_KEY) ?? "";
      const credential = sealed ? unseal(sealed) : null;
      value = { url, credential, updatedAt: Number(getMeta(META_AT) ?? 0) };
    }
  } catch {
    value = null;
  }
  g.__sogaMcpSaved = { value, at: Date.now() };
  return value;
}

function invalidate() {
  g.__sogaMcpSaved = undefined;
}

/** The configuration every MCP call uses: saved settings first, then env. */
export function effectiveMcp(): EffectiveMcp {
  const saved = readSaved();
  return resolveMcp({
    saved: saved ? { url: saved.url, credential: saved.credential } : null,
    envUrl: process.env.SOGA_MCP_URL ?? "",
    envCredential: process.env.SOGA_MCP_TOKEN ?? "",
  });
}

export function getMcpSettingsView(): McpSettingsViewDTO {
  const envUrl = (process.env.SOGA_MCP_URL ?? "").trim();
  const envCredentialSet = normalizeMcpCredential(process.env.SOGA_MCP_TOKEN ?? "").length > 0;
  let saved: McpSettingsViewDTO["saved"] = null;
  let storeError: string | null = null;
  if (storeEnabled()) {
    try {
      const row = readSaved(true);
      if (row?.url) saved = { url: stripUrlCredentials(row.url), credentialSet: Boolean(row.credential), updatedAt: row.updatedAt };
    } catch (err) {
      storeError = err instanceof Error ? err.message : String(err);
    }
  }
  const eff = effectiveMcp();
  return {
    storeEnabled: storeEnabled(),
    storeError: storeError ?? g.__sogaMcpKeyWarning ?? null,
    env: { url: envUrl ? stripUrlCredentials(envUrl) : null, credentialSet: envCredentialSet },
    saved,
    effective: {
      url: stripUrlCredentials(eff.url),
      host: eff.host,
      source: eff.source,
      credentialSet: Boolean(eff.credential),
      configured: eff.configured,
    },
    keyFile: keyFile(),
  };
}

export type SaveInput = { url: string; credential?: string | null };

/**
 * Save an override. An omitted/blank credential keeps the previously saved one
 * (or falls back to the env credential) only when the endpoint origin is unchanged.
 */
export function saveMcpSettings(input: SaveInput): { url: string; credentialSet: boolean } {
  if (!storeEnabled()) throw new Error("本地数据库已关闭（SOGA_DB_DISABLED=1），无法保存 MCP 设置");
  const checked = validateMcpUrl(input.url);
  if (!checked.ok) throw new Error(checked.message);
  const previous = readSaved(true);
  const provided = input.credential == null ? "" : normalizeMcpCredential(input.credential);
  if (provided.length > 4096) throw new Error("认证密钥过长（上限 4096 字符）");

  const envUrl = (process.env.SOGA_MCP_URL ?? "").trim();
  const envCred = normalizeMcpCredential(process.env.SOGA_MCP_TOKEN ?? "");
  const canReuseSaved = Boolean(previous?.credential && previous.url && sameUrlOrigin(checked.url, previous.url));
  const canReuseEnv = Boolean(envUrl && envCred && sameUrlOrigin(checked.url, envUrl));

  let credential: string | null;
  if (provided) {
    credential = provided;
  } else if (canReuseSaved) {
    credential = previous!.credential;
  } else if (canReuseEnv) {
    credential = null;
  } else if (previous?.credential || envCred) {
    throw new Error("更换 MCP 服务器地址（协议/主机/端口）时请重新填写认证密钥，不会将已有密钥发送到新源");
  } else {
    credential = null;
  }

  const sealed = credential ? seal(credential) : "";
  setMeta(META_URL, checked.url);
  setMeta(META_AT, String(Date.now()));
  setMeta(META_KEY, sealed);
  invalidate();
  return { url: checked.url, credentialSet: Boolean(credential) };
}

export function clearMcpSettings() {
  if (!storeEnabled()) return;
  setMeta(META_URL, "");
  setMeta(META_KEY, "");
  setMeta(META_AT, String(Date.now()));
  invalidate();
}



/** Try a candidate endpoint without saving it. */
export async function probeMcp(rawUrl: string, rawCredential?: string | null): Promise<McpProbeDTO> {
  const checked = validateMcpUrl(rawUrl);
  if (!checked.ok) return { ok: false, error: checked.message };
  const saved = readSaved(true);
  const { credential, blockedCrossOrigin } = resolveProbeCredential({
    targetUrl: checked.url,
    provided: rawCredential,
    saved: saved ? { url: saved.url, credential: saved.credential } : null,
    envUrl: process.env.SOGA_MCP_URL ?? "",
    envCredential: process.env.SOGA_MCP_TOKEN ?? "",
  });
  if (!credential) {
    return {
      ok: false,
      error: blockedCrossOrigin
        ? "探测不同源的 MCP 服务器时请显式填写认证密钥（出于安全考虑，不会将已有密钥发送到新地址）"
        : "缺少认证密钥：请填写密钥，或先保存过密钥",
    };
  }
  const client = new Client({ name: "soga-monitor-probe", version: "1.0.0" });
  const t0 = Date.now();
  try {
    const transport = new StreamableHTTPClientTransport(new URL(checked.url), {
      requestInit: { headers: { Authorization: `Bearer ${credential}` } },
    });
    await client.connect(transport);
    const result = await client.callTool({ name: "system.status", arguments: {} }, undefined, { timeout: 8_000 });
    const text = Array.isArray(result.content)
      ? result.content
          .filter((c): c is { type: string; text?: string } => !!c && typeof c === "object")
          .filter((c) => c.type === "text" && typeof c.text === "string")
          .map((c) => c.text as string)
          .join("\n")
      : "";
    if (result.isError) {
      let errMsg = text || "MCP 工具返回错误";
      try {
        const parsed = JSON.parse(text) as { code?: string; message?: string };
        if (parsed && typeof parsed === "object" && (parsed.message || parsed.code)) {
          errMsg = String(parsed.message ?? parsed.code);
        }
      } catch {
        /* plain text error */
      }
      return { ok: false, error: errMsg.slice(0, 300), latencyMs: Date.now() - t0 };
    }
    const body = (
      result.structuredContent && typeof result.structuredContent === "object"
        ? result.structuredContent
        : text
          ? JSON.parse(text)
          : {}
    ) as { version?: unknown };
    return {
      ok: true,
      panelVersion: typeof body.version === "string" ? body.version : undefined,
      latencyMs: Date.now() - t0,
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const error = /unauthori[sz]ed|\b401\b/i.test(raw)
      ? "认证失败（401）：密钥无效或无权限"
      : /ECONNREFUSED|ENOTFOUND|fetch failed|timeout|timed out/i.test(raw)
        ? `无法连接：${raw}`
        : raw.slice(0, 300);
    return { ok: false, error, latencyMs: Date.now() - t0 };
  } finally {
    try {
      await client.close();
    } catch {
      /* ignore */
    }
  }
}
