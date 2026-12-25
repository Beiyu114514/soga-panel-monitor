"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Globe,
  RotateCcw,
  Server,
  Timer,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { EmptyState, ErrorState, PageHeader, PageSkeleton, WarningsAlert } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { RankBars } from "@/components/charts/rank-bars";
import { ChartFrame, SimpleTable } from "@/components/charts/chart-frame";
import { AccessFilterBar, type AccessFilters } from "@/components/access/filter-bar";
import { useAccess, useFleetStatus } from "@/lib/client/hooks";
import {
  formatBytes,
  formatCount,
  formatDateTime,
  formatDuration,
  formatShortDateTime,
} from "@/lib/shared/format";
import type { AccessRangeKey, AccessResponseDTO, AccessRowDTO, AccessSortKey, HostMode } from "@/lib/shared/dto";
import { cn } from "@/lib/utils";

const AccessHistoryChart = dynamic(
  () => import("@/components/access/history-chart").then((m) => m.AccessHistoryChart),
  {
    ssr: false,
    loading: () => <div className="h-[220px] w-full animate-pulse rounded-lg bg-muted/40" />,
  },
);

function historyTableRows(series: NonNullable<AccessResponseDTO["history"]>["series"]) {
  return series.map((p) => [
    formatDateTime(p.ts),
    formatCount(p.total),
    formatBytes(p.down),
    formatBytes(p.up),
  ]);
}

const RANGE_KEYS: AccessRangeKey[] = ["15m", "1h", "6h", "24h", "3d"];
const SORT_KEYS: AccessSortKey[] = ["start_time", "end_time", "duration", "up", "down", "traffic"];
const MODES: HostMode[] = ["contains", "exact", "suffix"];

function parseFilters(sp: URLSearchParams): AccessFilters {
  const range = (RANGE_KEYS as string[]).includes(sp.get("range") ?? "") ? (sp.get("range") as AccessRangeKey) : "1h";
  const mode = (MODES as string[]).includes(sp.get("mode") ?? "") ? (sp.get("mode") as HostMode) : "contains";
  const sort = (SORT_KEYS as string[]).includes(sp.get("sort") ?? "") ? (sp.get("sort") as AccessSortKey) : "start_time";
  const sizeRaw = Number(sp.get("size") ?? 50);
  const pageRaw = Number(sp.get("page") ?? 1);
  return {
    range,
    node: sp.get("node") ?? "",
    host: sp.get("host") ?? "",
    mode,
    network: sp.get("network") ?? "",
    port: sp.get("port") ?? "",
    user: sp.get("user") ?? "",
    ip: sp.get("ip") ?? "",
    minDown: sp.get("minDown") ?? "",
    sort,
    desc: sp.get("desc") !== "0",
    size: [25, 50, 100].includes(sizeRaw) ? sizeRaw : 50,
    page: Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1,
  };
}

function buildApiQuery(f: AccessFilters): string {
  const p = new URLSearchParams();
  p.set("range", f.range);
  if (f.node) p.set("node", f.node);
  if (f.host) {
    p.set("host", f.host);
    p.set("mode", f.mode);
  }
  if (f.network) p.set("network", f.network);
  if (f.port) p.set("port", f.port);
  if (f.user) p.set("user", f.user);
  if (f.ip) p.set("ip", f.ip);
  if (f.minDown) p.set("minDown", f.minDown);
  if (f.sort !== "start_time") p.set("sort", f.sort);
  if (!f.desc) p.set("desc", "0");
  if (f.page > 1) p.set("page", String(f.page));
  if (f.size !== 50) p.set("size", String(f.size));
  return p.toString();
}

function withParams(base: URLSearchParams, patch: Record<string, string | null>): string {
  const next = new URLSearchParams(base.toString());
  for (const [k, v] of Object.entries(patch)) {
    if (v == null || v === "") next.delete(k);
    else next.set(k, v);
  }
  return `/access?${next.toString()}`;
}

