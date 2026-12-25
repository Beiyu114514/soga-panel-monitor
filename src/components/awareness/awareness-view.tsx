"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Database,
  ExternalLink,
  Globe,
  RefreshCw,
  Search,
  ShieldAlert,
  Link2,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Segmented } from "@/components/shared/segmented";
import { ErrorState, PageHeader, PageSkeleton, WarningsAlert } from "@/components/shared/states";
import { StatTile } from "@/components/shared/stat-tile";
import { StatusBadge } from "@/components/shared/status-badge";
import { ChartFrame } from "@/components/charts/chart-frame";
import { AwarenessTrend } from "@/components/awareness/awareness-trend";
import { RiskLevelBadge, ScoreMeter, categoryLabel } from "@/components/awareness/risk-badge";
import { useAwareness, useCollectorRun, useHealth } from "@/lib/client/hooks";
import { useNow } from "@/components/shared/use-mounted";
import { formatAgo, formatBytes, formatCount, formatDateTime, formatPercent, formatShortDateTime } from "@/lib/shared/format";
import type { AwarenessRangeKey, AwarenessUserDTO } from "@/lib/shared/dto";
import { HIGH_RISK_TRACKER_CATEGORIES } from "@/lib/shared/risk";
import { cn } from "@/lib/utils";

function ReasonCategoryBadges({
  categories,
  events,
}: {
  categories: AwarenessUserDTO["categories"];
  events: AwarenessUserDTO["events"];
}) {
  const risk = categories
    .filter((c) => (HIGH_RISK_TRACKER_CATEGORIES as readonly string[]).includes(c.category))
    .sort((a, b) => b.connections - a.connections);
  const card3ds = categories.find((c) => c.category === "card3ds");
  if (risk.length === 0 && events.length === 0 && !card3ds) {
    return (
      <>
        <Badge
          variant="outline"
          className="h-5 shrink-0 gap-1 border-border bg-muted/40 px-1.5 text-[10px] font-semibold tracking-wide"
        >
          <span className="size-1.5 rounded-full bg-series-3" aria-hidden />
          TRACKER
        </Badge>
        <span className="text-muted-foreground">公开域名库</span>
      </>
    );
  }
  return (
    <>
      {events.slice(0, 2).map((e) => (
        <Badge
          key={e.category}
          variant="outline"
          className="h-5 shrink-0 border-critical/35 bg-critical/10 px-1.5 text-[10px] font-medium text-critical"
        >
          {e.label}
        </Badge>
      ))}
      {risk.slice(0, 2).map((c) => (
        <Badge
          key={c.category}
          variant="outline"
          className="h-5 shrink-0 border-critical/35 bg-critical/10 px-1.5 text-[10px] font-medium text-critical"
        >
          {categoryLabel(c.category)} {formatCount(c.connections)}
        </Badge>
      ))}
      {card3ds && (
        <Badge
          variant="outline"
          className="h-5 shrink-0 border-border bg-muted/40 px-1.5 text-[10px] font-medium text-foreground/85"
        >
          {categoryLabel(card3ds.category)} {formatCount(card3ds.connections)}
        </Badge>
      )}
    </>
  );
}

const RANGES: { value: AwarenessRangeKey; label: string }[] = [
  { value: "1h", label: "1 小时" },
  { value: "6h", label: "6 小时" },
  { value: "24h", label: "24 小时" },
  { value: "3d", label: "3 天" },
];

type ViewFilters = { range: AwarenessRangeKey; search: string; minScore: number; limit: number };

function parseFilters(sp: URLSearchParams): ViewFilters {
  const rawRange = sp.get("range") ?? "1h";
  const range = (RANGES.map((r) => r.value) as string[]).includes(rawRange) ? (rawRange as AwarenessRangeKey) : "1h";
  const rawMin = Number(sp.get("minScore") ?? 0);
  const rawLimit = Number(sp.get("limit") ?? 10);
  return {
    range,
    search: (sp.get("search") ?? "").trim(),
    minScore: Number.isFinite(rawMin) ? Math.max(0, Math.min(100, Math.floor(rawMin))) : 0,
    limit: Number.isFinite(rawLimit) ? Math.max(10, Math.min(100, Math.floor(rawLimit))) : 10,
  };
}

