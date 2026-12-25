import { clearToolCache } from "@/lib/mcp/client";
import { clearMemo } from "@/lib/server/memo";
import { guardMutation, jsonOk } from "@/lib/server/http";
import { fetchIndexedPanelSnapshot } from "@/lib/server/panel-map";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const blocked = guardMutation(req);
  if (blocked) return blocked;
  clearToolCache();
  clearMemo();
  try {
    await fetchIndexedPanelSnapshot({ fresh: true });
    return jsonOk({ ok: true, at: Date.now() });
  } catch (err) {
    return jsonOk({ ok: false, at: Date.now(), error: err instanceof Error ? err.message : String(err) }, { status: 200 });
  }
}
