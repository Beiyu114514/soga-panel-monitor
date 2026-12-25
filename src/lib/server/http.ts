import "server-only";
import { NextResponse } from "next/server";
import { errorPayload, isSogaError } from "@/lib/mcp/client";
import { verifyMutationRequest } from "@/lib/server/request-security";

export function jsonOk<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, {
    ...init,
    headers: { "Cache-Control": "no-store", ...(init?.headers ?? {}) },
  });
}

export function guardMutation(req: Request, opts?: { requireJson?: boolean }): NextResponse | null {
  const check = verifyMutationRequest(req, opts);
  if (check.ok) return null;
  return NextResponse.json(
    { error: { code: check.code, message: check.message } },
    { status: check.status, headers: { "Cache-Control": "no-store" } },
  );
}

export function jsonError(err: unknown) {
  const p = errorPayload(err);
  let status = 502;
  if (isSogaError(err)) {
    if (err.code === "not_found") status = 404;
    else if (err.code === "busy") status = 503;
    else if (err.code === "invalid_argument" || err.code === "forbidden_tool") status = 400;
    else if (err.code === "config_error") status = 500;
  }
  return NextResponse.json({ error: p }, { status, headers: { "Cache-Control": "no-store" } });
}

export function isFresh(req: Request): boolean {
  const url = new URL(req.url);
  return url.searchParams.get("fresh") === "1";
}
