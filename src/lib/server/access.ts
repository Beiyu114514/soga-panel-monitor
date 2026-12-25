import "server-only";
import { callTool, isSogaError } from "@/lib/mcp/client";
import { AccessQuerySchema, type AccessRow } from "@/lib/soga/types";
import {
  type AccessHourDTO,
  type AccessQueryDTO,
  type AccessResponseDTO,
  type AccessRowDTO,
  type AccessSampleHost,
  type AccessSampleNode,
} from "@/lib/shared/dto";
import {
  accessBaseArgs,
  accessWindow,
  clampPage,
  MAX_PAGE_PRODUCT,
  maxPagesFor,
  SAMPLE_PAGE_SIZE,
} from "@/lib/shared/access-params";
import { fetchIndexedPanelSnapshot, type SogaNodeIndex } from "@/lib/server/panel-map";
import { memo } from "@/lib/server/memo";
import { getAccessHistory } from "@/lib/server/access-history";

function enrich(row: AccessRow, idx: SogaNodeIndex): AccessRowDTO {
  const binding = idx.bySogaId.get(row.node_id);
  const durationMs = Math.max(0, row.end_time - row.start_time);
  return {
    ...row,
    sogaNodeId: row.node_id,
    nodeName: binding?.nodeName ?? null,
    nodeInstance: binding?.instanceName ?? null,
    durationMs,
    totalBytes: row.up + row.down,
  };
}

function aggregateSample(rows: AccessRow[], idx: SogaNodeIndex) {
  const hosts = new Map<string, AccessSampleHost>();
  const nodes = new Map<number, AccessSampleNode>();
  for (const r of rows) {
    const hostKey = r.host || "(未知主机)";
    const h = hosts.get(hostKey) ?? { host: hostKey, connections: 0, up: 0, down: 0 };
    h.connections++;
    h.up += r.up;
    h.down += r.down;
    hosts.set(hostKey, h);

    const n = nodes.get(r.node_id) ?? {
      sogaNodeId: r.node_id,
      nodeName: idx.bySogaId.get(r.node_id)?.nodeName ?? null,
      connections: 0,
      up: 0,
      down: 0,
    };
    n.connections++;
    n.up += r.up;
    n.down += r.down;
    nodes.set(r.node_id, n);
  }
  return {
    size: rows.length,
    hosts: [...hosts.values()].sort((a, b) => b.down - a.down).slice(0, 8),
    nodes: [...nodes.values()].sort((a, b) => b.down - a.down).slice(0, 8),
  };
}

async function getAccessLive(query: AccessQueryDTO): Promise<AccessResponseDTO> {
  const warnings: string[] = [];
  const { index: idx, nodeOptions } = await fetchIndexedPanelSnapshot();

  const { from, to } = accessWindow(query.range);
  const maxPages = maxPagesFor(query.pageSize);
  const requestedPage = query.page;
  const page = clampPage(requestedPage, query.pageSize);
  if (requestedPage > maxPages) {
    warnings.push(`MCP 单次最多翻到第 ${maxPages} 页（每页 ${query.pageSize} 条，上限 ${MAX_PAGE_PRODUCT} 条），已回到最后一页；请缩小时间范围或增加筛选条件`);
  }

  let sogaIds: number[] | null = null;
  if (query.nodeId != null) {
    sogaIds = idx.byPanelNode.get(query.nodeId) ?? [];
    if (sogaIds.length === 0) {
      warnings.push("该节点没有绑定 soga node_id，无法用节点筛选访问日志");
      return {
        query: { ...query, from, to, page },
        summary: { total: 0, up: 0, down: 0 },
        summaryApprox: false,
        source: "mcp",
        rows: [],
        page: 1,
        pageSize: query.pageSize,
        maxPages: 1,
        sample: { size: 0, hosts: [], nodes: [] },
        nodeOptions,
        fetchedAt: Date.now(),
        stale: false,
        warnings,
      };
    }
  }

  const base = accessBaseArgs(query, from, to, sogaIds);
  const mainArgs = { ...base, page, page_size: query.pageSize, sort: query.sort, desc: query.desc };
  const sampleArgs = { ...base, page: 1, page_size: SAMPLE_PAGE_SIZE, sort: "down", desc: true };

  // When requesting page 1 sorted by down DESC, the 200-row sample is a strict
  // superset of the detail page and carries the exact totals — skip the second
  // serialized accessGate call (saves >= 900ms + 1 ClickHouse query).
  const canReuseSample = page === 1 && query.sort === "down" && query.desc && query.pageSize <= SAMPLE_PAGE_SIZE;

  let rows: AccessRowDTO[];
  let sampleData: { size: number; hosts: AccessSampleHost[]; nodes: AccessSampleNode[] };
  let total: number;
  let up: number;
  let down: number;
  let fetchedAt: number;
  let stale: boolean;

  if (canReuseSample) {
    const combined = await callTool("access_log.query", sampleArgs, AccessQuerySchema, {
      cacheMs: 40_000,
      timeoutMs: 20_000,
    });
    rows = combined.data.list.slice(0, query.pageSize).map((r) => enrich(r, idx));
    sampleData = aggregateSample(combined.data.list, idx);
    total = combined.data.total;
    up = combined.data.up;
    down = combined.data.down;
    fetchedAt = combined.at;
    stale = combined.stale;
  } else {
    const [main, sample] = await Promise.allSettled([
      callTool("access_log.query", mainArgs, AccessQuerySchema, { cacheMs: 40_000, timeoutMs: 20_000 }),
      callTool("access_log.query", sampleArgs, AccessQuerySchema, { cacheMs: 60_000, timeoutMs: 20_000 }),
    ]);

    if (main.status === "rejected") throw main.reason;

    rows = main.value.data.list.map((r) => enrich(r, idx));
    sampleData = { size: 0, hosts: [], nodes: [] };
    if (sample.status === "fulfilled") {
      sampleData = aggregateSample(sample.value.data.list, idx);
    } else {
      warnings.push("Top 主机/节点样本暂未取到，不影响连接明细与总量");
    }
    total = main.value.data.total;
    up = main.value.data.up;
    down = main.value.data.down;
    fetchedAt = Math.min(main.value.at, sample.status === "fulfilled" ? sample.value.at : main.value.at);
    stale = main.value.stale || (sample.status === "fulfilled" && sample.value.stale);
  }

  if (total > MAX_PAGE_PRODUCT) {
    warnings.push(`匹配 ${total.toLocaleString("en-US")} 条连接，仅能翻看前 ${MAX_PAGE_PRODUCT} 条；汇总数字为完整匹配集合`);
  }

  return {
    query: { ...query, from, to, page },
    summary: { total, up, down },
    summaryApprox: false,
    source: "mcp",
    rows,
    page,
    pageSize: query.pageSize,
    maxPages,
    sample: sampleData,
    nodeOptions,
    fetchedAt,
    stale,
    warnings,
  };
}

