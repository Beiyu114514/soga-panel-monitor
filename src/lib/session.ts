import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "soga_session";
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

function password(): string {
  return process.env.DASHBOARD_PASSWORD ?? "";
}

export function isAuthEnabled(): boolean {
  return password().length > 0;
}

function secret(): string {
  return process.env.AUTH_SECRET || `soga-monitor:${password()}`;
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function createSessionToken(now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ exp: now + SESSION_TTL_MS, iat: now })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token: string | undefined | null, now = Date.now()): boolean {
  if (!token) return false;
  const idx = token.lastIndexOf(".");
  if (idx <= 0) return false;
  const payload = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = sign(payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: number };
    return typeof data.exp === "number" && data.exp > now;
  } catch {
    return false;
  }
}

export function checkPassword(input: string): boolean {
  const pw = password();
  if (!pw) return true;
  // Compare fixed-length HMAC-SHA256 digests so timing never leaks password length.
  const k = secret();
  const a = createHmac("sha256", k).update(input).digest();
  const b = createHmac("sha256", k).update(pw).digest();
  return timingSafeEqual(a, b);
}

export const SESSION_MAX_AGE_SEC = Math.floor(SESSION_TTL_MS / 1000);
