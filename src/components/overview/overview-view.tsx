"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Cable,
  Globe,
  Server,
  TriangleAlert,
  Waypoints,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, PageSkeleton, ErrorState, WarningsAlert } from "@/components/shared/states";
import { StatTile } from "@/components/shared/stat-tile";
import { Sparkline } from "@/components/shared/sparkline";
import { ChartFrame, SimpleTable } from "@/components/charts/chart-frame";
import { TrafficChart } from "@/components/charts/traffic-chart";
import { RankBars } from "@/components/charts/rank-bars";
import { IssuesPanel } from "@/components/overview/issues-panel";
import { NodesTable } from "@/components/nodes/node-table";
import { useOverview } from "@/lib/client/hooks";
import { usePrefs } from "@/components/prefs";
import { useMounted } from "@/components/shared/use-mounted";
import {
  formatBytes,
  formatCount,
  formatDateTime,
  formatPercent,
  formatRate,
  formatShortDateTime,
} from "@/lib/shared/format";
import { computeFleetIssues } from "@/lib/shared/health";

export function OverviewView() {
  const { data, isError, error, refetch, isFetching } = useOverview();
  const { prefs } = usePrefs();
  const mounted = useMounted();

  const derived = React.useMemo(() => {
    if (!data) return null;
    const nodes = data.nodes;
    const online = nodes.filter((n) => n.online);
    const offline = nodes.filter((n) => !n.online);
    const stale = nodes.filter((n) => n.stale);
    let running = 0;
    let totalInst = 0;
    let abnormal = 0;
    let stopped = 0;
    for (const n of nodes) {
      totalInst += n.instances.length;
      for (const i of n.instances) {
        if (i.status === "running") running++;
        else if (i.status === "abnormal") abnormal++;
        else if (i.status === "stopped") stopped++;
      }
    }
    const unknownInst = Math.max(0, totalInst - running - abnormal - stopped);
    const upBps = online.reduce((a, n) => a + n.upBps, 0);
    const downBps = online.reduce((a, n) => a + n.downBps, 0);
    const tcp = online.reduce((a, n) => a + n.tcp, 0);
    const udp = online.reduce((a, n) => a + n.udp, 0);

    const issues = computeFleetIssues(nodes, prefs.thresholds, data.panelVersion, data.generatedAt);
    const critical = issues.filter((i) => i.severity === "critical");
    const warning = issues.filter((i) => i.severity === "warning");

    const trend = data.trend;
    const downSpark = trend.points
      .filter((_, i, arr) => i % Math.max(1, Math.ceil(arr.length / 36)) === 0)
      .map((p) => p.down);
    const topNodes = [...online].sort((a, b) => b.downBps - a.downBps).slice(0, 8);
    const rankItems = trend.rank.slice(0, 6).map((r) => ({
      key: String(r.nodeId),
      label: r.name,
      value: r.downBytes,
      display: formatBytes(r.downBytes),
      sub: `↓ ${formatRate(r.downBps)}`,
      href: `/nodes/${r.nodeId}`,
    }));
    const trendTableRows = trend.points
      .filter((_, i, arr) => i % Math.max(1, Math.ceil(arr.length / 24)) === 0)
      .map((p) => [
        formatDateTime(p.ts),
        `${formatBytes(p.down)}/s`,
        `${formatBytes(p.up)}/s`,
        `${formatCount(p.reporting)} 节点`,
      ]);
    const peakDown = trend.points.reduce((m, p) => (p.down > m ? p.down : m), 0);
    return {
      nodes,
      online,
      offline,
      stale,
      running,
      totalInst,
      abnormal,
      stopped,
      unknownInst,
      upBps,
      downBps,
      tcp,
      udp,
      issues,
      critical,
      warning,
      trend,
      downSpark,
      topNodes,
      rankItems,
      trendTableRows,
      peakDown,
    };
  }, [data, prefs.thresholds]);

  if (!data && !isError) return <PageSkeleton />;
  if (!data && isError) {
    return (
      <>
        <PageHeader title="总览" description="集群健康、实时吞吐和需要关注的问题" />
        <ErrorState message={error instanceof Error ? error.message : "无法加载总览数据"} onRetry={() => refetch()} />
      </>
    );
  }
  if (!data || !derived) return null;

  const {
    nodes,
    online,
    offline,
    stale,
    running,
    totalInst,
    abnormal,
    stopped,
    unknownInst,
    upBps,
    downBps,
    tcp,
    udp,
    issues,
    critical,
    warning,
    trend,
    downSpark,
    topNodes,
    rankItems,
    trendTableRows,
    peakDown,
  } = derived;

  return (
    <>
      <PageHeader
        title="总览"
        description={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>面板 v{data.panelVersion}</span>
            <span className="text-border">·</span>
            <span>面板时间 {mounted ? formatDateTime(data.panelTime) : "—"}</span>
            <span className="text-border">·</span>
            <span>每 30 秒服务端采集一次节点状态</span>
          </span>
        }
        actions={
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <Link href="/nodes" prefetch={false}>
              <Server className="size-3.5" /> 全部节点
            </Link>
          </Button>
        }
      />

      {isError && (
        <WarningsAlert warnings={["本次刷新失败，当前显示的是上一次成功获取的数据"]} className="mb-4" />
      )}
      <WarningsAlert warnings={data.warnings} className="mb-4" />

      {critical.length > 0 && (() => {
        const otherCritical = Math.max(0, critical.length - offline.length);
        return (
          <Link
            href="/nodes?filter=attention"
            prefetch={false}
            className="mb-4 flex items-start gap-3 rounded-xl border border-critical/25 bg-critical/6 px-4 py-3 transition-colors hover:bg-critical/10"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-critical" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium">
                {offline.length > 0
                  ? otherCritical > 0
                    ? `${offline.length} 个节点离线、${otherCritical} 项其他严重问题`
                    : `${offline.length} 个节点离线`
                  : `${critical.length} 项严重问题`}
                {warning.length > 0 ? `，另有 ${warning.length} 项警告` : ""}
              </p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {critical
                  .slice(0, 3)
                  .map((i) => `${i.title}（${i.detail}）`)
                  .join("；")}
              </p>
            </div>
            <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        );
      })()}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="在线节点"
          value={
            <span className="tnum">
              {online.length}
              <span className="ml-1 text-base font-normal text-muted-foreground">/ {nodes.length}</span>
            </span>
          }
          sub={
            offline.length === 0
              ? `${nodes.length} 个节点均在线${stale.length ? ` · ${stale.length} 个上报延迟` : ""}`
              : `${offline.length} 个离线${stale.length ? ` · ${stale.length} 个上报延迟` : ""}`
          }
          icon={<Server />}
          tone={offline.length > 0 ? "critical" : stale.length > 0 ? "warning" : "good"}
        />
        <StatTile
          label="运行实例"
          value={
            <span className="tnum">
              {running}
              <span className="ml-1 text-base font-normal text-muted-foreground">/ {totalInst}</span>
            </span>
          }
          sub={`异常 ${abnormal} · 停止 ${stopped}${unknownInst ? ` · 未知 ${unknownInst}` : ""}`}
          icon={<Waypoints />}
          tone={abnormal > 0 ? "critical" : stopped > 0 || unknownInst > 0 ? "warning" : "good"}
        />
        <StatTile
          label="当前全网吞吐"
          value={<span className="tnum">↓ {formatRate(downBps)}</span>}
          sub={
            <span className="tnum">
              ↑ {formatRate(upBps)} · TCP {formatCount(tcp)} · UDP {formatCount(udp)}
            </span>
          }
          icon={<Activity />}
          title="近 24 小时下行趋势"
          footer={<Sparkline values={downSpark} className="mt-0.5" />}
        />
        <StatTile
          label="近 1 小时访问"
          value={<span className="tnum">{data.accessHour ? formatBytes(data.accessHour.down) : "—"}</span>}
          sub={
            data.accessHour ? (
              <span className="tnum">
                下行 · 上行 {formatBytes(data.accessHour.up)} · {formatCount(data.accessHour.total)} 条连接
              </span>
            ) : (
              "访问记录汇总暂不可用"
            )
          }
          icon={<Globe />}
          tone={data.accessHour?.stale ? "warning" : "neutral"}
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <ChartFrame
          className="xl:col-span-2"
          title="全网吞吐趋势 · 近 24 小时"
          description={
            <span>
              按 {trend.levelSec >= 3600 ? "1 小时" : `${Math.round(trend.levelSec / 60)} 分钟`} 粒度聚合{" "}
              {trend.nodesReporting} 个节点上报的网络速率
              {trend.stale ? " · 当前为缓存数据" : ""}
            </span>
          }
          actions={
            <span className="hidden text-[11px] text-muted-foreground sm:inline">
              峰值 ↓ {formatRate(peakDown)}
            </span>
          }
          chart={<TrafficChart points={trend.points} height={230} />}
          table={
            <SimpleTable columns={["时间", "下行", "上行", "上报"]} rows={trendTableRows} />
          }
        />
        <IssuesPanel issues={issues} limit={5} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="gap-0 xl:col-span-2">
          <CardHeader className="gap-1 pb-3">
            <CardTitle className="text-sm font-medium">节点速览</CardTitle>
            <CardDescription className="text-xs">按当前下行速率排序 · 点击行进入节点详情</CardDescription>
            <CardAction>
              <Link
                href="/nodes"
                prefetch={false}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                全部 {nodes.length} 个 <ArrowRight className="size-3" />
              </Link>
            </CardAction>
          </CardHeader>
          <CardContent className="px-0">
            <NodesTable
              nodes={topNodes}
              thresholds={prefs.thresholds}
              panelVersion={data.panelVersion}
              now={data.generatedAt}
              compact
            />
          </CardContent>
        </Card>

        <Card className="gap-4">
          <CardHeader className="gap-1">
            <CardTitle className="text-sm font-medium">近 24 小时流量 Top 节点</CardTitle>
            <CardDescription className="text-xs">节点上报的 recv/sent 增量合计</CardDescription>
            <CardAction>
              <ArrowUpRight className="size-4 text-muted-foreground/60" aria-hidden />
            </CardAction>
          </CardHeader>
          <CardContent>
            <RankBars items={rankItems} emptyText="历史指标不足，暂时没有排行" />
            <p className="mt-4 border-t border-border/70 pt-3 text-[11px] leading-relaxed text-muted-foreground">
              趋势与排行来自面板 <code className="font-mono">node.metrics</code> 历史指标；节点状态来自{" "}
              <code className="font-mono">system.status</code> 实时上报。
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Cable className="size-3" /> 采集周期 30 秒
        </span>
        <span>在线 {formatPercent((online.length / Math.max(1, nodes.length)) * 100, 1)}</span>
        {data.panelHost && (
          <span className="tnum">
            面板本机 CPU {formatPercent(data.panelHost.cpu, 0)} · 内存{" "}
            {formatPercent((data.panelHost.memUsed / Math.max(1, data.panelHost.memTotal)) * 100, 0)} · 上报于{" "}
            {formatShortDateTime(data.panelHost.reportAt)}
          </span>
        )}
        {isFetching && <span className="text-muted-foreground/70">刷新中…</span>}
      </div>
    </>
  );
}
