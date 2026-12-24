import { NextResponse } from "next/server";
import { checkPassword, createSessionToken, isAuthEnabled, SESSION_COOKIE, SESSION_MAX_AGE_SEC } from "@/lib/session";

export const dynamic = "force-dynamic";

type Bucket = { count: number; resetAt: number };
interface G {
  __loginBuckets?: Map<string, Bucket>;
}
const g = globalThis as unknown as G;
const buckets: Map<string, Bucket> = (g.__loginBuckets ??= new Map());

const MAX_BUCKETS = 2000;

function clientIp(req: Request): string {
  // Proxies append the peer address to the right; the left-most entry is
  // client-controlled. Use the right-most hop so a spoofed header cannot mint
  // a fresh rate-limit bucket per request.
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd.split(",").map((v) => v.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return req.headers.get("x-real-ip")?.trim() || "local";
}

function pruneBuckets(now: number) {
  for (const [ip, b] of buckets) if (now > b.resetAt) buckets.delete(ip);
  if (buckets.size > MAX_BUCKETS) {
    // Drop the oldest half rather than growing without bound.
    const sorted = [...buckets.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt);
    for (const [ip] of sorted.slice(0, Math.ceil(sorted.length / 2))) buckets.delete(ip);
  }
}

function rateLimited(ip: string): boolean {
  const b = buckets.get(ip);
  if (!b) return false;
  if (Date.now() > b.resetAt) {
    buckets.delete(ip);
    return false;
  }
  return b.count >= 10;
}

function recordFailure(ip: string) {
  const now = Date.now();
  if (buckets.size > MAX_BUCKETS) pruneBuckets(now);
  const b = buckets.get(ip);
  if (!b || now > b.resetAt) buckets.set(ip, { count: 1, resetAt: now + 10 * 60_000 });
  else b.count++;
}

function isHttps(req: Request): boolean {
  const proto = req.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  if (process.env.FORCE_HTTPS === "1") return true;
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}

function readPassword(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const value = (body as Record<string, unknown>).p;
  return typeof value === "string" ? value : "";
}

export async function POST(req: Request) {
  if (!isAuthEnabled()) return NextResponse.json({ ok: true });
  const ip = clientIp(req);
  if (rateLimited(ip)) {
    return NextResponse.json({ error: "尝试次数过多，请 10 分钟后再试" }, { status: 429 });
  }
  let submitted = "";
  try {
    submitted = readPassword(await req.json());
  } catch {
    submitted = "";
  }
  if (!checkPassword(submitted)) {
    recordFailure(ip);
    return NextResponse.json({ error: "密码不正确" }, { status: 401 });
  }
  buckets.delete(ip);
  const res = NextResponse.json({ ok: true });
  res.cookies.set({
    name: SESSION_COOKIE,
    value: createSessionToken(),
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps(req),
    path: "/",
    maxAge: SESSION_MAX_AGE_SEC,
  });
  return res;
}
