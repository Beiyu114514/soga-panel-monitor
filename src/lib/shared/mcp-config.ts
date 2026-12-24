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
 * "no override". If the override has no credential saved, fall back to the
 * environment credential so an endpoint-only change still works.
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
    const credential = input.saved?.credential || envCredential;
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
