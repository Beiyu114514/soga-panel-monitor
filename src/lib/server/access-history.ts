import "server-only";
import { ACCESS_RANGE_MS, type AccessQueryDTO, type AccessResponseDTO, type AccessRowDTO, type AccessSampleHost, type AccessSampleNode } from "@/lib/shared/dto";
import { clamp, formatShortDateTime } from "@/lib/shared/format";
import { openDb } from "@/lib/server/db";
import { collectorStatus } from "@/lib/server/collector";
import { buildSogaNodeIndex, fetchPanelSnapshot, type SogaNodeIndex } from "@/lib/server/panel-map";
import { memo } from "@/lib/server/memo";

const MAX_SAMPLE_ROWS = 2000;
const SAMPLE_PAGE_SIZES = [25, 50, 100];

type SqlValue = string | number;

function n(v: unknown): number {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
}

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
}

function ph(count: number): string {
  return Array.from({ length: count }, () => "?").join(",");
}

function trendSpan(range: AccessQueryDTO["range"]): number {
  if (range === "15m" || range === "1h") return 5 * 60_000;
  if (range === "6h") return 15 * 60_000;
  return 3_600_000;
}

function serializeQuery(q: AccessQueryDTO): string {
  return [
    q.range,
    q.nodeId ?? "",
    q.host,
    q.hostMode,
    q.network,
    q.port ?? "",
    q.userId ?? "",
    q.ipPrefix,
    q.minDown ?? "",
    q.sort,
    q.desc ? 1 : 0,
    q.page,
    q.pageSize,
  ].join("|");
}

function enrich(row: Record<string, unknown>, idx: SogaNodeIndex): AccessRowDTO {
  const start = n(row.start_time);
  const end = n(row.end_time);
  const up = n(row.up);
  const down = n(row.down);
  const sogaNodeId = n(row.node_id);
  const binding = idx.bySogaId.get(sogaNodeId);
  return {
    site: String(row.site ?? ""),
    start_time: start,
    end_time: end,
    finished: Boolean(row.finished),
    network: String(row.network ?? ""),
    node_id: sogaNodeId,
    user_id: n(row.user_id),
    user_ip: String(row.user_ip ?? ""),
    host: String(row.host ?? ""),
    dest_ip: String(row.dest_ip ?? ""),
    dest_port: n(row.dest_port),
    up,
    down,
    sogaNodeId,
    nodeName: binding?.nodeName ?? null,
    nodeInstance: binding?.instanceName ?? null,
    durationMs: Math.max(0, end - start),
    totalBytes: up + down,
  };
}