function SortHeader({
  label,
  active,
  desc,
  onClick,
  className,
}: {
  label: string;
  active: boolean;
  desc: boolean;
  onClick: () => void;
  className?: string;
}) {
  const Icon = !active ? ArrowUpDown : desc ? ArrowDown : ArrowUp;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 rounded-sm text-xs font-medium transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
        active ? "text-foreground" : "text-muted-foreground",
        className,
      )}
      aria-pressed={active}
    >
      {label}
      <Icon className="size-3 opacity-70" aria-hidden />
    </button>
  );
}

function DetailRow({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[84px_minmax(0,1fr)] items-baseline gap-3 border-b border-border/60 py-2 last:border-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 break-all text-xs", mono && "font-mono")}>{children}</dd>
    </div>
  );
}

export function AccessView() {
  const router = useRouter();
  const sp = useSearchParams();
  const spString = sp.toString();
  const filters = React.useMemo(() => parseFilters(new URLSearchParams(spString)), [spString]);
  const apiQuery = React.useMemo(() => buildApiQuery(filters), [filters]);
  const access = useAccess(apiQuery);
  const { data: fleetStatus } = useFleetStatus();
  const [selected, setSelected] = React.useState<AccessRowDTO | null>(null);

  const data = access.data;
  const nodeOptions =
    data?.nodeOptions?.length
      ? data.nodeOptions
      : (fleetStatus?.nodes ?? []).map((n) => ({
          nodeId: n.id,
          name: n.name,
          sogaNodeIds: [] as number[],
        }));

  const patch = React.useCallback(
    (p: Record<string, string | null>, resetPage = true) => {
      const merged = resetPage ? { ...p, page: null } : p;
      router.replace(withParams(sp, merged), { scroll: false });
    },
    [router, sp],
  );

  const onSort = (key: AccessSortKey) => {
    const nextDesc = filters.sort === key ? !filters.desc : key !== "start_time";
    patch({
      sort: key === "start_time" ? null : key,
      desc: nextDesc ? null : "0",
    });
  };

  const mappedNodeHref = (sogaNodeId: number): string | null => {
    const opt = nodeOptions.find((n) => n.sogaNodeIds.includes(sogaNodeId));
    if (!opt) return null;
    return withParams(sp, { node: String(opt.nodeId), page: null });
  };

  const filtered = Boolean(
    filters.node || filters.host || filters.network || filters.port || filters.user || filters.ip || filters.minDown,
  );
  const resetHref = withParams(new URLSearchParams(), { range: filters.range === "1h" ? null : filters.range });

  return (
    <>
      <PageHeader
        title="访问分析"
        description="实时窗口（≤24 小时）由 MCP 对完整匹配集合汇总；3 天历史来自本地 SQLite 采样库（每分钟最多 200 条样本，保留 72 小时）。"
      />

      <AccessFilterBar
        initial={filters}
        nodes={nodeOptions}
        summary={
          data ? (
            <span className="hidden items-center gap-1.5 md:inline-flex">
              <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                {data.source === "sqlite" ? "SQLite 历史" : "MCP 实时"}
              </Badge>
              {data.source === "sqlite" && data.summaryApprox && (
                <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                  采样筛选
                </Badge>
              )}
              <Clock3 className="size-3.5" />
              <span className="tnum">
                {formatShortDateTime(data.query.from)} → {formatShortDateTime(data.query.to)}
              </span>
              {data.stale && <Badge variant="outline" className="h-5 px-1.5 text-[10px]">缓存</Badge>}
            </span>
          ) : null
        }
      />

      <div className="mt-4 grid gap-4">
        {!data && !access.isError && <PageSkeleton rows={2} />}

        {!data && access.isError && (
          <ErrorState
            title="访问记录查询失败"
            message={access.error instanceof Error ? access.error.message : "无法读取访问记录"}
            onRetry={() => access.refetch()}
          />
        )}

        {data && (
          <>
            {access.isError && <WarningsAlert warnings={["本次刷新失败，当前显示上一次成功查询的结果"]} />}
            <WarningsAlert warnings={data.warnings} />

            <Card className="gap-0 overflow-hidden py-0">
              <div className="grid grid-cols-2 md:grid-cols-4 [&>*]:border-border/70 [&>*:nth-child(odd)]:border-r [&>*:nth-child(-n+2)]:border-b md:[&>*]:border-b-0 md:[&>*]:border-r md:[&>*:last-child]:border-r-0">
                <div className="px-4 py-3.5">
                  <p className="text-xs text-muted-foreground">
                    {data.source === "sqlite" ? (data.summaryApprox ? "采样连接数" : "总连接数（精确）") : "匹配连接数"}
                  </p>
                  <p className="mt-1 text-xl font-semibold tracking-tight tnum">
                    {formatCount(data.summary.total)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {data.source === "sqlite"
                      ? data.summaryApprox
                        ? "本地采样口径（含筛选）"
                        : `MCP 精确汇总 · ${data.history?.exactMinutes ?? 0} 个分钟窗口`
                      : "完整匹配集合"}
                  </p>
                </div>
                <div className="px-4 py-3.5">
                  <p className="text-xs text-muted-foreground">下行合计</p>
                  <p className="mt-1 text-xl font-semibold tracking-tight tnum">{formatBytes(data.summary.down)}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground tnum">
                    {data.summary.total ? `${formatBytes(data.summary.down / Math.max(1, data.summary.total))} / 连接` : "—"}
                  </p>
                </div>
                <div className="px-4 py-3.5">
                  <p className="text-xs text-muted-foreground">上行合计</p>
                  <p className="mt-1 text-xl font-semibold tracking-tight tnum">{formatBytes(data.summary.up)}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">字节，1024 进制</p>
                </div>
                <div className="px-4 py-3.5">
                  <p className="text-xs text-muted-foreground">总流量</p>
                  <p className="mt-1 text-xl font-semibold tracking-tight tnum">
                    {formatBytes(data.summary.up + data.summary.down)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground tnum">
                    窗口 {formatShortDateTime(data.query.from)} 起
                  </p>
                </div>
              </div>
            </Card>

            {data.history && data.history.series.length > 0 && (
              <ChartFrame
                title="历史趋势"
                description={
                  data.summaryApprox
                    ? `按本地采样聚合（筛选条件生效）；${data.history.coverage.cyclesOk} / ${data.history.coverage.expectedCycles} 分钟有采集覆盖。`
                    : `来自 MCP 精确总量：${data.history.exactMinutes} 个分钟窗口汇总，按时间分桶展示上下行流量；连接数见表格视图。`
                }
                chart={<AccessHistoryChart points={data.history.series} />}
                table={
                  <SimpleTable
                    columns={["时间", "连接数", "下行", "上行"]}
                    rows={historyTableRows(data.history.series)}
                  />
                }
              />
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="gap-4">
                <CardHeader className="gap-1">
                  <CardTitle className="flex items-center gap-2 text-sm font-medium">
                    <Globe className="size-4 text-muted-foreground" /> 主机排行
                  </CardTitle>
                  <CardDescription className="text-xs leading-relaxed">
                    {data.source === "sqlite"
                      ? `本地历史采样聚合：窗口内全部 ${formatCount(data.sample.size)} 条样本（每分钟最多 200 条），不是全量主机排行。`
                      : `样本：按单条连接下行排序的前 ${data.sample.size} 条连接聚合，不是全量主机排行；总量以上方完整匹配汇总为准。`}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <RankBars
                    items={data.sample.hosts.map((h) => ({
                      key: h.host,
                      label: h.host,
                      value: h.down,
                      display: formatBytes(h.down),
                      sub: `${formatCount(h.connections)} 条`,
                      href: withParams(sp, {
                        host: h.host,
                        mode: "exact",
                        page: null,
                      }),
                    }))}
                    emptyText="当前筛选下没有命中连接"
                    tone="series-1"
                  />
                </CardContent>
              </Card>

              <Card className="gap-4">
                <CardHeader className="gap-1">
                  <CardTitle className="flex items-center gap-2 text-sm font-medium">
                    <Server className="size-4 text-muted-foreground" /> 节点排行
                  </CardTitle>
                  <CardDescription className="text-xs leading-relaxed">
                    {data.source === "sqlite"
                      ? "本地历史样本按节点聚合。节点名按实例配置里的 soga node_id 映射；未映射的节点保留原始 ID。"
                      : "样本：同上。节点名按实例配置里的 soga node_id 映射；未映射的节点保留原始 ID。"}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <RankBars
                    items={data.sample.nodes.map((n) => {
                      const href = mappedNodeHref(n.sogaNodeId);
                      return {
                        key: String(n.sogaNodeId),
                        label: n.nodeName ?? `未映射节点 #${n.sogaNodeId}`,
                        value: n.down,
                        display: formatBytes(n.down),
                        sub: `soga#${n.sogaNodeId} · ${formatCount(n.connections)} 条`,
                        href: href ?? undefined,
                      };
                    })}
                    emptyText="当前筛选下没有命中连接"
                    tone="series-2"
                  />
                  <p className="mt-4 border-t border-border/70 pt-3 text-[11px] leading-relaxed text-muted-foreground">
                    访问日志里的 <code className="font-mono">node_id</code> 是 soga 实例的 node_id（如 hk a1 → 35），不是面板节点
                    ID；本页已通过实例配置建立映射。
                  </p>
                </CardContent>
              </Card>
            </div>

            <Card className="gap-0">
              <CardHeader className="gap-1 pb-3">
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <Timer className="size-4 text-muted-foreground" /> 连接明细
                </CardTitle>
                <CardDescription className="text-xs">
                  第 {data.page} / {data.maxPages} 页 · 每页 {data.pageSize} 条 ·{" "}
                  {data.source === "sqlite" ? "本地历史样本明细" : "实时连接明细"} · 点击任意行查看完整字段
                </CardDescription>
                <CardAction className="flex items-center gap-2">
                  <Select
                    value={String(filters.size)}
                    onValueChange={(v) => patch({ size: v === "50" ? null : v })}
                  >
                    <SelectTrigger size="sm" className="h-7 w-[92px] text-xs" aria-label="每页条数">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="25" className="text-xs">25 条/页</SelectItem>
                      <SelectItem value="50" className="text-xs">50 条/页</SelectItem>
                      <SelectItem value="100" className="text-xs">100 条/页</SelectItem>
                    </SelectContent>
                  </Select>
                </CardAction>
              </CardHeader>

              {data.rows.length === 0 ? (
                <EmptyState
                  title="当前筛选下没有连接记录"
                  description={
                    data.source === "sqlite"
                      ? "本地历史库在所选窗口内没有匹配样本。采集器每分钟尝试一次；也可放宽时间范围或清除筛选。"
                      : "可以尝试放宽时间范围、清除主机或节点筛选。"
                  }
                  action={
                    filtered ? (
                      <Button asChild variant="outline" size="sm" className="mt-1 gap-1.5">
                        <Link href={resetHref} prefetch={false}>
                          <RotateCcw className="size-3.5" /> 重置筛选
                        </Link>
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <>
                  <CardContent className="px-0">
                    <div className="overflow-x-auto">
                      <Table className="min-w-[1100px]">
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead className="pl-4">
                              <SortHeader
                                label="开始时间"
                                active={filters.sort === "start_time"}
                                desc={filters.desc}
                                onClick={() => onSort("start_time")}
                              />
                            </TableHead>
                            <TableHead>
                              <SortHeader
                                label="时长"
                                active={filters.sort === "duration"}
                                desc={filters.desc}
                                onClick={() => onSort("duration")}
                              />
                            </TableHead>
                            <TableHead className="text-xs font-medium text-muted-foreground">节点</TableHead>
                            <TableHead className="text-xs font-medium text-muted-foreground">用户</TableHead>
                            <TableHead className="text-xs font-medium text-muted-foreground">客户端 IP</TableHead>
                            <TableHead className="text-xs font-medium text-muted-foreground">主机</TableHead>
                            <TableHead className="text-xs font-medium text-muted-foreground">目标</TableHead>
                            <TableHead className="text-xs font-medium text-muted-foreground">协议</TableHead>
                            <TableHead className="text-right">
                              <SortHeader
                                label="下行"
                                active={filters.sort === "down"}
                                desc={filters.desc}
                                onClick={() => onSort("down")}
                                className="ml-auto"
                              />
                            </TableHead>
                            <TableHead className="text-right">
                              <SortHeader
                                label="总流量"
                                active={filters.sort === "traffic"}
                                desc={filters.desc}
                                onClick={() => onSort("traffic")}
                                className="ml-auto"
                              />
                            </TableHead>
                            <TableHead className="pr-4 text-xs font-medium text-muted-foreground">状态</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {data.rows.map((r, i) => (
                            <TableRow
                              key={`${r.start_time}-${r.node_id}-${r.user_id}-${i}`}
                              onClick={() => setSelected(r)}
                              className="cursor-pointer"
                            >
                              <TableCell className="pl-4 text-xs whitespace-nowrap tnum">
                                {formatDateTime(r.start_time)}
                              </TableCell>
                              <TableCell className="text-xs whitespace-nowrap text-muted-foreground tnum">
                                {formatDuration(r.durationMs)}
                              </TableCell>
                              <TableCell className="text-xs">
                                {r.nodeName ? (
                                  <span className="font-medium">{r.nodeName}</span>
                                ) : (
                                  <span className="text-muted-foreground">#{r.sogaNodeId}</span>
                                )}
                                <span className="ml-1.5 text-[11px] text-muted-foreground tnum">soga#{r.sogaNodeId}</span>
                              </TableCell>
                              <TableCell className="text-xs tnum">{r.user_id}</TableCell>
                              <TableCell className="font-mono text-[11px] whitespace-nowrap">{r.user_ip || "—"}</TableCell>
                              <TableCell className="max-w-[220px] truncate text-xs" title={r.host}>
                                {r.host || "—"}
                              </TableCell>
                              <TableCell className="font-mono text-[11px] whitespace-nowrap text-muted-foreground">
                                {r.dest_ip || "—"}:{r.dest_port}
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-medium uppercase">
                                  {r.network || "—"}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-right text-xs whitespace-nowrap tnum">
                                {formatBytes(r.down)}
                              </TableCell>
                              <TableCell className="text-right text-xs whitespace-nowrap tnum">
                                {formatBytes(r.totalBytes)}
                              </TableCell>
                              <TableCell className="pr-4">
                                {r.finished ? (
                                  <StatusBadge tone="neutral" label="已结束" icon="none" size="sm" />
                                ) : (
                                  <StatusBadge tone="good" label="活跃" icon="check" size="sm" />
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-4 py-3">
                    <p className="text-xs text-muted-foreground tnum">
                      {data.source === "sqlite"
                        ? `样本 ${formatCount(data.history?.sampleRows ?? 0)} 条`
                        : `匹配 ${formatCount(data.summary.total)} 条`}{" "}
                      · 第 {data.page} / {data.maxPages} 页
                      {(data.source === "sqlite" ? (data.history?.sampleRows ?? 0) : data.summary.total) >
                      data.maxPages * data.pageSize
                        ? ` · 最多可翻看前 ${formatCount(data.maxPages * data.pageSize)} 条`
                        : ""}
                    </p>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs"
                        disabled={data.page <= 1 || access.isFetching}
                        onClick={() => patch({ page: data.page - 1 > 1 ? String(data.page - 1) : null }, false)}
                      >
                        <ChevronLeft className="size-3.5" /> 上一页
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs"
                        disabled={data.page >= data.maxPages || access.isFetching}
                        onClick={() => patch({ page: String(data.page + 1) }, false)}
                      >
                        下一页 <ChevronRight className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </Card>

            <p className="px-1 text-[11px] leading-relaxed text-muted-foreground">
              数据口径：实时窗口（≤24 小时）的汇总数字（连接数、上下行）由 MCP 对完整匹配集合计算；连接明细每页最多 200 条，单次筛选最多翻看 2000 条；主机/节点排行来自样本。
              3 天窗口（以及实时查询失败时的回退）来自本地 SQLite 历史库：采集器每分钟采样最多 200 条连接并记录该分钟的 MCP 精确总量，无筛选时汇总为精确总量，筛选后的汇总/排行/明细为采样口径。
              同一筛选在服务端缓存约 20–60 秒，手动刷新会清空缓存并重新查询。
            </p>
          </>
        )}
      </div>

      <Sheet open={selected != null} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent side="right" className="w-full max-w-full overflow-x-hidden overflow-y-auto sm:max-w-md">
          {selected && (
            <>
              <SheetHeader className="border-b border-border/70 pr-12 pb-4">
                <SheetTitle className="flex min-w-0 items-center gap-2 text-base">
                  <Globe className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{selected.host || "未知主机"}</span>
                </SheetTitle>
                <SheetDescription className="text-xs leading-relaxed break-words">
                  {formatDateTime(selected.start_time)} 开始 · {formatDuration(selected.durationMs)} ·{" "}
                  {selected.network.toUpperCase()}
                </SheetDescription>
              </SheetHeader>
              <div className="min-w-0 px-4 pb-6">
                <dl>
                  <DetailRow label="节点">
                    {selected.nodeName ? (
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        {(() => {
                          const panelNode = nodeOptions.find((n) => n.sogaNodeIds.includes(selected.sogaNodeId));
                          return panelNode ? (
                            <Link
                              href={`/nodes/${panelNode.nodeId}`}
                              className="font-medium hover:underline"
                              onClick={() => setSelected(null)}
                            >
                              {selected.nodeName}
                            </Link>
                          ) : (
                            <span className="font-medium">{selected.nodeName}</span>
                          );
                        })()}
                        <span className="text-muted-foreground">
                          / 实例 {selected.nodeInstance ?? "—"} · soga#{selected.sogaNodeId}
                        </span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">未映射节点 soga#{selected.sogaNodeId}</span>
                    )}
                  </DetailRow>
                  <DetailRow label="用户">
                    <span className="inline-flex items-center gap-1.5 tnum">
                      <UserRound className="size-3.5 text-muted-foreground" /> {selected.user_id}
                    </span>
                  </DetailRow>
                  <DetailRow label="客户端 IP" mono>{selected.user_ip || "—"}</DetailRow>
                  <DetailRow label="目标地址" mono>
                    {selected.dest_ip || "—"}:{selected.dest_port}
                  </DetailRow>
                  <DetailRow label="主机" mono>{selected.host || "—"}</DetailRow>
                  <DetailRow label="站点">{selected.site || "—"}</DetailRow>
                  <DetailRow label="开始时间" mono>{formatDateTime(selected.start_time)}</DetailRow>
                  <DetailRow label="结束时间" mono>{formatDateTime(selected.end_time)}</DetailRow>
                  <DetailRow label="持续时间">{formatDuration(selected.durationMs)}</DetailRow>
                  <DetailRow label="下行">{formatBytes(selected.down)}</DetailRow>
                  <DetailRow label="上行">{formatBytes(selected.up)}</DetailRow>
                  <DetailRow label="总流量">{formatBytes(selected.totalBytes)}</DetailRow>
                  <DetailRow label="连接状态">
                    {selected.finished ? (
                      <StatusBadge tone="neutral" label="已结束" icon="none" size="sm" />
                    ) : (
                      <StatusBadge tone="good" label="活跃（尚未结束）" icon="check" size="sm" />
                    )}
                  </DetailRow>
                  <DetailRow label="协议">{selected.network.toUpperCase()}</DetailRow>
                </dl>
                <p className="mt-4 text-[11px] leading-relaxed text-muted-foreground">
                  单条连接字段原样来自 <code className="font-mono">access_log.query</code>；未结束连接的 end_time 是最近一次上报时间。
                </p>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