function buildQuery(f: ViewFilters): string {
  const p = new URLSearchParams();
  p.set("range", f.range);
  if (f.search) p.set("search", f.search);
  if (f.minScore > 0) p.set("minScore", String(f.minScore));
  if (f.limit !== 10) p.set("limit", String(f.limit));
  return p.toString();
}

export function AwarenessView() {
  const router = useRouter();
  const sp = useSearchParams();
  const spString = sp.toString();
  const filters = React.useMemo(() => parseFilters(new URLSearchParams(spString)), [spString]);
  const query = React.useMemo(() => buildQuery(filters), [filters]);
  const awareness = useAwareness(query);
  const { data: health } = useHealth();
  const demo = health?.demo ?? false;
  const collector = useCollectorRun();
  const now = useNow();
  const [selectedId, setSelectedId] = React.useState<number | null>(null);

  const data = awareness.data;
  const selected = data?.users.find((u) => u.userId === selectedId) ?? null;

  const patch = React.useCallback(
    (p: Record<string, string | null>) => {
      const next = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(p)) {
        if (v == null || v === "") next.delete(k);
        else next.set(k, v);
      }
      router.replace(`/awareness?${next.toString()}`, { scroll: false });
    },
    [router, sp],
  );

  const nodeName = React.useCallback(
    (sogaNodeId: number): string | null => {
      return data?.nodeNames?.[String(sogaNodeId)] ?? null;
    },
    [data?.nodeNames],
  );

  const onCollect = () => {
    collector.mutate(5);
  };

  return (
    <>
      <PageHeader
        title="态势感知"
        description="基于本地历史采样识别高风险用户：公开追踪/广告域名命中、连接规模与域名分散度综合评分。数据来自每 1 分钟的访问记录采样与精确总量，保留 3 天。"
      />

      <div className="grid gap-3 rounded-xl border border-border bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            value={filters.range}
            options={RANGES}
            onChange={(v) => patch({ range: v === "1h" ? null : v })}
            ariaLabel="时间范围"
          />
          <div className="relative min-w-[180px] flex-1 sm:max-w-[300px]">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              defaultValue={filters.search}
              key={`search-${filters.search}`}
              placeholder="按用户 ID / 客户端 IP / 域名筛选"
              aria-label="搜索用户、IP 或域名"
              enterKeyHint="search"
              onKeyDown={(e) => {
                if (e.key === "Enter") patch({ search: (e.target as HTMLInputElement).value.trim() || null });
              }}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v !== filters.search) patch({ search: v || null });
              }}
              className="h-8 w-full rounded-md border border-input bg-background pr-2.5 pl-8 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </div>
          <Segmented
            value={String(filters.minScore)}
            options={[
              { value: "0", label: "全部" },
              { value: "30", label: "≥ 30" },
              { value: "55", label: "≥ 55" },
              { value: "80", label: "≥ 80" },
            ]}
            onChange={(v) => patch({ minScore: v === "0" ? null : v })}
            ariaLabel="最低评分"
          />
          <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            {data && (
              <span className="hidden items-center gap-1.5 md:inline-flex">
                {formatShortDateTime(data.from)} → {formatShortDateTime(data.to)}
              </span>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 px-2 text-xs"
              onClick={onCollect}
              disabled={demo || collector.isPending || !data?.collector.enabled}
              title={demo ? "演示环境为只读，采集器由服务端自动调度" : "立即从面板拉取最近 5 分钟的访问记录样本"}
            >
              <RefreshCw className={cn("size-3.5", collector.isPending && "animate-spin")} />
              {collector.isPending ? "采集中…" : "采集最近 5 分钟"}
            </Button>
          </div>
        </div>
        {collector.isError ? (
          <p className="text-[11px] text-critical" role="alert">
            {collector.error instanceof Error ? collector.error.message : "手动采集失败"}
          </p>
        ) : collector.data ? (
          <p className={cn("text-[11px]", collector.data.ok ? "text-muted-foreground" : "text-critical")}>
            {collector.data.note}
            {collector.data.ok && collector.data.collected === 0 ? "（面板访问日志后端可能仍在恢复）" : ""}
          </p>
        ) : null}
      </div>

      <div className="mt-4 grid gap-4">
        {!data && !awareness.isError && <PageSkeleton rows={2} />}
        {!data && awareness.isError && (
          <ErrorState
            title="态势数据加载失败"
            message={awareness.error instanceof Error ? awareness.error.message : "无法读取本地历史库"}
            onRetry={() => awareness.refetch()}
          />
        )}

        {data && (
          <>
            {awareness.isError && <WarningsAlert warnings={["本次刷新失败，当前显示上一次成功的结果"]} />}
            <WarningsAlert warnings={data.warnings} />

            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <StatTile
                label="采样连接"
                value={formatCount(data.fleet.sampledConnections)}
                sub={`覆盖 ${data.coverage.cyclesOk} / ${data.coverage.expectedCycles} 分钟 · ${formatPercent(data.coverage.coverage * 100, 1)}`}
                icon={<Database />}
              />
              <StatTile
                label="追踪命中"
                value={formatPercent(data.fleet.trackerShare * 100, 1)}
                sub={`${formatCount(data.fleet.trackerConnections)} 条采样连接命中公开域名库`}
                icon={<ShieldAlert />}
                tone={data.fleet.trackerShare > 0.1 ? "warning" : "neutral"}
              />
              <StatTile
                label="涉及用户"
                value={formatCount(data.fleet.users)}
                sub={`其中 ${formatCount(data.fleet.trackerUsers)} 个用户命中追踪域名`}
                icon={<Users />}
                tone={data.fleet.trackerUsers > 0 ? "warning" : "neutral"}
              />
              <StatTile
                label="追踪域名"
                value={formatCount(data.fleet.trackerDomains)}
                sub={`域名库 ${formatCount(data.trackerList.count)} 条 · 精确总量覆盖 ${data.coverage.exact?.minutes ?? 0} 分钟`}
                icon={<Globe />}
              />
            </div>

            {data.coverage.exact && (
              <div className="rounded-lg border border-border/70 bg-muted/25 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
                同期 MCP 精确总量：{formatCount(data.coverage.exact.minutes)} 个分钟窗口共{" "}
                <span className="font-medium text-foreground tnum">{formatCount(data.coverage.exact.total)}</span> 条连接，
                下行 <span className="font-medium text-foreground tnum">{formatBytes(data.coverage.exact.down)}</span>、上行{" "}
                <span className="font-medium text-foreground tnum">{formatBytes(data.coverage.exact.up)}</span>。
                上方与下方排行均为采样口径，精确总量只取自已采集分钟的 <code className="font-mono">access_log.query</code> 汇总。
              </div>
            )}

            <ChartFrame
              title="采样与追踪命中趋势"
              description={`按采样连接数与其中命中公开域名库的连接数聚合，粒度随时间范围变化；每个分钟最多 200 条样本，因此曲线顶部平台表示已到采样上限，不代表真实连接上限。`}
              chart={<AwarenessTrend points={data.trend} />}
              table={
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-card">
                    <tr className="border-b border-border text-left text-muted-foreground">
                      <th className="px-2 py-1.5 font-medium">时间</th>
                      <th className="px-2 py-1.5 text-right font-medium">采样</th>
                      <th className="px-2 py-1.5 text-right font-medium">追踪</th>
                      <th className="px-2 py-1.5 text-right font-medium">用户</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.trend.map((p) => (
                      <tr key={p.ts} className="border-b border-border/60 last:border-0">
                        <td className="px-2 py-1.5 text-muted-foreground">{formatShortDateTime(p.ts)}</td>
                        <td className="px-2 py-1.5 text-right tnum">{formatCount(p.sampled)}</td>
                        <td className="px-2 py-1.5 text-right tnum">{formatCount(p.tracker)}</td>
                        <td className="px-2 py-1.5 text-right tnum">{formatCount(p.users)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              }
            />

            <Card className="gap-0 overflow-hidden py-0">
              <CardHeader className="gap-1 border-b border-border/70 px-4 py-3">
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <ShieldAlert className="size-4 text-muted-foreground" /> 用户风险排行
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed">
                  核查评分 = 高风险连接量（≤35）+ 高风险域名数（≤20）+ 高风险占比（≤20）+ 高风险类别（≤5）+ 公开库连接量（≤7）+
                  公开库域名数（≤3）+ 连接量（≤5）+ 域名分散度（≤3）+ 上行异常（≤2）+
                  行为高风险（≤40：BT/PT 高分、大量连接、疑似端口扫描、疑似 IP 扫描），总分封顶 100。
                  仅列出窗口内命中追踪域名或触发高风险管理行为的用户；点击行查看判断依据。
                </CardDescription>
              </CardHeader>

              {data.users.length === 0 ? (
                <div className="flex h-32 items-center justify-center px-4 text-xs text-muted-foreground">
                  {data.fleet.sampledConnections === 0
                    ? "本地历史暂无采样数据，等待采集器补齐窗口或点击右上角手动采集。"
                    : "所选范围内没有命中追踪域名或高风险管理行为的用户（可放宽评分门槛或时间范围）。"}
                </div>
              ) : (
                <>
                  <div className="hidden gap-4 border-b border-border/70 px-4 py-2 text-[11px] font-medium text-muted-foreground md:grid md:grid-cols-[40px_minmax(0,1.35fr)_minmax(0,1.6fr)_minmax(96px,auto)_minmax(0,1fr)]">
                    <span>排名</span>
                    <span>用户 / 当前节点</span>
                    <span>判断原因</span>
                    <span className="text-right">连接次数（采样）</span>
                    <span className="text-right">代表域名</span>
                  </div>
                  <ol className="divide-y divide-border/70">
                    {data.users.map((u) => (
                      <li key={u.userId}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(u.userId)}
                          className="grid w-full gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none md:grid-cols-[40px_minmax(0,1.35fr)_minmax(0,1.6fr)_minmax(96px,auto)_minmax(0,1fr)] md:items-center md:gap-4"
                        >
                          <span className="flex items-center gap-2 md:block">
                            <span
                              className={cn(
                                "inline-flex size-7 shrink-0 items-center justify-center rounded-md text-xs font-semibold tnum",
                                u.rank <= 3 ? "bg-foreground text-background" : "bg-muted text-muted-foreground",
                              )}
                            >
                              {u.rank}
                            </span>
                            <span className="text-xs text-muted-foreground md:hidden tnum">
                              核查评分 <span className="font-medium text-foreground">{u.score} / 100</span> ·{" "}
                              {u.trackerDomains > 0
                                ? `${u.trackerDomains} 个追踪域名`
                                : `${u.events.length} 类异常行为`}
                            </span>
                          </span>

                          <div className="min-w-0">
                            <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                              用户 <span className="font-mono tnum">{u.userId}</span>
                              <RiskLevelBadge level={u.level} />
                              {u.priority && <Badge variant="outline" className="h-5 border-critical/35 bg-critical/10 px-1.5 text-[10px]">优先核查</Badge>}
                            </p>
                            <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                              {u.userIps.length > 0 ? u.userIps.join(", ") : "—"}
                              {u.nodeIds.length > 0 && (
                                <span className="ml-2 font-sans">
                                  · {u.nodeIds.map((id) => nodeName(id) ?? `soga#${id}`).join(" / ")}
                                </span>
                              )}
                            </p>
                          </div>

                          <div className="min-w-0 space-y-1 text-[11px] leading-relaxed">
                            <p className="flex flex-wrap items-center gap-1.5">
                              <ReasonCategoryBadges categories={u.categories} events={u.events} />
                              {u.topDomain && (
                                <span className="truncate font-mono text-[11px] text-foreground/90">{u.topDomain}</span>
                              )}
                            </p>
                            {u.trackerConnections > 0 ? (
                              <p className="text-muted-foreground">
                                域名匹配 · {u.trackerDomains} 个追踪域名 · 采样 {formatCount(u.trackerConnections)} 次（
                                {formatPercent(u.trackerShare * 100, 0)}）
                              </p>
                            ) : (
                              <p className="text-muted-foreground">
                                行为检测 · {u.events.map((e) => e.label).join(" / ")} · 窗口采样{" "}
                                {formatCount(u.connections)} 次
                              </p>
                            )}
                            {u.priority && (() => {
                              const hasTrackerPriority =
                                u.trackerDomains10m >= 3 || u.trackerConnections10m >= 50 || u.peakScore10m >= 80;
                              if (u.events.length > 0 && hasTrackerPriority && u.trackerConnections10m > 0) {
                                return (
                                  <p className="text-critical">
                                    高风险行为 + 10 分钟多 Tracker · 优先核查
                                    <span className="ml-1 text-muted-foreground">
                                      （{u.trackerDomains10m} 个域名 / {formatCount(u.trackerConnections10m)} 次）
                                    </span>
                                  </p>
                                );
                              }
                              if (u.events.length > 0) {
                                return (
                                  <p className="text-critical">
                                    高风险行为 · 优先核查
                                    <span className="ml-1 text-muted-foreground">
                                      （{u.events.map((e) => e.label).join(" / ")}）
                                    </span>
                                  </p>
                                );
                              }
                              return (
                                <p className="text-critical">
                                  10 分钟多 Tracker · 优先核查
                                  <span className="ml-1 text-muted-foreground">
                                    （{u.trackerDomains10m} 个域名 / {formatCount(u.trackerConnections10m)} 次）
                                  </span>
                                </p>
                              );
                            })()}
                            <p className="flex items-center gap-2">
                              <span className="text-muted-foreground">核查评分</span>
                              <span className="font-medium text-foreground tnum">{u.score} / 100</span>
                              <ScoreMeter score={u.score} level={u.level} className="max-w-[90px]" height={3} />
                            </p>
                            {u.peakScore10m > 0 && (
                              <p className="text-muted-foreground tnum">
                                10 分钟最高分 <span className="font-medium text-foreground">{u.peakScore10m} / 100</span>
                              </p>
                            )}
                          </div>

                          <div className="flex gap-5 md:block md:text-right">
                            <div>
                              <p className="text-[10px] text-muted-foreground md:hidden">连接次数（采样）</p>
                              <p className="text-sm font-medium tnum">{formatCount(u.connections)}</p>
                              <p className="text-[10px] text-muted-foreground">
                                追踪 {formatCount(u.trackerConnections)} · {formatPercent(u.trackerShare * 100, 0)}
                              </p>
                            </div>
                          </div>

                          <div className="min-w-0 md:text-right">
                            <p className="truncate font-mono text-[11px] text-foreground/90" title={u.topDomain ?? undefined}>
                              {u.topDomain ?? "—"}
                            </p>
                            <p className="text-[11px] text-muted-foreground tnum">
                              {u.trackerDomains} 个追踪域名 · {u.distinctHosts} 个主机
                            </p>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ol>
                  {filters.limit < 100 && data.users.length >= filters.limit && (
                    <div className="border-t border-border/70 px-4 py-2.5 text-center">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => patch({ limit: String(Math.min(100, filters.limit + 10)) })}
                      >
                        显示更多（已显示 {data.users.length}）
                      </Button>
                    </div>
                  )}
                </>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-4 py-2.5 text-[11px] text-muted-foreground">
                <span>
                  已显示 {data.users.length} 个命中用户（上限 {filters.limit}）· 采样 {formatCount(data.fleet.sampledConnections)} 条
                </span>
                <span className="flex items-center gap-3">
                  <span>
                    采集器 {data.collector.enabled ? "运行中" : "已关闭"} · 每 {data.collector.intervalSec}s · 保留{" "}
                    {data.collector.retentionHours}h
                  </span>
                  <span>
                    上一次成功{" "}
                    {data.collector.lastOkAt ? formatAgo(data.collector.lastOkAt, now || data.generatedAt) : "—"}
                  </span>
                </span>
              </div>
            </Card>

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <Card className="gap-3">
                <CardHeader className="gap-1">
                  <CardTitle className="flex items-center gap-2 text-sm font-medium">
                    <Globe className="size-4 text-muted-foreground" /> 追踪域名排行
                  </CardTitle>
                  <CardDescription className="text-xs leading-relaxed">
                    窗口内命中公开域名库的主机，按采样连接次数排序；类别来自域名库与内置归类。
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {data.topDomains.length === 0 ? (
                    <div className="flex h-24 items-center justify-center text-xs text-muted-foreground">暂无追踪域名命中</div>
                  ) : (
                    <ul className="grid gap-1.5">
                      {data.topDomains.map((d, i) => (
                        <li key={d.host}>
                          <Link
                            href={`/access?range=3d&host=${encodeURIComponent(d.host)}&mode=suffix`}
                            className="flex items-center gap-2 rounded-md px-1.5 py-1 text-xs transition-colors hover:bg-muted/60"
                            prefetch={false}
                          >
                            <span className="w-5 shrink-0 text-right text-[11px] text-muted-foreground tnum">{i + 1}</span>
                            <Badge variant="outline" className="h-4 shrink-0 px-1 text-[10px] font-medium">
                              {categoryLabel(d.category)}
                            </Badge>
                            <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{d.host}</span>
                            <span className="shrink-0 text-[11px] text-muted-foreground tnum">
                              {formatCount(d.connections)} 次 · {formatCount(d.users ?? 0)} 人
                            </span>
                            <ExternalLink className="size-3 shrink-0 text-muted-foreground/60" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              <Card className="gap-3">
                <CardHeader className="gap-1">
                  <CardTitle className="flex items-center gap-2 text-sm font-medium">
                    <Database className="size-4 text-muted-foreground" /> 本地历史库
                  </CardTitle>
                  <CardDescription className="text-xs leading-relaxed">
                    SQLite（node:sqlite，WAL）存于容器卷 <code className="font-mono">/data</code>；采集每分钟 1 次、退避重试，自动清理 3 天前数据。
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-2 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg border border-border/70 px-2.5 py-2">
                      <p className="text-muted-foreground">采样记录</p>
                      <p className="mt-0.5 text-sm font-semibold tnum">{formatCount(data.collector.samples)}</p>
                    </div>
                    <div className="rounded-lg border border-border/70 px-2.5 py-2">
                      <p className="text-muted-foreground">分钟覆盖</p>
                      <p className="mt-0.5 text-sm font-semibold tnum">
                        {data.collector.cyclesOk}
                        <span className="text-[11px] font-normal text-muted-foreground"> 成功 / {data.collector.cyclesFailed} 失败</span>
                      </p>
                    </div>
                    <div className="rounded-lg border border-border/70 px-2.5 py-2">
                      <p className="text-muted-foreground">最早数据</p>
                      <p className="mt-0.5 text-sm font-semibold tnum">
                        {data.coverage.firstBucket ? formatShortDateTime(data.coverage.firstBucket) : "—"}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border/70 px-2.5 py-2">
                      <p className="text-muted-foreground">最新数据</p>
                      <p className="mt-0.5 text-sm font-semibold tnum">
                        {data.coverage.lastBucket ? formatShortDateTime(data.coverage.lastBucket) : "—"}
                      </p>
                    </div>
                  </div>
                  {data.collector.lastError && (
                    <p className="rounded-md bg-critical/8 px-2 py-1.5 text-[11px] leading-relaxed text-foreground ring-1 ring-critical/25">
                      最近错误：{data.collector.lastError}
                      {data.collector.failures > 0 && (
                        <span className="ml-1 text-muted-foreground">· 连续失败 {data.collector.failures} 次，退避中</span>
                      )}
                    </p>
                  )}
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    方法说明：MCP 单次最多返回 200 条、单次时间跨度 ≤ 24h；采集器每分钟取 1 个 200 条样本（按分钟奇偶交替“下行优先 / 时间优先”），
                    因此排行是样本口径，同期精确总量来自每分钟 <code className="font-mono">page_size=1</code> 汇总。3 天全量明细无法通过 MCP
                    拉取（每小时约 40 万条），如需逐条审计请直连面板的 ClickHouse。
                  </p>
                </CardContent>
              </Card>
            </div>
          </>
        )}
      </div>

      <Sheet open={selected != null} onOpenChange={(open) => !open && setSelectedId(null)}>
        <SheetContent side="right" className="w-full max-w-full overflow-x-hidden overflow-y-auto sm:max-w-lg">
          {selected && (
            <>
              <SheetHeader className="border-b border-border/70 pr-12 pb-4">
                <SheetTitle className="flex flex-wrap items-center gap-2 text-base">
                  用户 <span className="font-mono tnum">{selected.userId}</span>
                  <RiskLevelBadge level={selected.level} />
                  {selected.priority && <StatusBadge tone="critical" label="优先核查" icon="alert" size="sm" />}
                </SheetTitle>
                <SheetDescription className="text-xs leading-relaxed break-words">
                  核查评分 {selected.score} / 100 · 10 分钟最高分 {selected.peakScore10m}（近 1 小时滚动窗口）· 采样{" "}
                  {formatCount(selected.connections)} 条连接 · 10 分钟命中 {selected.trackerDomains10m} 个追踪域名 /{" "}
                  {formatCount(selected.trackerConnections10m)} 次
                </SheetDescription>
              </SheetHeader>
              <div className="grid min-w-0 gap-5 px-4 pb-8">
                <section className="min-w-0">
                  <h3 className="mb-2.5 text-xs font-medium text-muted-foreground">评分构成</h3>
                  <ul className="grid min-w-0 gap-2.5">
                    {selected.breakdown.map((b) => (
                      <li key={b.key} className="grid min-w-0 gap-1 text-xs">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="min-w-0 font-medium text-foreground">{b.label}</span>
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground tnum">
                            {b.score} / {b.max}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn("h-full rounded-full", b.score > 0 ? "bg-series-1" : "bg-transparent")}
                            style={{ width: `${Math.min(100, (b.score / b.max) * 100)}%` }}
                          />
                        </div>
                        <p className="text-[11px] leading-snug text-muted-foreground break-words">{b.detail}</p>
                      </li>
                    ))}
                  </ul>
                </section>

                <section className="min-w-0">
                  <h3 className="mb-2 text-xs font-medium text-muted-foreground">判断原因</h3>
                  <ul className="grid min-w-0 gap-1.5">
                    {selected.reasons.map((r) => (
                      <li
                        key={r.code}
                        className={cn(
                          "min-w-0 rounded-lg border px-2.5 py-2 text-xs leading-relaxed break-words",
                          r.tone === "bad" ? "border-critical/25 bg-critical/6" : "border-border/70 bg-muted/30",
                        )}
                      >
                        <span className="font-medium">{r.label}</span>
                        <span className="ml-1.5 text-[11px] text-muted-foreground tnum">+{r.weight}</span>
                        <p className="mt-0.5 text-[11px] text-muted-foreground break-words">{r.detail}</p>
                      </li>
                    ))}
                  </ul>
                </section>

                {selected.events.length > 0 && (
                  <section className="min-w-0">
                    <h3 className="mb-2 text-xs font-medium text-muted-foreground">行为高风险类别</h3>
                    <ul className="grid min-w-0 gap-1.5">
                      {selected.events.map((event) => (
                        <li
                          key={event.category}
                          className="flex min-w-0 items-start justify-between gap-3 rounded-lg border border-critical/25 bg-critical/6 px-2.5 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium">{event.label}</p>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground break-words">
                              {event.detail}
                            </p>
                          </div>
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground tnum">+{event.score}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <section className="min-w-0">
                  <h3 className="mb-2 text-xs font-medium text-muted-foreground">代表追踪域名</h3>
                  {selected.topDomains.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border px-3 py-3 text-center text-[11px] text-muted-foreground">
                      窗口内未命中追踪域名（仅由高风险行为触发）
                    </p>
                  ) : (
                    <ul className="min-w-0 divide-y divide-border/60 overflow-hidden rounded-lg border border-border/70">
                      {selected.topDomains.map((d) => (
                        <li key={d.host} className="min-w-0">
                          <Link
                            href={`/access?range=3d&host=${encodeURIComponent(d.host)}&mode=suffix`}
                            onClick={() => setSelectedId(null)}
                            prefetch={false}
                            className="flex w-full min-w-0 items-center gap-2 px-2.5 py-2 text-xs hover:bg-muted/50"
                          >
                            <Badge variant="outline" className="h-4 shrink-0 px-1 text-[10px] font-medium">
                              {categoryLabel(d.category)}
                            </Badge>
                            <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{d.host}</span>
                            <span className="shrink-0 whitespace-nowrap text-[11px] text-muted-foreground tnum">
                              {formatCount(d.connections)} 次
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="grid min-w-0 gap-2.5 rounded-lg border border-border/70 px-3 py-2.5 text-xs">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
                      <Link2 className="size-3.5" aria-hidden />
                      客户端 IP
                    </span>
                    <span className="min-w-0 text-right font-mono text-[11px] break-all">
                      {selected.userIps.join(", ") || "—"}
                    </span>
                  </div>
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
                      <Users className="size-3.5" aria-hidden />
                      入站节点
                    </span>
                    <span className="min-w-0 text-right text-[11px] break-words">
                      {selected.nodeIds.length > 0
                        ? selected.nodeIds.map((id) => nodeName(id) ?? `soga#${id}`).join(" / ")
                        : "—"}
                    </span>
                  </div>
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
                      <Globe className="size-3.5" aria-hidden />
                      流量
                    </span>
                    <span className="min-w-0 text-right text-[11px] tnum break-words">
                      下行 {formatBytes(selected.down)} · 上行 {formatBytes(selected.up)}
                    </span>
                  </div>
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
                      <ShieldAlert className="size-3.5" aria-hidden />
                      类别分布
                    </span>
                    <span className="min-w-0 text-right text-[11px] break-words">
                      {selected.categories.map((c) => `${categoryLabel(c.category)} ${c.connections}`).join(" · ") || "—"}
                    </span>
                  </div>
                </section>

                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Button asChild variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
                    <Link href={`/access?range=3d&user=${selected.userId}`} prefetch={false}>
                      在访问分析中查看该用户 <ExternalLink className="size-3" />
                    </Link>
                  </Button>
                  <span className="min-w-0 text-[11px] leading-relaxed text-muted-foreground break-words">
                    评分窗口 {formatDateTime(data?.from ?? 0)} → {formatDateTime(data?.to ?? 0)}
                  </span>
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
