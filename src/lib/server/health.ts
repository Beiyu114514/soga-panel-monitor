import "server-only";
import { getMcpHealth } from "@/lib/mcp/client";
import { READ_ONLY_TOOLS } from "@/lib/soga/types";
import type { HealthDTO } from "@/lib/shared/dto";
import { TZ, tzLabel } from "@/lib/shared/format";
import { isAuthEnabled } from "@/lib/server/auth";
import { fetchIndexedPanelSnapshot } from "@/lib/server/panel-map";
import { isSogaError } from "@/lib/mcp/client";
import { isDemoMode } from "@/lib/server/demo";

export async function getHealth(): Promise<HealthDTO> {
  const h = getMcpHealth();
  const base: HealthDTO = {
    generatedAt: Date.now(),
    configured: h.configured,
    connected: h.connected,
    host: h.host,
    source: h.source,
    calls: h.calls,
    lastLatencyMs: h.lastLatencyMs,
    lastOkAt: h.lastOkAt,
    lastErrorAt: h.lastErrorAt,
    lastError: h.lastError,
    startedAt: h.startedAt,
    panelVersion: null,
    panelTime: null,
    nodeCount: null,
    instanceCount: null,
    authEnabled: isAuthEnabled(),
    demo: isDemoMode(),
    timezone: TZ,
    tzAbbr: tzLabel(),
    cacheEntries: h.cacheEntries,
    allowedTools: READ_ONLY_TOOLS,
  };
  if (!h.configured) {
    return { ...base, error: "未配置 MCP 服务器地址或认证密钥（设置 → 数据源）" };
  }
  try {
    const { snapshot } = await fetchIndexedPanelSnapshot();
    let instanceCount = 0;
    for (const list of snapshot.instancesByNode.values()) instanceCount += list.length;
    return {
      ...base,
      connected: true,
      panelVersion: snapshot.panelVersion,
      panelTime: snapshot.panelTime,
      nodeCount: snapshot.nodes.length,
      instanceCount,
    };
  } catch (err) {
    return {
      ...base,
      error: isSogaError(err) ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err),
    };
  }
}
