import { NextResponse } from "next/server";
import { checkPassword, createSessionToken, isAuthEnabled, SESSION_COOKIE, SESSION_MAX_AGE_SEC } from "@/lib/session";
import { extractClientIp, isHttpsRequest } from "@/lib/server/request-security";
import { guardMutation } from "@/lib/server/http";

export const dynamic = "force-dynamic";

type Bucket = { count: number; resetAt: number };
interface G {
  __loginBuckets?: Map<string, Bucket>;
}
const g = globalThis as unknown as G;
const buckets: Map<string, Bucket> = (g.__loginBuckets ??= new Map());

const MAX_BUCKETS = 2000;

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

function readPassword(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const value = (body as Record<string, unknown>).p;
  return typeof value === "string" ? value : "";
}

export async function POST(req: Request) {
  const blocked = guardMutation(req, { requireJson: true });
  if (blocked) return blocked;
  if (!isAuthEnabled()) return NextResponse.json({ ok: true });
  const ip = extractClientIp(req);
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
    secure: isHttpsRequest(req),
    path: "/",
    maxAge: SESSION_MAX_AGE_SEC,
  });
  return res;
}
