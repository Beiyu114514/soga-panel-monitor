import "server-only";
import { callTool, isSogaError } from "@/lib/mcp/client";
import { MetricsSchema, type Metrics } from "@/lib/soga/types";
import { RANGE_MS, type FleetTrendDTO, type NodeRankDTO, type RangeKey, type TrendBucket } from "@/lib/shared/dto";
import { memo } from "@/lib/server/memo";

const ASSUMED_LEVEL: Record<RangeKey, number> = { "1h": 60, "6h": 60, "24h": 300, "7d": 3600 };

type NodeRef = { id: number; name: string };

async function fetchAllNodeMetrics(
  nodes: NodeRef[],
  from: number,
  to: number,
): Promise<{ results: { node: NodeRef; metrics: Metrics | null; error?: string }[]; level: number }> {
  const results: { node: NodeRef; metrics: Metrics | null; error?: string }[] = new Array(nodes.length);
  let cursor = 0;
  let level = 0;
  const worker = async () => {
    while (cursor < nodes.length) {
      const i = cursor++;
      const node = nodes[i];
      try {
        const { data } = await callTool("node.metrics", { node_id: node.id, from, to }, MetricsSchema, {
          cacheMs: 0,
          timeoutMs: 20_000,
        });
        results[i] = { node, metrics: data };
        if (!level && data.level) level = data.level;
      } catch (err) {
        results[i] = {
          node,
          metrics: null,
          error: isSogaError(err) ? `${err.code}: ${err.message}` : "metrics failed",
        };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, nodes.length) }, worker));
  return { results, level };
}

async function buildTrend(nodes: NodeRef[], range: RangeKey): Promise<FleetTrendDTO> {
  const to = Date.now();
  const from = to - RANGE_MS[range];
  const { results, level: detectedLevel } = await fetchAllNodeMetrics(nodes, from, to);
  const levelSec = detectedLevel || ASSUMED_LEVEL[range];

  const buckets = new Map<
    number,
    { up: number; down: number; cpuSum: number; cpuN: number; tcp: number; reporting: number }
  >();
  const rank: NodeRankDTO[] = [];
  const warnings: string[] = [];
  let failed = 0;

  for (const r of results) {
    if (!r.metrics) {
      failed++;
      continue;
    }
    let upBytes = 0;
    let downBytes = 0;
    let rateBytesUp = 0;
    let rateBytesDown = 0;
    let lastUp = 0;
    let lastDown = 0;
    let dataPoints = 0;

    for (const p of r.metrics.list) {
      const upOk = p.up >= 0;
      const downOk = p.down >= 0;
      if (!upOk && !downOk) continue;
      dataPoints++;
      const b = buckets.get(p.ts) ?? { up: 0, down: 0, cpuSum: 0, cpuN: 0, tcp: 0, reporting: 0 };
      b.up += upOk ? p.up : 0;
      b.down += downOk ? p.down : 0;
      if (p.cpu != null && p.cpu >= 0) {
        b.cpuSum += p.cpu;
        b.cpuN++;
      }
      b.tcp += Math.max(0, p.tcp_count);
      b.reporting++;
      buckets.set(p.ts, b);

      if (p.sent >= 0) upBytes += p.sent;
      if (p.recv >= 0) downBytes += p.recv;
      if (upOk) {
        rateBytesUp += p.up * levelSec;
        lastUp = p.up;
      }
      if (downOk) {
        rateBytesDown += p.down * levelSec;
        lastDown = p.down;
      }
    }

    if (dataPoints === 0) continue;
    rank.push({
      nodeId: r.node.id,
      name: r.node.name,
      upBytes: upBytes || rateBytesUp,
      downBytes: downBytes || rateBytesDown,
      upBps: lastUp,
      downBps: lastDown,
    });
  }

  const points: TrendBucket[] = [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ts, b]) => ({
      ts,
      up: Math.round(b.up),
      down: Math.round(b.down),
      cpu: b.cpuN ? b.cpuSum / b.cpuN : null,
      tcp: b.tcp,
      reporting: b.reporting,
    }));

  rank.sort((a, b) => b.downBytes - a.downBytes);

  if (failed > 0) warnings.push(`${failed} 个节点的历史指标暂未取到，趋势按已返回的 ${results.length - failed} 个节点聚合`);

  return {
    range,
    levelSec,
    from,
    to,
    points,
    rank,
    nodesReporting: results.length - failed,
    fetchedAt: Date.now(),
    stale: false,
    warnings,
  };
}

const TREND_TTL = 45_000;

export async function getFleetTrend(nodes: NodeRef[], range: RangeKey, fresh = false) {
  // The node list is part of the key so a changed fleet never reuses another
  // fleet's cached trend.
  const fleetKey = `${nodes.length}:${nodes[0]?.id ?? 0}:${nodes[nodes.length - 1]?.id ?? 0}`;
  return memo(`fleet-trend:${fleetKey}:${range}`, TREND_TTL, () => buildTrend(nodes, range), { fresh });
}
