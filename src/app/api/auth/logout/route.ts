import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/session";
import { guardMutation } from "@/lib/server/http";
import { isHttpsRequest } from "@/lib/server/request-security";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const blocked = guardMutation(req);
  if (blocked) return blocked;
  const res = NextResponse.json({ ok: true });
  res.cookies.set({
    name: SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: isHttpsRequest(req),
    path: "/",
    maxAge: 0,
  });
  return res;
}
