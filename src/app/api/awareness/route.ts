import { getAwareness } from "@/lib/server/awareness";
import { buildSogaNodeIndex, fetchPanelSnapshot } from "@/lib/server/panel-map";
import { jsonError, jsonOk } from "@/lib/server/http";
import { parseAwarenessQuery } from "@/lib/shared/awareness-params";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const query = parseAwarenessQuery(new URL(req.url).searchParams);
    const data = getAwareness(query);
    const nodeNames: Record<string, string> = {};
    try {
      const snapshot = await fetchPanelSnapshot();
      const idx = buildSogaNodeIndex(snapshot);
      for (const [sogaId, binding] of idx.bySogaId) {
        nodeNames[String(sogaId)] = binding.nodeName;
      }
    } catch {
      /* MCP may be unreachable; UI falls back to soga#id */
    }
    return jsonOk({ ...data, nodeNames });
  } catch (err) {
    return jsonError(err);
  }
}
