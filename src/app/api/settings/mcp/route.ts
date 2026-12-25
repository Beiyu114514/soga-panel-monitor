import {
  clearMcpSettings,
  getMcpSettingsView,
  probeMcp,
  saveMcpSettings,
} from "@/lib/server/mcp-settings";
import { NextResponse } from "next/server";
import { guardMutation, jsonOk } from "@/lib/server/http";
import { resetMcpConnection } from "@/lib/mcp/client";
import { clearMemo } from "@/lib/server/memo";
import { resetCollectorBackoff } from "@/lib/server/collector";
import { isDemoMode } from "@/lib/server/demo";

export const dynamic = "force-dynamic";

function readBody(body: unknown): { url: string; credential: string | null; action: "save" | "probe" | "clear" } {
  if (!body || typeof body !== "object") return { url: "", credential: null, action: "save" };
  const b = body as Record<string, unknown>;
  const url = typeof b.url === "string" ? b.url : "";
  const credential = typeof b.credential === "string" ? b.credential : null;
  const raw = typeof b.action === "string" ? b.action : "save";
  const action = raw === "probe" ? "probe" : raw === "clear" ? "clear" : "save";
  return { url, credential, action };
}

export async function GET() {
  try {
    return jsonOk(getMcpSettingsView());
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
  const input = readBody(body);
  if (isDemoMode()) {
    return NextResponse.json(
      { error: { code: "demo_read_only", message: "演示环境为只读：MCP 地址与密钥由环境变量固定，不能在这里修改或探测" } },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  try {
    if (input.action === "probe") {
      return jsonOk(await probeMcp(input.url, input.credential));
    }
    if (input.action === "clear") {
      clearMcpSettings();
      await resetMcpConnection();
      clearMemo();
      resetCollectorBackoff();
      return jsonOk({ ok: true, settings: getMcpSettingsView() });
    }
    const saved = saveMcpSettings({ url: input.url, credential: input.credential });
    await resetMcpConnection();
    clearMemo();
    resetCollectorBackoff();
    return jsonOk({ ok: true, saved, settings: getMcpSettingsView() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: { code: "invalid_argument", message } },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
}
