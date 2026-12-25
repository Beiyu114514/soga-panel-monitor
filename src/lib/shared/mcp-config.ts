export function normalizeMcpCredential(raw: string): string {
  return raw.trim().replace(/^Bearer\s+/i, "");
}

export function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (u.protocol === "http:" || u.protocol === "https:") && Boolean(u.hostname);
  } catch {
    return false;
  }
}

export function validateMcpUrl(raw: string): { ok: true; url: string } | { ok: false; message: string } {
  const url = raw.trim();
  if (!url) return { ok: false, message: "请填写 MCP 服务器地址" };
  if (url.length > 500) return { ok: false, message: "地址过长（上限 500 字符）" };
  if (url.includes("#")) return { ok: false, message: "地址不能包含 # 片段" };
  if (!isHttpUrl(url)) return { ok: false, message: "地址必须是 http:// 或 https:// 开头的完整 URL" };
  try {
    const u = new URL(url);
    if (u.username || u.password) return { ok: false, message: "地址不能内嵌用户名或密码，请使用认证密钥字段" };
  } catch {
    return { ok: false, message: "地址格式不正确" };
  }
  return { ok: true, url };
}

/** Host for display/health; never includes userinfo. */
export function urlHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/** Remove any userinfo before returning a URL to the browser. */
export function stripUrlCredentials(url: string): string {
  try {
    const u = new URL(url);
    u.username = "";
    u.password = "";
    return u.toString();
  } catch {
    return url;
  }
}

/** True only when both strings are valid http(s) URLs with the exact same origin (scheme + host + port). */
export function sameUrlOrigin(a: string, b: string): boolean {
  try {
    const ua = new URL(a.trim());
    const ub = new URL(b.trim());
    if (
      (ua.protocol !== "http:" && ua.protocol !== "https:") ||
      (ub.protocol !== "http:" && ub.protocol !== "https:")
    ) {
      return false;
    }
    return ua.origin === ub.origin;
  } catch {
    return false;
  }
}

export type McpOrigin = "settings" | "env" | "none";

export type ResolvedMcp = {
  url: string;
  credential: string;
  source: McpOrigin;
  host: string;
  configured: boolean;
};

/**
 * Settings saved in the UI win over the environment. An empty saved URL means
 * "no override". If the override has no credential saved, only fall back to the
 * environment credential when the saved URL shares the exact same origin as
 * SOGA_MCP_URL so a different host never receives the env secret.
 */
export function resolveMcp(input: {
  saved: { url: string; credential: string | null } | null;
  envUrl: string;
  envCredential: string;
}): ResolvedMcp {
  const envUrl = input.envUrl.trim();
  const envCredential = normalizeMcpCredential(input.envCredential);
  const savedUrl = (input.saved?.url ?? "").trim();
  if (savedUrl) {
    const fallbackEnv = envUrl && sameUrlOrigin(savedUrl, envUrl) ? envCredential : "";
    const credential = input.saved?.credential || fallbackEnv;
    return {
      url: savedUrl,
      credential,
      source: "settings",
      host: urlHost(savedUrl),
      configured: Boolean(savedUrl && credential),
    };
  }
  if (envUrl) {
    return {
      url: envUrl,
      credential: envCredential,
      source: "env",
      host: urlHost(envUrl),
      configured: Boolean(envUrl && envCredential),
    };
  }
  return { url: "", credential: "", source: "none", host: "", configured: false };
}

/**
 * Select the credential for probing a candidate MCP URL. An explicit credential
 * always wins; otherwise an existing saved or env credential is reused only if
 * the candidate URL has the exact same origin, preventing cross-origin secret
 * exfiltration via the probe endpoint.
 */
export function resolveProbeCredential(input: {
  targetUrl: string;
  provided?: string | null;
  saved: { url: string; credential: string | null } | null;
  envUrl: string;
  envCredential: string;
}): { credential: string; blockedCrossOrigin: boolean } {
  const provided = input.provided == null ? "" : normalizeMcpCredential(input.provided);
  if (provided) return { credential: provided, blockedCrossOrigin: false };
  const savedUrl = (input.saved?.url ?? "").trim();
  const savedCred = input.saved?.credential ?? "";
  if (savedUrl && savedCred && sameUrlOrigin(input.targetUrl, savedUrl)) {
    return { credential: savedCred, blockedCrossOrigin: false };
  }
  const envUrl = input.envUrl.trim();
  const envCred = normalizeMcpCredential(input.envCredential);
  if (envUrl && envCred && sameUrlOrigin(input.targetUrl, envUrl)) {
    return { credential: envCred, blockedCrossOrigin: false };
  }
  return { credential: "", blockedCrossOrigin: Boolean(savedCred || envCred) };
}
