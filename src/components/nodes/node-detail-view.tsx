"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Cpu,
  Globe,
  HardDrive,
  MemoryStick,
  Network,
  Server,
  Waypoints,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { PageHeader, PageSkeleton, ErrorState, WarningsAlert, EmptyState } from "@/components/shared/states";
import { StatTile } from "@/components/shared/stat-tile";
import { Meter } from "@/components/shared/meter";
import { InstanceStatusBadge, NodeStatusBadge } from "@/components/shared/status-badge";
import { Segmented } from "@/components/shared/segmented";
import { IssuesPanel } from "@/components/overview/issues-panel";
import { NodeMetricCharts } from "@/components/charts/node-metrics-charts";
import { useNodeDetail } from "@/lib/client/hooks";
import { usePrefs } from "@/components/prefs";
import { useNow } from "@/components/shared/use-mounted";
import {
  formatAgo,
  formatBytes,
  formatCount,
  formatDateTime,
  formatPercent,
  formatRate,
  formatUptime,
  percentOf,
} from "@/lib/shared/format";
import { computeNodeIssues, type Issue } from "@/lib/shared/health";
import type { RangeKey } from "@/lib/shared/dto";

const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: "1h", label: "1 小时" },
  { value: "6h", label: "6 小时" },
  { value: "24h", label: "24 小时" },
  { value: "7d", label: "7 天" },
];

