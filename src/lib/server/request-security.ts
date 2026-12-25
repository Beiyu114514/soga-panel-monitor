/**
 * Pure request-security helpers shared by API routes and unit tests:
 * - Same-origin / Content-Type CSRF checks for state-changing POST endpoints.
 * - Proxy-aware client IP extraction controlled by TRUST_PROXY_HOPS.
 * - Safe post-login redirect path validation.
 */

const SIMPLE_FORM_TYPES = new Set([
  "text/plain",
  "application/x-www-form-urlencoded",
  "multipart/form-data",
]);

function mediaType(raw: string | null): string {
  if (!raw) return "";
  return raw.split(";")[0].trim().toLowerCase();
}

export function trustProxyHops(env: Record<string, string | undefined> = process.env): number {
  const raw = env.TRUST_PROXY_HOPS?.trim();
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) return Math.min(10, Math.floor(n));
  }
  if (env.TRUST_PROXY?.trim() === "1") return 1;
  return 0;
}

/**
 * Extract the client IP for rate limiting. Forwarding headers are ignored
 * unless TRUST_PROXY_HOPS >= 1 so directly exposed instances cannot be bypassed
 * by spoofing X-Forwarded-For. When behind N trusted proxies, read the N-th
 * entry from the right (the peer appended by the outermost trusted proxy).
 */
export function extractClientIp(
  req: Request,
  hops: number = trustProxyHops(),
): string {
  if (hops <= 0) return "direct";
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      return parts[Math.max(0, parts.length - hops)];
    }
  }
  return req.headers.get("x-real-ip")?.trim() || "direct";
}

export function isHttpsRequest(
  req: Request,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.FORCE_HTTPS === "1") return true;
  const proto = req.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim().toLowerCase() === "https";
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}

export type MutationCheckResult =
  | { ok: true }
  | { ok: false; status: number; code: string; message: string };

/**
 * Guard state-changing POST endpoints against cross-site requests (including
 * browser `no-cors` text/plain fetches and HTML form posts against localhost or
 * passwordless deployments behind VPN/SSO).
 */
export function verifyMutationRequest(
  req: Request,
  opts: { requireJson?: boolean } = {},
): MutationCheckResult {
  const fetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return { ok: false, status: 403, code: "forbidden_origin", message: "拒绝跨站请求" };
  }

  const origin = req.headers.get("origin")?.trim();
  if (origin) {
    if (origin === "null") {
      return { ok: false, status: 403, code: "forbidden_origin", message: "拒绝未知来源的跨站请求" };
    }
    let originHost = "";
    try {
      const u = new URL(origin);
      if (u.protocol !== "http:" && u.protocol !== "https:") {
        return { ok: false, status: 403, code: "forbidden_origin", message: "拒绝非法来源请求" };
      }
      originHost = u.host.toLowerCase();
    } catch {
      return { ok: false, status: 403, code: "forbidden_origin", message: "拒绝非法来源请求" };
    }

    const allowedHosts = new Set<string>();
    const hostHeader = req.headers.get("host")?.trim().toLowerCase();
    if (hostHeader) allowedHosts.add(hostHeader);
    const fwdHost = req.headers.get("x-forwarded-host")?.split(",")[0].trim().toLowerCase();
    if (fwdHost) allowedHosts.add(fwdHost);
    if (allowedHosts.size === 0) {
      try {
        allowedHosts.add(new URL(req.url).host.toLowerCase());
      } catch {
        /* ignore */
      }
    }
    if (!allowedHosts.has(originHost)) {
      return { ok: false, status: 403, code: "forbidden_origin", message: "请求来源与当前站点不匹配" };
    }
  }

  const ct = mediaType(req.headers.get("content-type"));
  if (opts.requireJson) {
    if (ct !== "application/json") {
      return {
        ok: false,
        status: 415,
        code: "unsupported_media_type",
        message: "请求必须使用 Content-Type: application/json",
      };
    }
  } else if (ct && SIMPLE_FORM_TYPES.has(ct)) {
    return {
      ok: false,
      status: 415,
      code: "unsupported_media_type",
      message: "不支持的表单或纯文本请求类型",
    };
  }

  return { ok: true };
}

/** Validate post-login redirect targets: only local relative paths are allowed. */
export function safeRedirectPath(input: string | string[] | undefined): string {
  const raw = Array.isArray(input) ? input[0] : input;
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  if (/[\u0000-\u001f\u007f]/.test(raw)) return "/";
  try {
    const u = new URL(raw, "http://localhost");
    if (u.origin !== "http://localhost") return "/";
    return u.pathname + u.search + u.hash;
  } catch {
    return "/";
  }
}
