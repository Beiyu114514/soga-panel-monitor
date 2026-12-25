import "server-only";
import type { NodesListDTO } from "@/lib/shared/dto";
import { fetchIndexedPanelSnapshot } from "@/lib/server/panel-map";
import { mapNode } from "@/lib/server/dto-map";

/**
 * Lightweight node inventory + live status for `/nodes`.
 * Skips the 24h `node.metrics` fan-out and `access_log.query` that `/api/overview` performs.
 */
export async function getNodesList(opts: { fresh?: boolean } = {}): Promise<NodesListDTO> {
  const { snapshot, index } = await fetchIndexedPanelSnapshot({ fresh: opts.fresh });
  const now = Date.now();
  const nodes = snapshot.nodes.map((n) => mapNode(snapshot, index, n, now));
  return {
    generatedAt: now,
    panelTime: snapshot.panelTime,
    panelVersion: snapshot.panelVersion,
    nodes,
    warnings: [],
  };
}
