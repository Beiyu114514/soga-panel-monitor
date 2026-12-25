import "server-only";
import { fetchSystemStatus } from "@/lib/server/panel-map";
import type { FleetStatusDTO } from "@/lib/shared/dto";

/**
 * Lightweight fleet status for the app shell (sidebar, topbar, command menu).
 * Performs only a single cached `system.status` MCP call — avoiding per-node
 * `instance.list`, `node.metrics` fan-outs and `access_log.query` on non-overview pages.
 */
export async function getFleetStatus(opts: { fresh?: boolean } = {}): Promise<FleetStatusDTO> {
  const { data, stale } = await fetchSystemStatus({ fresh: opts.fresh });
  const remote = data.results.filter((r) => r.node.id !== 0);
  const nodes = remote.map((r) => ({
    id: r.node.id,
    name: r.node.name,
    online: r.status != null,
  }));
  const nodesOnline = nodes.filter((n) => n.online).length;
  return {
    generatedAt: Date.now(),
    panelTime: data.current_time,
    panelVersion: data.version,
    nodesOnline,
    nodesTotal: nodes.length,
    nodes,
    stale,
  };
}
