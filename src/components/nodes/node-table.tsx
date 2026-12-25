"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, TriangleAlert } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Meter } from "@/components/shared/meter";
import { RelativeTime } from "@/components/shared/relative-time";
import { InstanceStatusBadge, NodeStatusBadge } from "@/components/shared/status-badge";
import { formatAgo, formatCount, formatDateTime, formatPercent, formatRate, percentOf } from "@/lib/shared/format";
import type { NodeDTO } from "@/lib/shared/dto";
import type { Issue, Thresholds } from "@/lib/shared/health";
import { computeNodeIssues } from "@/lib/shared/health";
import { cn } from "@/lib/utils";

export const NodesTable = React.memo(function NodesTable({
  nodes,
  thresholds,
  panelVersion,
  now,
  issuesByNode,
  compact = false,
  emptyText = "没有符合条件的节点",
}: {
  nodes: NodeDTO[];
  thresholds: Thresholds;
  panelVersion: string;
  now: number;
  issuesByNode?: Map<number, Issue[]>;
  compact?: boolean;
  emptyText?: string;
}) {
  const router = useRouter();

  if (nodes.length === 0) {
    return <div className="px-4 py-10 text-center text-xs text-muted-foreground">{emptyText}</div>;
  }

  return (
    <div className="overflow-x-auto">
      <Table className={compact ? "min-w-0 sm:min-w-[470px]" : "min-w-[860px]"}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4 text-xs font-medium text-muted-foreground">节点</TableHead>
            <TableHead className="text-xs font-medium text-muted-foreground">状态</TableHead>
            {!compact && <TableHead className="text-xs font-medium text-muted-foreground">实例</TableHead>}
            <TableHead className={compact ? "hidden w-[112px] text-xs font-medium text-muted-foreground sm:table-cell" : "w-[112px] text-xs font-medium text-muted-foreground"}>CPU</TableHead>
            <TableHead className={compact ? "hidden w-[112px] text-xs font-medium text-muted-foreground sm:table-cell" : "w-[112px] text-xs font-medium text-muted-foreground"}>内存</TableHead>
            {!compact && <TableHead className="w-[112px] text-xs font-medium text-muted-foreground">磁盘</TableHead>}
            <TableHead className={cn("text-right text-xs font-medium text-muted-foreground", compact && "pr-4")}>
              下行 / 上行
            </TableHead>
            {!compact && <TableHead className="text-right text-xs font-medium text-muted-foreground">连接</TableHead>}
            {!compact && <TableHead className="pr-4 text-right text-xs font-medium text-muted-foreground">最后上报</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {nodes.map((n) => {
            const issues = issuesByNode?.get(n.id) ?? computeNodeIssues(n, thresholds, panelVersion, now);
            const warnCount = issues.filter((i) => i.severity !== "info").length;
            const memPct = percentOf(n.memUsed, n.memTotal);
            const diskPct = percentOf(n.diskUsed, n.diskTotal);
            const running = n.instances.filter((i) => i.status === "running").length;
            const totalInst = n.instances.length;
            const hasProblem = n.instances.some((i) => i.status !== "running");
            return (
              <TableRow
                key={n.id}
                onClick={() => router.push(`/nodes/${n.id}`)}
                className="group cursor-pointer"
              >
                <TableCell className="pl-4">
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/nodes/${n.id}`}
                        prefetch={false}
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-1.5 text-[13px] font-medium text-foreground hover:underline"
                      >
                        <span className="truncate">{n.name}</span>
                        <span className="text-[11px] font-normal text-muted-foreground tnum">#{n.id}</span>
                      </Link>
                      {(n.remark || n.groups.length > 0) && (
                        <p className="truncate text-[11px] text-muted-foreground">
                          {[n.groups.map((g) => g.name).join(" · "), n.remark].filter(Boolean).join(" · ")}
                        </p>
                      )}
                    </div>
                    {warnCount > 0 && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                            <TriangleAlert className="size-2.5 text-warning" />
                            {warnCount}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="max-w-xs">
                          {issues
                            .filter((i) => i.severity !== "info")
                            .map((i) => i.title)
                            .join("；")}
                        </TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <NodeStatusBadge online={n.online} stale={n.stale} size="sm" />
                </TableCell>
                {!compact && (
                  <TableCell>
                    {totalInst === 0 ? (
                      <span className="text-xs text-muted-foreground">无实例</span>
                    ) : !n.online ? (
                      <span className="text-xs text-muted-foreground">{totalInst} 个 · 未知</span>
                    ) : hasProblem ? (
                      <span className="inline-flex items-center gap-1.5 text-xs">
                        {n.instances.map((i) => (
                          <InstanceStatusBadge key={i.id} status={i.status} size="sm" />
                        ))}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tnum">
                        <span className="size-1.5 rounded-full bg-good" aria-hidden />
                        {running}/{totalInst} 运行
                      </span>
                    )}
                  </TableCell>
                )}
                <TableCell className={compact ? "hidden sm:table-cell" : undefined}>
                  <Meter pct={n.cpu} thresholds={thresholds} kind="cpu" label={`${n.name} CPU`} width="w-14" />
                </TableCell>
                <TableCell className={compact ? "hidden sm:table-cell" : undefined}>
                  <Meter pct={memPct} thresholds={thresholds} kind="mem" label={`${n.name} 内存`} width="w-14" />
                </TableCell>
                {!compact && (
                  <TableCell>
                    <Meter pct={diskPct} thresholds={thresholds} kind="disk" label={`${n.name} 磁盘`} width="w-14" />
                  </TableCell>
                )}
                <TableCell className={cn("text-right text-xs whitespace-nowrap tnum", compact && "pr-4")}>
                  {n.online ? (
                    <span
                      className={cn(
                        compact && "inline-flex flex-col items-end leading-tight sm:flex-row sm:items-baseline sm:gap-1.5",
                      )}
                    >
                      <span className="text-foreground">{formatRate(n.downBps)}</span>
                      <span className={cn("text-muted-foreground", compact ? "text-[11px] sm:text-xs" : "ml-1.5")}>
                        {formatRate(n.upBps)}
                      </span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                {!compact && (
                  <TableCell className="text-right text-xs whitespace-nowrap tnum">
                    {n.online ? (
                      <>
                        <span className="text-foreground">{formatCount(n.tcp)}</span>
                        <span className="ml-1.5 text-muted-foreground">/ {formatCount(n.udp)}</span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                )}
                {!compact && (
                  <TableCell className="pr-4 text-right text-xs whitespace-nowrap tnum">
                    <RelativeTime
                      ts={n.reportAt ?? n.lastSeenAt}
                      fallback="从未"
                      className={cn(n.online ? "text-muted-foreground" : "font-medium text-critical")}
                    />
                    <ChevronRight className="ml-1 inline size-3.5 text-muted-foreground/40 transition-transform group-hover:translate-x-0.5 group-hover:text-muted-foreground" />
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
});

export function NodeFacts({ node, now }: { node: NodeDTO; now: number }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3">
      <div>
        <dt className="text-muted-foreground">最后上报</dt>
        <dd className="tnum">{node.reportAt ? formatDateTime(node.reportAt) : "—"}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">最后在线</dt>
        <dd className="tnum">{formatAgo(node.lastSeenAt, now)}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">CPU / 内存 / 磁盘</dt>
        <dd className="tnum">
          {formatPercent(node.cpu, 0)} · {formatPercent(percentOf(node.memUsed, node.memTotal), 0)} ·{" "}
          {formatPercent(percentOf(node.diskUsed, node.diskTotal), 0)}
        </dd>
      </div>
    </dl>
  );
}