/**
 * Access log query: live from MCP for windows up to 24 h, SQLite history for
 * 3 days. If the panel's ClickHouse backend is unavailable, fall back to the
 * local history samples with a visible warning.
 */
export async function getAccess(query: AccessQueryDTO): Promise<AccessResponseDTO> {
  if (query.range === "3d") {
    return getAccessHistory(query);
  }
  try {
    return await getAccessLive(query);
  } catch (err) {
    const code = isSogaError(err) ? err.code : "unknown";
    const canFallback = code === "busy" || code === "internal" || code === "unreachable" || code === "upstream_error" || code === "unknown";
    if (!canFallback) throw err;
    try {
      const hist = await getAccessHistory(query);
      const hasData = (hist.history?.sampleRows ?? 0) > 0 || (hist.history?.exactMinutes ?? 0) > 0;
      if (hasData) {
        return {
          ...hist,
          warnings: [`实时访问查询失败（${accessErrorMessage(err)}），已回退到本地 SQLite 历史样本`, ...hist.warnings],
        };
      }
    } catch {
      /* fall through to original error */
    }
    throw err;
  }
}

const SUMMARY_TTL = 90_000;

async function runSummary(args: Record<string, unknown>) {
  const res = await callTool("access_log.query", args, AccessQuerySchema, { cacheMs: 0, timeoutMs: 20_000 });
  return { total: res.data.total, up: res.data.up, down: res.data.down };
}

export async function getFleetAccessHour(fresh = false): Promise<MemoAccessHour> {
  return memo(
    "access-hour:fleet",
    SUMMARY_TTL,
    async () => {
      const { from, to } = accessWindow("1h");
      const data = await runSummary({ start_from: from, start_to: to, page: 1, page_size: 1, sort: "down", desc: true });
      return { ...data, from, to };
    },
    { fresh },
  );
}

export async function getNodeAccessHour(nodeKey: number, sogaIds: number[], fresh = false): Promise<MemoAccessHour | null> {
  if (sogaIds.length === 0) return null;
  const ids = [...sogaIds].sort((a, b) => a - b);
  return memo(
    `access-hour:node:${nodeKey}:${ids.join(",")}`,
    SUMMARY_TTL,
    async () => {
      const { from, to } = accessWindow("1h");
      const data = await runSummary({
        start_from: from,
        start_to: to,
        page: 1,
        page_size: 1,
        sort: "down",
        desc: true,
        node_ids: ids,
      });
      return { ...data, from, to };
    },
    { fresh },
  );
}

export type MemoAccessHour = {
  data: { total: number; up: number; down: number; from: number; to: number };
  at: number;
  stale: boolean;
};

export function toAccessHourDTO(m: MemoAccessHour): AccessHourDTO {
  return {
    total: m.data.total,
    up: m.data.up,
    down: m.data.down,
    from: m.data.from,
    to: m.data.to,
    at: m.at,
    stale: m.stale,
  };
}

export function accessErrorMessage(err: unknown): string {
  if (isSogaError(err)) {
    if (err.code === "busy") return "访问记录查询过多，面板正忙，请稍后重试";
    if (err.code === "invalid_argument") return `查询参数不被接受：${err.message}`;
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}
