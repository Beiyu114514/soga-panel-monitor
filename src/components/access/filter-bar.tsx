"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Segmented } from "@/components/shared/segmented";
import type { AccessRangeKey, HostMode } from "@/lib/shared/dto";
import { cn } from "@/lib/utils";

const RANGES: { value: AccessRangeKey; label: string }[] = [
  { value: "15m", label: "15 分钟" },
  { value: "1h", label: "1 小时" },
  { value: "6h", label: "6 小时" },
  { value: "24h", label: "24 小时" },
  { value: "3d", label: "3 天（历史库）" },
];

const MODES: { value: HostMode; label: string }[] = [
  { value: "contains", label: "包含" },
  { value: "suffix", label: "域名后缀" },
  { value: "exact", label: "完全匹配" },
];

function bytesToMiB(v: string): string {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return "";
  return String(Math.round((n / 1048576) * 100) / 100);
}

function mibToBytes(v: string): string | null {
  const n = Number(v.trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return String(Math.max(1, Math.round(n * 1048576)));
}

export type AccessFilters = {
  range: AccessRangeKey;
  node: string;
  host: string;
  mode: HostMode;
  network: string;
  port: string;
  user: string;
  ip: string;
  minDown: string;
  sort: string;
  desc: boolean;
  size: number;
  page: number;
};

export function AccessFilterBar({
  initial,
  nodes,
  summary,
}: {
  initial: AccessFilters;
  nodes: { nodeId: number; name: string; sogaNodeIds: number[] }[];
  summary?: React.ReactNode;
}) {
  const router = useRouter();
  const sp = useSearchParams();
  const apply = React.useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      const next = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v == null || v === "") next.delete(k);
        else next.set(k, v);
      }
      if (resetPage) next.delete("page");
      router.replace(`/access?${next.toString()}`, { scroll: false });
    },
    [router, sp],
  );

  const activeCount = ["node", "host", "network", "port", "user", "ip", "minDown"].filter((k) =>
    sp.get(k),
  ).length;

  const submitText = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const text = (key: string) => String(fd.get(key) ?? "").trim();
    apply({
      host: text("host") || null,
      port: text("port") || null,
      user: text("user") || null,
      ip: text("ip") || null,
      minDown: mibToBytes(text("minDown")),
    });
  };

  return (
    <div className="grid gap-3 rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          value={initial.range}
          options={RANGES}
          onChange={(v) => apply({ range: v === "1h" ? null : v })}
          ariaLabel="时间范围"
        />

        <Select
          value={initial.node || "all"}
          onValueChange={(v) => apply({ node: v === "all" ? null : v })}
        >
          <SelectTrigger size="sm" className="w-[150px] text-xs" aria-label="节点">
            <SelectValue placeholder="全部节点" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部节点</SelectItem>
            {nodes.map((n) => (
              <SelectItem key={n.nodeId} value={String(n.nodeId)} className="text-xs">
                {n.name}
                <span className="ml-1.5 text-muted-foreground">#{n.nodeId}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={initial.network || "all"}
          onValueChange={(v) => apply({ network: v === "all" ? null : v })}
        >
          <SelectTrigger size="sm" className="w-[110px] text-xs" aria-label="协议">
            <SelectValue placeholder="协议" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部协议</SelectItem>
            <SelectItem value="tcp">TCP</SelectItem>
            <SelectItem value="udp">UDP</SelectItem>
          </SelectContent>
        </Select>

        <Select value={initial.sort} onValueChange={(v) => apply({ sort: v === "start_time" ? null : v })}>
          <SelectTrigger size="sm" className="w-[128px] text-xs" aria-label="排序">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="start_time">按开始时间</SelectItem>
            <SelectItem value="down">按下行流量</SelectItem>
            <SelectItem value="up">按上行流量</SelectItem>
            <SelectItem value="traffic">按总流量</SelectItem>
            <SelectItem value="duration">按持续时间</SelectItem>
          </SelectContent>
        </Select>

        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs text-muted-foreground"
          onClick={() => apply({ desc: initial.desc ? null : "0" })}
          aria-label={initial.desc ? "当前倒序，点击改为正序" : "当前正序，点击改为倒序"}
        >
          <ChevronDown className={cn("size-3.5 transition-transform", !initial.desc && "rotate-180")} />
          {initial.desc ? "降序" : "升序"}
        </Button>

        <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">{summary}</div>
      </div>

      <form
        key={`${initial.host}|${initial.port}|${initial.user}|${initial.ip}|${initial.minDown}`}
        onSubmit={submitText}
        className="flex flex-wrap items-end gap-2"
      >
        <div className="relative min-w-[200px] flex-1 sm:max-w-[280px]">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            name="host"
            defaultValue={initial.host}
            placeholder="主机 / 域名"
            aria-label="主机或域名"
            className="h-8 pl-8 text-xs"
          />
        </div>
        <Select
          value={initial.mode}
          onValueChange={(v) => apply({ mode: v === "contains" ? null : v })}
        >
          <SelectTrigger size="sm" className="w-[108px] text-xs" aria-label="主机匹配方式">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MODES.map((m) => (
              <SelectItem key={m.value} value={m.value} className="text-xs">
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          name="ip"
          defaultValue={initial.ip}
          placeholder="客户端 IP 前缀"
          aria-label="客户端 IP 前缀"
          className="h-8 w-[136px] font-mono text-xs"
        />
        <Input
          name="user"
          defaultValue={initial.user}
          placeholder="用户 ID"
          aria-label="用户 ID"
          inputMode="numeric"
          className="h-8 w-[96px] text-xs tnum"
        />
        <Input
          name="port"
          defaultValue={initial.port}
          placeholder="端口"
          aria-label="目标端口"
          inputMode="numeric"
          className="h-8 w-[76px] text-xs tnum"
        />
        <Input
          name="minDown"
          defaultValue={initial.minDown ? bytesToMiB(initial.minDown) : ""}
          placeholder="最小下行 (MiB)"
          aria-label="最小下行流量（MiB）"
          inputMode="numeric"
          className="h-8 w-[132px] text-xs tnum"
        />
        <Button type="submit" size="sm" className="h-8 px-3 text-xs">
          应用筛选
        </Button>
        {activeCount > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1 px-2 text-xs text-muted-foreground"
            onClick={() =>
              apply(
                { node: null, host: null, network: null, port: null, user: null, ip: null, minDown: null },
                true,
              )
            }
          >
            <X className="size-3.5" /> 清除 {activeCount} 项筛选
          </Button>
        )}
      </form>
    </div>
  );
}
