"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, RotateCcw, Search, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ErrorState, PageHeader, PageSkeleton, WarningsAlert } from "@/components/shared/states";
import { NodesTable } from "@/components/nodes/node-table";
import { useNodes } from "@/lib/client/hooks";
import { usePrefs } from "@/components/prefs";
import { computeNodeIssues, type Issue } from "@/lib/shared/health";
import { percentOf } from "@/lib/shared/format";

type StatusFilter = "all" | "online" | "offline" | "attention";
type SortKey = "default" | "name" | "cpu" | "mem" | "disk" | "down" | "report";

export function NodesView() {
  const sp = useSearchParams();
  const urlFilter: StatusFilter = sp.get("filter") === "attention" ? "attention" : "all";
  const { data, isError, error, refetch } = useNodes();
  const { prefs } = usePrefs();
  const [q, setQ] = React.useState("");
  const [statusState, setStatusState] = React.useState<{ base: StatusFilter; value: StatusFilter }>({
    base: urlFilter,
    value: urlFilter,
  });
  const status = statusState.base === urlFilter ? statusState.value : urlFilter;
  const setStatus = React.useCallback(
    (next: StatusFilter) => setStatusState({ base: urlFilter, value: next }),
    [urlFilter],
  );
  const [sort, setSort] = React.useState<SortKey>("default");
  const clock = data?.generatedAt || 0;

  const { issuesByNode, onlineCount, attentionCount } = React.useMemo(() => {
    const map = new Map<number, Issue[]>();
    let online = 0;
    let attention = 0;
    if (data) {
      for (const n of data.nodes) {
        if (n.online) online++;
        const issues = computeNodeIssues(n, prefs.thresholds, data.panelVersion, clock);
        map.set(n.id, issues);
        if (issues.some((i) => i.severity !== "info")) attention++;
      }
    }
    return { issuesByNode: map, onlineCount: online, attentionCount: attention };
  }, [data, prefs.thresholds, clock]);

  const rows = React.useMemo(() => {
    if (!data) return [];
    const needle = q.trim().toLowerCase();
    const list = data.nodes
      .map((n) => ({
        node: n,
        issues: issuesByNode.get(n.id) ?? [],
      }))
      .filter(({ node, issues }) => {
        if (needle) {
          const hay = `${node.name} ${node.id} ${node.remark} ${node.groups.map((g) => g.name).join(" ")}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        if (status === "online") return node.online;
        if (status === "offline") return !node.online;
        if (status === "attention") return issues.some((i) => i.severity !== "info");
        return true;
      });

    const warnCount = (issues: { severity: string }[]) => issues.filter((i) => i.severity !== "info").length;
    const sorted = [...list];
    switch (sort) {
      case "name":
        sorted.sort((a, b) => a.node.name.localeCompare(b.node.name));
        break;
      case "cpu":
        sorted.sort((a, b) => (b.node.cpu ?? -1) - (a.node.cpu ?? -1));
        break;
      case "mem":
        sorted.sort(
          (a, b) =>
            (percentOf(b.node.memUsed, b.node.memTotal) ?? -1) - (percentOf(a.node.memUsed, a.node.memTotal) ?? -1),
        );
        break;
      case "disk":
        sorted.sort(
          (a, b) =>
            (percentOf(b.node.diskUsed, b.node.diskTotal) ?? -1) - (percentOf(a.node.diskUsed, a.node.diskTotal) ?? -1),
        );
        break;
      case "down":
        sorted.sort((a, b) => b.node.downBps - a.node.downBps);
        break;
      case "report":
        sorted.sort((a, b) => (a.node.reportAt ?? a.node.lastSeenAt) - (b.node.reportAt ?? b.node.lastSeenAt));
        break;
      default:
        sorted.sort((a, b) => {
          const off = Number(a.node.online) - Number(b.node.online);
          if (off !== 0) return off;
          const w = warnCount(b.issues) - warnCount(a.issues);
          if (w !== 0) return w;
          return a.node.name.localeCompare(b.node.name);
        });
    }
    return sorted.map((x) => x.node);
  }, [data, q, status, sort, issuesByNode]);

  if (!data && !isError) return <PageSkeleton rows={2} />;
  if (!data && isError) {
    return (
      <>
        <PageHeader title="节点" description="节点与实例的实时状态" />
        <ErrorState message={error instanceof Error ? error.message : "无法加载节点数据"} onRetry={() => refetch()} />
      </>
    );
  }
  if (!data) return null;

  const total = data.nodes.length;
  const online = onlineCount;
  const attention = attentionCount;
  const filtersActive = q.trim() !== "" || status !== "all" || sort !== "default";

  return (
    <>
      <PageHeader
        title="节点"
        description={`共 ${total} 个节点 · ${online} 在线 · ${total - online} 离线 · ${attention} 个需要关注`}
        actions={
          attention > 0 && status !== "attention" ? (
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setStatus("attention")}>
              <TriangleAlert className="size-3.5 text-warning" /> 只看需要关注
            </Button>
          ) : undefined
        }
      />
      {isError && <WarningsAlert warnings={["本次刷新失败，当前显示上一次成功获取的数据"]} className="mb-4" />}
      <WarningsAlert warnings={data.warnings} className="mb-4" />

      <Card className="gap-0">
        <CardHeader className="gap-3 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[180px] max-w-xs flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索节点名、备注、分组…"
                aria-label="搜索节点"
                className="h-8 pl-8 text-xs"
              />
            </div>
            <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
              <SelectTrigger size="sm" className="w-[128px] text-xs" aria-label="状态筛选">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">全部状态</SelectItem>
                <SelectItem value="online" className="text-xs">在线</SelectItem>
                <SelectItem value="offline" className="text-xs">离线</SelectItem>
                <SelectItem value="attention" className="text-xs">需要关注</SelectItem>
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
              <SelectTrigger size="sm" className="w-[152px] text-xs" aria-label="排序方式">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="default" className="text-xs">默认（异常优先）</SelectItem>
                <SelectItem value="name" className="text-xs">按名称</SelectItem>
                <SelectItem value="down" className="text-xs">按下行速率</SelectItem>
                <SelectItem value="cpu" className="text-xs">按 CPU</SelectItem>
                <SelectItem value="mem" className="text-xs">按内存使用率</SelectItem>
                <SelectItem value="disk" className="text-xs">按磁盘使用率</SelectItem>
                <SelectItem value="report" className="text-xs">按最后上报</SelectItem>
              </SelectContent>
            </Select>
            {filtersActive && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 gap-1 px-2 text-xs text-muted-foreground"
                onClick={() => {
                  setQ("");
                  setStatus("all");
                  setSort("default");
                }}
              >
                <RotateCcw className="size-3.5" /> 重置
              </Button>
            )}
            <div className="ml-auto text-xs text-muted-foreground tnum">
              显示 {rows.length} / {total}
            </div>
          </div>
        </CardHeader>
        <CardContent className="px-0">
          <NodesTable
            nodes={rows}
            thresholds={prefs.thresholds}
            panelVersion={data.panelVersion}
            now={clock}
            issuesByNode={issuesByNode}
            emptyText={
              status === "attention" && !q.trim()
                ? "当前没有离线、异常或越过阈值的节点"
                : "没有符合筛选条件的节点，试试重置筛选"
            }
          />
        </CardContent>
      </Card>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground">
        <span>
          阈值：CPU {prefs.thresholds.cpuWarn}/{prefs.thresholds.cpuCrit}% · 内存 {prefs.thresholds.memWarn}/
          {prefs.thresholds.memCrit}% · 磁盘 {prefs.thresholds.diskWarn}/{prefs.thresholds.diskCrit}%
        </span>
        <Link href="/settings" prefetch={false} className="inline-flex items-center gap-1 hover:text-foreground">
          调整阈值与刷新间隔 <ArrowRight className="size-3" />
        </Link>
      </div>
    </>
  );
}
