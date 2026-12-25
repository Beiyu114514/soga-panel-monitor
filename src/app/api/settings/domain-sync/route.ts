import { NextResponse } from "next/server";
import {
  getDomainSyncView,
  isDomainSyncError,
  runDomainSyncNow,
  saveDomainSyncSettings,
} from "@/lib/server/domain-sync";
import { guardMutation, jsonOk } from "@/lib/server/http";
import { isDemoMode } from "@/lib/server/demo";

export const dynamic = "force-dynamic";

function readAction(body: unknown): "save" | "run" | null {
  if (!body || typeof body !== "object") return null;
  const action = (body as Record<string, unknown>).action;
  return action === "save" || action === "run" ? action : null;
}

export async function GET() {
  try {
    return jsonOk(getDomainSyncView());
  } catch (err) {
    return NextResponse.json(
      { error: { code: "settings_error", message: err instanceof Error ? err.message : String(err) } },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(req: Request) {
  const blocked = guardMutation(req, { requireJson: true });
  if (blocked) return blocked;
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const action = readAction(body);
  if (!action) {
    return NextResponse.json(
      { error: { code: "invalid_argument", message: "action 必须是 save 或 run" } },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (isDemoMode()) {
    return NextResponse.json(
      { error: { code: "demo_read_only", message: "演示环境为只读：不能修改域名同步设置或手动触发同步" } },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  try {
    if (action === "save") {
      const view = saveDomainSyncSettings(body);
      return jsonOk({ ok: true, view });
    }
    const result = await runDomainSyncNow("manual");
    return jsonOk({ ok: result.ok, result, view: getDomainSyncView() });
  } catch (err) {
    if (isDomainSyncError(err)) {
      return NextResponse.json(
        { error: { code: err.code, message: err.message } },
        { status: err.status, headers: { "Cache-Control": "no-store" } },
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: { code: "sync_error", message } },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