async function build(query: AccessQueryDTO): Promise<AccessResponseDTO> {
  const db = openDb();
  const to = Math.floor(Date.now() / 60_000) * 60_000;
  const from = to - ACCESS_RANGE_MS[query.range];
  const expectedCycles = Math.round(ACCESS_RANGE_MS[query.range] / 60_000);
  const warnings: string[] = [];

  let idx: SogaNodeIndex = { bySogaId: new Map(), byPanelNode: new Map() };
  let nodeOptions: { nodeId: number; name: string; sogaNodeIds: number[] }[] = [];
  try {
    const snapshot = await fetchPanelSnapshot();
    idx = buildSogaNodeIndex(snapshot);
    nodeOptions = snapshot.nodes.map((node) => ({
      nodeId: node.id,
      name: node.name,
      sogaNodeIds: idx.byPanelNode.get(node.id) ?? [],
    }));
  } catch {
    warnings.push("节点名称映射暂不可用，列表中的节点以 soga node_id 显示");
  }

  const where: string[] = ["bucket_ts >= ?", "bucket_ts < ?"];
  const params: SqlValue[] = [from, to];
  const pageSize = SAMPLE_PAGE_SIZES.includes(query.pageSize) ? query.pageSize : 50;
  if (query.nodeId != null) {
    const sogaIds = idx.byPanelNode.get(query.nodeId) ?? [];
    if (sogaIds.length === 0) {
      warnings.push("该节点没有绑定 soga node_id，无法从本地历史库筛选");
      return {
        query: { ...query, from, to, page: 1 },
        summary: { total: 0, up: 0, down: 0 },
        summaryApprox: true,
        source: "sqlite",
        rows: [],
        page: 1,
        pageSize,
        maxPages: 1,
        sample: { size: 0, hosts: [], nodes: [] },
        nodeOptions,
        history: {
          coverage: {
            samples: 0,
            cyclesOk: 0,
            expectedCycles,
            firstBucket: null,
            lastBucket: null,
            exactMinutes: 0,
          },
          series: [],
          sampleRows: 0,
          exactMinutes: 0,
        },
        fetchedAt: Date.now(),
        stale: false,
        warnings,
      };
    }
    where.push(`node_id IN (${ph(sogaIds.length)})`);
    params.push(...sogaIds);
  }
  if (query.host) {
    const host = query.host.toLowerCase();
    if (query.hostMode === "exact") {
      where.push("host = ?");
      params.push(host);
    } else if (query.hostMode === "suffix") {
      where.push("(host = ? OR host LIKE ? ESCAPE '\\')");
      params.push(host, `%.${escapeLike(host)}`);
    } else {
      where.push("host LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(host)}%`);
    }
  }
  if (query.network) {
    where.push("network = ?");
    params.push(query.network);
  }
  if (query.port != null) {
    where.push("dest_port = ?");
    params.push(query.port);
  }
  if (query.userId != null) {
    where.push("user_id = ?");
    params.push(query.userId);
  }
  if (query.ipPrefix) {
    where.push("user_ip LIKE ? ESCAPE '\\'");
    params.push(`${escapeLike(query.ipPrefix)}%`);
  }
  if (query.minDown != null) {
    where.push("down >= ?");
    params.push(query.minDown);
  }
  const filtersActive = Boolean(
    query.nodeId != null ||
      query.host ||
      query.network ||
      query.port != null ||
      query.userId != null ||
      query.ipPrefix ||
      query.minDown != null,
  );
  const whereSql = where.join(" AND ");

  const summaryRow = filtersActive
    ? (db
        .prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down FROM samples WHERE ${whereSql}`)
        .get(...params) as Record<string, unknown>)
    : (db
        .prepare(
          "SELECT COUNT(*) AS c, COALESCE(SUM(total),0) AS total, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down FROM totals WHERE bucket_ts >= ? AND bucket_ts < ?",
        )
        .get(from, to) as Record<string, unknown>);

  const sampleRows = filtersActive
    ? n(summaryRow.c)
    : n((db.prepare(`SELECT COUNT(*) AS c FROM samples WHERE ${whereSql}`).get(...params) as { c: number }).c);

  const summary = filtersActive
    ? { total: n(summaryRow.c), up: n(summaryRow.up), down: n(summaryRow.down) }
    : { total: n(summaryRow.total), up: n(summaryRow.up), down: n(summaryRow.down) };

  const exactMinutes = n(
    (db.prepare("SELECT COUNT(*) AS c FROM totals WHERE bucket_ts >= ? AND bucket_ts < ?").get(from, to) as { c: number }).c,
  );

  // Trend: exact totals when there are no filters, sampled totals otherwise.
  const span = trendSpan(query.range);
  const seriesRows = filtersActive
    ? (db
        .prepare(
          `SELECT CAST(bucket_ts / ? AS INTEGER) * ? AS ts, COUNT(*) AS total, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down
           FROM samples WHERE ${whereSql} GROUP BY ts ORDER BY ts ASC`,
        )
        .all(span, span, ...params) as Record<string, unknown>[])
    : (db
        .prepare(
          `SELECT CAST(bucket_ts / ? AS INTEGER) * ? AS ts, COALESCE(SUM(total),0) AS total, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down
           FROM totals WHERE bucket_ts >= ? AND bucket_ts < ? GROUP BY ts ORDER BY ts ASC`,
        )
        .all(span, span, from, to) as Record<string, unknown>[]);
  const series = seriesRows.map((r) => ({ ts: n(r.ts), total: n(r.total), up: n(r.up), down: n(r.down) }));

  // Pagination is over sampled detail rows (full rows for 3 days are not stored).
  const maxPages = Math.max(1, Math.min(Math.ceil(MAX_SAMPLE_ROWS / pageSize), Math.ceil(sampleRows / pageSize)));
  const page = clamp(query.page, 1, maxPages);
  if (page !== query.page) {
    warnings.push(`本地历史明细最多翻看前 ${MAX_SAMPLE_ROWS} 条，已回到第 ${page} 页`);
  }
  const order =
    query.sort === "end_time"
      ? "end_time"
      : query.sort === "duration"
        ? "(end_time - start_time)"
        : query.sort === "up"
          ? "up"
          : query.sort === "down"
            ? "down"
            : query.sort === "traffic"
              ? "(up + down)"
              : "start_time";
  const dir = query.desc ? "DESC" : "ASC";
  const rowsRaw = db
    .prepare(
      `SELECT start_time, end_time, finished, network, site, node_id, user_id, user_ip, host, dest_ip, dest_port, up, down
       FROM samples WHERE ${whereSql}
       ORDER BY ${order} ${dir}, id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[];
  const rows = rowsRaw.map((r) => enrich(r, idx));

  const hostRows = db
    .prepare(
      `SELECT host, COUNT(*) AS connections, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down
       FROM samples WHERE ${whereSql} AND host <> ''
       GROUP BY host ORDER BY down DESC LIMIT 8`,
    )
    .all(...params) as Record<string, unknown>[];
  const hosts: AccessSampleHost[] = hostRows.map((r) => ({
    host: String(r.host),
    connections: n(r.connections),
    up: n(r.up),
    down: n(r.down),
  }));

  const nodeRows = db
    .prepare(
      `SELECT node_id, COUNT(*) AS connections, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down
       FROM samples WHERE ${whereSql}
       GROUP BY node_id ORDER BY down DESC LIMIT 8`,
    )
    .all(...params) as Record<string, unknown>[];
  const nodes: AccessSampleNode[] = nodeRows.map((r) => {
    const sogaNodeId = n(r.node_id);
    return {
      sogaNodeId,
      nodeName: idx.bySogaId.get(sogaNodeId)?.nodeName ?? null,
      connections: n(r.connections),
      up: n(r.up),
      down: n(r.down),
    };
  });

  const cyclesOk = n(
    (db.prepare("SELECT COUNT(*) AS c FROM cycles WHERE ok = 1 AND bucket_ts >= ? AND bucket_ts < ?").get(from, to) as {
      c: number;
    }).c,
  );
  const spanRow = db
    .prepare("SELECT MIN(bucket_ts) AS a, MAX(bucket_ts) AS b FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?")
    .get(from, to) as { a: number | null; b: number | null };

  const collector = collectorStatus();
  if (collector.lastError && Date.now() - collector.lastErrorAt < 15 * 60_000) {
    warnings.push(`本地采集最近失败：${collector.lastError}`);
  }
  if (sampleRows > 0 && spanRow.a != null && spanRow.a > from) {
    warnings.push(`本地历史自 ${formatShortDateTime(spanRow.a)} 起累积，窗口前段无数据`);
  }
  const coverage = expectedCycles > 0 ? Math.min(1, cyclesOk / expectedCycles) : 0;
  if (sampleRows > 0 && coverage < 0.7 && (spanRow.a == null || spanRow.a <= from)) {
    warnings.push(`本地历史覆盖 ${(coverage * 100).toFixed(1)}%（${cyclesOk} / ${expectedCycles} 分钟），部分时段无数据`);
  }
  if (sampleRows > MAX_SAMPLE_ROWS) {
    warnings.push(`样本明细共 ${sampleRows.toLocaleString("en-US")} 条，仅能翻看前 ${MAX_SAMPLE_ROWS} 条；汇总与排行覆盖完整采样集合`);
  }
  if (filtersActive && sampleRows > 0) {
    warnings.push("含筛选条件时，汇总、排行与明细均为本地采样口径；清除筛选可查看 MCP 精确总量");
  }

  return {
    query: { ...query, from, to, page },
    summary,
    summaryApprox: filtersActive,
    source: "sqlite",
    rows,
    page,
    pageSize,
    maxPages,
    sample: { size: sampleRows, hosts, nodes },
    nodeOptions,
    history: {
      coverage: {
        samples: sampleRows,
        cyclesOk,
        expectedCycles,
        firstBucket: spanRow.a,
        lastBucket: spanRow.b,
        exactMinutes,
      },
      series,
      sampleRows,
      exactMinutes,
    },
    fetchedAt: Date.now(),
    stale: false,
    warnings,
  };
}

export async function getAccessHistory(query: AccessQueryDTO): Promise<AccessResponseDTO> {
  const res = await memo(`access-history:${serializeQuery(query)}`, 20_000, () => build(query));
  return { ...res.data, fetchedAt: res.at, stale: res.stale };
}
