import "server-only";
import type { OverviewDTO } from "@/lib/shared/dto";
import { buildSogaNodeIndex, fetchPanelSnapshot } from "@/lib/server/panel-map";
import { mapNode, mapPanelHost } from "@/lib/server/dto-map";
import { getFleetTrend } from "@/lib/server/trend";
import { getFleetAccessHour, toAccessHourDTO } from "@/lib/server/access";

export async function getOverview(opts: { fresh?: boolean } = {}): Promise<OverviewDTO> {
  const warnings: string[] = [];
  const snapshot = await fetchPanelSnapshot({ fresh: opts.fresh });
  const idx = buildSogaNodeIndex(snapshot);
  const now = Date.now();
  const nodes = snapshot.nodes.map((n) => mapNode(snapshot, idx, n, now));

  const [trend, access] = await Promise.allSettled([
    getFleetTrend(
      nodes.map((n) => ({ id: n.id, name: n.name })),
      "24h",
      opts.fresh,
    ),
    getFleetAccessHour(opts.fresh),
  ]);

  let trendData;
  if (trend.status === "fulfilled") {
    trendData = trend.value.data;
    if (trend.value.stale) {
      trendData = { ...trendData, stale: true };
      warnings.push("趋势数据为上一次成功采集的缓存");
    }
    warnings.push(...trendData.warnings);
  } else {
    trendData = {
      range: "24h" as const,
      levelSec: 300,
      from: now - 86_400_000,
      to: now,
      points: [],
      rank: [],
      nodesReporting: 0,
      fetchedAt: 0,
      stale: false,
      warnings: [],
    };
    warnings.push("24h 趋势暂时取不到，其余数据不受影响");
  }

  let accessHour = null;
  if (access?.status === "fulfilled") {
    accessHour = toAccessHourDTO(access.value);
  } else {
    warnings.push("访问汇总暂时取不到（MCP 正忙或不可达）");
  }

  return {
    generatedAt: Date.now(),
    panelTime: snapshot.panelTime,
    panelVersion: snapshot.panelVersion,
    panelHost: mapPanelHost(snapshot),
    nodes,
    trend: trendData,
    accessHour,
    warnings: [...new Set(warnings)],
  };
}