export function NodeDetailView({ id }: { id: number }) {
  const router = useRouter();
  const [range, setRange] = React.useState<RangeKey>("6h");
  const { data, isError, error, refetch, isFetching } = useNodeDetail(id, range);
  const { prefs } = usePrefs();
  const now = useNow();

  if (!data && !isError) return <PageSkeleton rows={2} />;
  if (!data && isError) {
    return (
      <>
        <PageHeader title={`节点 #${id}`} />
        <ErrorState
          title="无法加载节点详情"
          message={error instanceof Error ? error.message : "节点不存在或 MCP 暂不可达"}
          onRetry={() => refetch()}
        />
        <div className="mt-4">
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <Link href="/nodes" prefetch={false}>
              <ArrowLeft className="size-3.5" /> 返回节点列表
            </Link>
          </Button>
        </div>
      </>
    );
  }
  if (!data) return null;

  const { node } = data;
  const clock = now || data.generatedAt;
  const issues = computeNodeIssues(node, prefs.thresholds, data.panelVersion ?? "", clock);
  const memPct = percentOf(node.memUsed, node.memTotal);
  const diskPct = percentOf(node.diskUsed, node.diskTotal);
  const confName = new Map(data.confs.map((c) => [c.id, c.name]));
  const hasAccessMapping = node.sogaNodeIds.length > 0;
  const accessHref = `/access?range=1h&node=${node.id}`;

  const issueTone = (pct: number | null, warn: number, crit: number): "critical" | "warning" | "neutral" => {
    if (pct == null) return "neutral";
    if (pct >= crit) return "critical";
    if (pct >= warn) return "warning";
    return "neutral";
  };

  const offlineIssue: Issue | null = !node.online
    ? {
        id: `${node.id}:offline`,
        kind: "offline",
        severity: "critical",
        nodeId: node.id,
        nodeName: node.name,
        title: `${node.name} 当前离线`,
        detail: node.lastSeenAt
          ? `最后在线于 ${formatDateTime(node.lastSeenAt)}（${formatAgo(node.lastSeenAt, clock)}）；当前显示的是最后一次上报的数据，离线期间的状态无法采集。`
          : "面板没有该节点的上报记录。",
      }
    : null;

  return (
    <>
      <div className="mb-3">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => router.push("/nodes")}
          className="-ml-2 h-7 gap-1 px-2 text-xs text-muted-foreground"
        >
          <ArrowLeft className="size-3.5" /> 节点列表
        </Button>
      </div>

      <PageHeader
        title={node.name}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="tnum">#{node.id}</span>
            {node.groups.length > 0 && (
              <>
                <span className="text-border">·</span>
                <span>{node.groups.map((g) => g.name).join(" / ")}</span>
              </>
            )}
            {node.remark && (
              <>
                <span className="text-border">·</span>
                <span>{node.remark}</span>
              </>
            )}
            {node.sogaNodeIds.length > 0 ? (
              <>
                <span className="text-border">·</span>
                <span className="tnum">soga node_id {node.sogaNodeIds.join(", ")}</span>
              </>
            ) : (
              <>
                <span className="text-border">·</span>
                <span>未映射 soga node_id</span>
              </>
            )}
            <span className="text-border">·</span>
            <NodeStatusBadge online={node.online} stale={node.stale} size="sm" />
          </span>
        }
        actions={
          hasAccessMapping ? (
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link href={accessHref} prefetch={false}>
                <Globe className="size-3.5" /> 查看访问明细
              </Link>
            </Button>
          ) : undefined
        }
      />

      {isError && <WarningsAlert warnings={["本次刷新失败，当前显示上一次成功获取的数据"]} className="mb-4" />}
      <WarningsAlert warnings={data.warnings} className="mb-4" />

      {offlineIssue && (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-critical/25 bg-critical/6 px-4 py-3">
          <WifiOff className="mt-0.5 size-4 shrink-0 text-critical" aria-hidden />
          <div className="min-w-0">
            <p className="text-[13px] font-medium">节点离线</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{offlineIssue.detail}</p>
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="CPU 使用率"
          value={<span className="tnum">{formatPercent(node.cpu, 1)}</span>}
          sub={
            node.loads.length > 0 ? (
              <span className="tnum">负载 {node.loads.map((l) => l.toFixed(2)).join(" / ")}</span>
            ) : (
              "无负载数据"
            )
          }
          icon={<Cpu />}
          tone={node.online ? issueTone(node.cpu, prefs.thresholds.cpuWarn, prefs.thresholds.cpuCrit) : "neutral"}
        />
        <StatTile
          label="内存"
          value={<span className="tnum">{formatPercent(memPct, 1)}</span>}
          sub={
            <span className="tnum">
              {formatBytes(node.memUsed)} / {formatBytes(node.memTotal)}
              {node.swapTotal ? ` · Swap ${formatBytes(node.swapUsed ?? 0)}` : ""}
            </span>
          }
          icon={<MemoryStick />}
          tone={node.online ? issueTone(memPct, prefs.thresholds.memWarn, prefs.thresholds.memCrit) : "neutral"}
        />
        <StatTile
          label="磁盘"
          value={<span className="tnum">{formatPercent(diskPct, 1)}</span>}
          sub={
            <span className="tnum">
              {formatBytes(node.diskUsed)} / {formatBytes(node.diskTotal)}
            </span>
          }
          icon={<HardDrive />}
          tone={node.online ? issueTone(diskPct, prefs.thresholds.diskWarn, prefs.thresholds.diskCrit) : "neutral"}
        />
        <StatTile
          label="网络吞吐"
          value={<span className="tnum">↓ {formatRate(node.downBps)}</span>}
          sub={
            <span className="tnum">
              ↑ {formatRate(node.upBps)} · TCP {formatCount(node.tcp)} · UDP {formatCount(node.udp)}
            </span>
          }
          icon={<Network />}
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          <Card className="gap-4">
            <CardHeader className="gap-1">
              <CardTitle className="flex items-center gap-2 text-sm font-medium">
                <Waypoints className="size-4 text-muted-foreground" /> 实例
                <Badge variant="secondary" className="h-5 px-1.5 text-[11px] tnum">
                  {node.instances.length}
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">
                实例名称、soga node_id 与配置引用来自 instance.list；运行状态与资源占用来自最近一次上报。
              </CardDescription>
            </CardHeader>
            <CardContent className="px-0">
              {node.instances.length === 0 ? (
                <EmptyState title="该节点没有登记实例" description="面板的实例列表为空，或本次读取实例失败。" />
              ) : (
                <div className="overflow-x-auto">
                  <Table className="min-w-[700px]">
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="pl-4 text-xs font-medium text-muted-foreground">实例</TableHead>
                        <TableHead className="text-xs font-medium text-muted-foreground">状态</TableHead>
                        <TableHead className="text-xs font-medium text-muted-foreground">资源</TableHead>
                        <TableHead className="text-right text-xs font-medium text-muted-foreground">TCP / UDP</TableHead>
                        <TableHead className="text-right text-xs font-medium text-muted-foreground">下行 / 上行</TableHead>
                        <TableHead className="pr-4 text-xs font-medium text-muted-foreground">soga node_id · 配置</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {node.instances.map((inst) => (
                        <TableRow key={inst.id}>
                          <TableCell className="pl-4">
                            <div className="text-[13px] font-medium">{inst.name}</div>
                            <div className="text-[11px] text-muted-foreground tnum">
                              #{inst.id} · {inst.version || "版本未知"}
                              {inst.guard ? " · 进程守护" : ""}
                              {inst.autoUpdate ? " · 自动更新" : ""}
                            </div>
                          </TableCell>
                          <TableCell>
                            <InstanceStatusBadge status={inst.status} size="sm" />
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <Meter pct={inst.cpu} thresholds={prefs.thresholds} width="w-12" label={`${inst.name} CPU`} />
                              <span className="text-[11px] text-muted-foreground tnum">{formatBytes(inst.mem)}</span>
                            </div>
                          </TableCell>
                          <TableCell className="text-right text-xs whitespace-nowrap tnum">
                            {formatCount(inst.tcp)} <span className="text-muted-foreground">/ {formatCount(inst.udp)}</span>
                          </TableCell>
                          <TableCell className="text-right text-xs whitespace-nowrap tnum">
                            {formatRate(inst.downBps)} <span className="text-muted-foreground">/ {formatRate(inst.upBps)}</span>
                          </TableCell>
                          <TableCell className="pr-4 text-xs">
                            <div className="flex flex-wrap items-center gap-1">
                              {inst.sogaNodeIds.length > 0 ? (
                                inst.sogaNodeIds.map((sid) => (
                                  <Badge key={sid} variant="outline" className="h-5 px-1.5 font-mono text-[10px] font-normal tnum">
                                    soga#{sid}
                                  </Badge>
                                ))
                              ) : (
                                <span className="text-muted-foreground">未配置</span>
                              )}
                              {inst.confIds.length > 0 && (
                                <span className="text-[11px] text-muted-foreground">
                                  · {inst.confIds.map((cid) => confName.get(cid) ?? `配置 #${cid}`).join("、")}
                                </span>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid content-start gap-4">
          <IssuesPanel
            issues={issues}
            limit={8}
            title="该节点提醒"
            viewAllHref={`/nodes/${node.id}`}
            emptyText="该节点没有离线、异常或越过阈值的问题"
            emptyHint="CPU、内存、磁盘与实例状态均在阈值内"
          />
        </div>
      </div>

      <div className="mt-4">
        <Card className="gap-3">
          <CardHeader className="gap-1">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              <Server className="size-4 text-muted-foreground" /> 节点信息
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-xs sm:grid-cols-4">
              <div>
                <dt className="text-muted-foreground">客户端版本</dt>
                <dd className="mt-0.5 tnum">{node.clientVersion || "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">面板版本</dt>
                <dd className="mt-0.5 tnum">{data.panelVersion ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">最后上报</dt>
                <dd className="mt-0.5 tnum" title={node.reportAt ? formatDateTime(node.reportAt) : undefined}>
                  {node.reportAt ? formatAgo(node.reportAt, clock) : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">最后在线</dt>
                <dd className="mt-0.5 tnum" title={node.lastSeenAt ? formatDateTime(node.lastSeenAt) : undefined}>
                  {formatAgo(node.lastSeenAt, clock)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">运行时长</dt>
                <dd className="mt-0.5 tnum">{node.uptime != null ? formatUptime(node.uptime) : "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">检查间隔</dt>
                <dd className="mt-0.5 tnum">{node.checkInterval ? `${node.checkInterval} 秒` : "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">节点分组</dt>
                <dd className="mt-0.5 truncate">
                  {node.groups.length ? node.groups.map((g) => g.name).join(" / ") : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">授权状态</dt>
                <dd className="mt-0.5">
                  {node.overLimit ? (
                    <Badge variant="destructive" className="h-5 px-1.5 text-[10px] font-medium">超出授权</Badge>
                  ) : (
                    <span className="text-muted-foreground">正常</span>
                  )}
                </dd>
              </div>
            </dl>
            {node.errorMsg && (
              <div className="mt-3 rounded-lg border border-warning/40 bg-warning/8 px-3 py-2 text-xs">
                <span className="font-medium">客户端错误：</span>
                <span className="break-words text-muted-foreground">{node.errorMsg}</span>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-medium">历史指标</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              来自 <code className="font-mono">node.metrics</code>
              {data.metrics.levelSec
                ? ` · 聚合粒度 ${data.metrics.levelSec >= 3600 ? `${data.metrics.levelSec / 3600} 小时` : `${Math.round(data.metrics.levelSec / 60)} 分钟`}`
                : ""}
              {isFetching ? " · 刷新中…" : ""}
            </p>
          </div>
          <Segmented value={range} options={RANGE_OPTIONS} onChange={setRange} ariaLabel="历史指标时间范围" />
        </div>
        <NodeMetricCharts points={data.metrics.points} range={range} thresholds={prefs.thresholds} />
      </div>

      <div className="mt-4">
        <Card className="gap-3">
          <CardHeader className="gap-1">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              <Globe className="size-4 text-muted-foreground" /> 该节点近 1 小时访问
            </CardTitle>
            <CardDescription className="text-xs">
              {hasAccessMapping
                ? `按 soga node_id ${node.sogaNodeIds.join(", ")} 过滤访问日志，汇总数字为完整匹配集合。`
                : "该节点没有 soga node_id 映射，无法用节点维度筛选访问日志。"}
            </CardDescription>
            {hasAccessMapping && (
              <CardAction>
                <Button asChild variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground">
                  <Link href={accessHref} prefetch={false}>
                    打开访问分析 <ArrowRight className="size-3.5" />
                  </Link>
                </Button>
              </CardAction>
            )}
          </CardHeader>
          <CardContent>
            {!hasAccessMapping ? (
              <EmptyState
                title="没有可用的 soga node_id"
                description="访问日志的 node_id 来自实例配置里的 node_id / nodes；该节点的实例没有配置它们。"
                className="py-6"
              />
            ) : data.accessHour ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div>
                  <p className="text-xs text-muted-foreground">连接数</p>
                  <p className="mt-1 text-lg font-semibold tnum">{formatCount(data.accessHour.total)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">下行</p>
                  <p className="mt-1 text-lg font-semibold tnum">{formatBytes(data.accessHour.down)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">上行</p>
                  <p className="mt-1 text-lg font-semibold tnum">{formatBytes(data.accessHour.up)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">总流量</p>
                  <p className="mt-1 text-lg font-semibold tnum">
                    {formatBytes(data.accessHour.up + data.accessHour.down)}
                  </p>
                </div>
              </div>
            ) : (
              <p className="py-2 text-xs text-muted-foreground">近 1 小时访问汇总暂时取不到（MCP 正忙或该节点暂无访问记录）。</p>
            )}
          </CardContent>
        </Card>
      </div>

      <p className="mt-4 px-1 text-[11px] leading-relaxed text-muted-foreground">
        面板节点 ID 用于 <code className="font-mono">node.*</code> 工具；访问日志的 <code className="font-mono">node_id</code>{" "}
        是 soga 实例的内部 node_id，两者通过实例配置里的 <code className="font-mono">node_id=</code> 映射。
      </p>
    </>
  );
}
