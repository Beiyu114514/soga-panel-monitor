import "server-only";
import { callTool } from "@/lib/mcp/client";
import { memo } from "@/lib/server/memo";
import { parseSogaNodeIds } from "@/lib/shared/soga-config";
import {
  InstanceSchema,
  NodeSchema,
  SystemStatusSchema,
  listSchema,
  type Instance,
  type NodeStatus,
  type PanelNode,
} from "@/lib/soga/types";

export type PanelSnapshot = {
  panelTime: number;
  panelVersion: string;
  nodes: PanelNode[];
  statuses: Map<number, NodeStatus | null>;
  panelHost: { node: PanelNode; status: NodeStatus | null } | null;
  instancesByNode: Map<number, Instance[]>;
  fetchedAt: number;
};

const STATUS_TTL = 30_000;
const INSTANCE_TTL = 60_000;

export async function fetchSystemStatus(opts: { fresh?: boolean } = {}) {
  return callTool("system.status", {}, SystemStatusSchema, {
    cacheMs: STATUS_TTL,
    fresh: opts.fresh,
  });
}

export async function fetchNodeList() {
  return callTool("node.list", {}, listSchema(NodeSchema), { cacheMs: 60_000 });
}

export async function fetchInstancesForNode(nodeId: number, fresh = false) {
  const { data, at } = await callTool("instance.list", { node_id: nodeId }, listSchema(InstanceSchema), {
    cacheMs: INSTANCE_TTL,
    fresh,
  });
  return { instances: data.list, at };
}

/** Load the fleet in one pass: system status plus each node's instances. */
export async function fetchPanelSnapshot(opts: { fresh?: boolean } = {}): Promise<PanelSnapshot> {
  const status = await fetchSystemStatus({ fresh: opts.fresh });
  const local = status.data.results.find((r) => r.node.id === 0) ?? null;
  const remote = status.data.results.filter((r) => r.node.id !== 0);
  const nodes: PanelNode[] = remote.map((r) => r.node);
  const statuses = new Map<number, NodeStatus | null>(remote.map((r) => [r.node.id, r.status] as const));

  const instancesByNode = new Map<number, Instance[]>();
  let cursor = 0;
  const worker = async () => {
    while (cursor < nodes.length) {
      const node = nodes[cursor++];
      try {
        const { instances } = await fetchInstancesForNode(node.id, Boolean(opts.fresh));
        instancesByNode.set(node.id, instances);
      } catch {
        instancesByNode.set(node.id, []);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, nodes.length) }, worker));

  return {
    panelTime: status.data.current_time,
    panelVersion: status.data.version,
    nodes,
    statuses,
    panelHost: local ? { node: local.node, status: local.status } : null,
    instancesByNode,
    fetchedAt: status.at,
  };
}

export type SogaBinding = {
  nodeId: number;
  nodeName: string;
  instanceId: number;
  instanceName: string;
};

export type SogaNodeIndex = {
  bySogaId: Map<number, SogaBinding>;
  byPanelNode: Map<number, number[]>;
};

export function buildSogaNodeIndex(snapshot: Pick<PanelSnapshot, "nodes" | "instancesByNode">): SogaNodeIndex {
  const bySogaId = new Map<number, SogaBinding>();
  const byPanelNode = new Map<number, number[]>();
  for (const node of snapshot.nodes) {
    const all: number[] = [];
    for (const inst of snapshot.instancesByNode.get(node.id) ?? []) {
      for (const id of parseSogaNodeIds(inst.config)) {
        bySogaId.set(id, {
          nodeId: node.id,
          nodeName: node.name,
          instanceId: inst.id,
          instanceName: inst.name,
        });
        all.push(id);
      }
    }
    byPanelNode.set(node.id, [...new Set(all)].sort((a, b) => a - b));
  }
  return { bySogaId, byPanelNode };
}

export type IndexedPanelSnapshot = {
  snapshot: PanelSnapshot;
  index: SogaNodeIndex;
  nodeNames: Record<string, string>;
  nodeOptions: { nodeId: number; name: string; sogaNodeIds: number[] }[];
};

/**
 * Memoized snapshot + pre-parsed soga node index so multiple endpoints
 * (`/api/overview`, `/api/nodes`, `/api/access`, `/api/awareness`, `/api/nodes/[id]`)
 * share one parsed index per 30s window instead of re-parsing configs per request.
 */
export async function fetchIndexedPanelSnapshot(opts: { fresh?: boolean } = {}): Promise<IndexedPanelSnapshot> {
  const res = await memo(
    "panel-snapshot:indexed",
    STATUS_TTL,
    async () => {
      const snapshot = await fetchPanelSnapshot({ fresh: opts.fresh });
      const index = buildSogaNodeIndex(snapshot);
      const nodeNames: Record<string, string> = {};
      for (const [sogaId, binding] of index.bySogaId) {
        nodeNames[String(sogaId)] = binding.nodeName;
      }
      const nodeOptions = snapshot.nodes.map((n) => ({
        nodeId: n.id,
        name: n.name,
        sogaNodeIds: index.byPanelNode.get(n.id) ?? [],
      }));
      return { snapshot, index, nodeNames, nodeOptions };
    },
    { fresh: opts.fresh },
  );
  return res.data;
}

export async function getSogaNodeNames(opts: { fresh?: boolean } = {}): Promise<Record<string, string>> {
  const { nodeNames } = await fetchIndexedPanelSnapshot(opts);
  return nodeNames;
}
