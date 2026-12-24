import "server-only";
import { callTool, SogaToolError, isSogaError } from "@/lib/mcp/client";
import { ConfSchema, MetricsSchema, listSchema } from "@/lib/soga/types";
import { RANGE_MS, type MetricPointDTO, type NodeDetailDTO, type RangeKey } from "@/lib/shared/dto";
import { buildSogaNodeIndex, fetchPanelSnapshot } from "@/lib/server/panel-map";
import { mapNode } from "@/lib/server/dto-map";
import { getNodeAccessHour, toAccessHourDTO } from "@/lib/server/access";
import { memo } from "@/lib/server/memo";

export const RANGE_KEYS: RangeKey[] = ["1h", "6h", "24h", "7d"];

export function parseRange(raw: string | null | undefined): RangeKey {
  return (RANGE_KEYS as string[]).includes(raw ?? "") ? (raw as RangeKey) : "6h";
}

async function getNodeMetricsSeries(nodeId: number, range: RangeKey, fresh: boolean) {
  const to = Date.now();
  const from = to - RANGE_MS[range];
  return memo(
    `node-metrics:${nodeId}:${range}`,
    55_000,
    async () => {
      const { data } = await callTool("node.metrics", { node_id: nodeId, from, to }, MetricsSchema, {
        cacheMs: 0,
        timeoutMs: 20_000,
      });
      const points: MetricPointDTO[] = data.list.map((p) => ({
        ts: p.ts,
        cpu: p.cpu,
        memUsed: p.mem_used,
        memTotal: p.mem_total,
        swapUsed: p.swap_used,
        swapTotal: p.swap_total,
        diskUsed: p.disk_used,
        diskTotal: p.disk_total,
        load1: p.load1,
        tcp: p.tcp_count,
        udp: p.udp_count,
        upBps: p.up,
        downBps: p.down,
        sent: p.sent,
        recv: p.recv,
      }));
      return { levelSec: data.level, points, from, to };
    },
    { fresh },
  );
}

export async function getNodeDetail(id: number, range: RangeKey, fresh = false): Promise<NodeDetailDTO> {
  const warnings: string[] = [];
  const snapshot = await fetchPanelSnapshot({ fresh });
  const idx = buildSogaNodeIndex(snapshot);
  const panelNode = snapshot.nodes.find((n) => n.id === id);
  if (!panelNode) throw new SogaToolError("not_found", `节点 #${id} 不存在`);
  const now = Date.now();
  const node = mapNode(snapshot, idx, panelNode, now);

  const [metricsRes, accessRes, confsRes] = await Promise.allSettled([
    getNodeMetricsSeries(id, range, fresh),
    getNodeAccessHour(id, node.sogaNodeIds, fresh),
    callTool("conf.list", {}, listSchema(ConfSchema), { cacheMs: 300_000 }),
  ]);

  let metrics: NodeDetailDTO["metrics"] = { range, levelSec: 60, points: [] };
  if (metricsRes.status === "fulfilled") {
    metrics = {
      range,
      levelSec: metricsRes.value.data.levelSec,
      points: metricsRes.value.data.points,
    };
    if (metricsRes.value.stale) warnings.push("历史指标为上一次成功查询的缓存");
    if (metricsRes.value.data.points.length === 0) warnings.push("该节点在所选时间窗口内没有历史指标");
  } else {
    warnings.push(
      isSogaError(metricsRes.reason) ? `历史指标暂时取不到：${metricsRes.reason.message}` : "历史指标暂时取不到",
    );
  }

  let accessHour = null;
  if (accessRes.status === "fulfilled" && accessRes.value) {
    accessHour = toAccessHourDTO(accessRes.value);
  } else if (accessRes.status === "rejected") {
    warnings.push("该节点近 1 小时访问汇总暂时取不到");
  }

  const confs =
    confsRes.status === "fulfilled"
      ? confsRes.value.data.list.map((c) => ({ id: c.id, name: c.name }))
      : [];

  return {
    generatedAt: Date.now(),
    panelTime: snapshot.panelTime,
    panelVersion: snapshot.panelVersion,
    node,
    metrics,
    accessHour,
    confs,
    warnings: [...new Set(warnings)],
  };
}
