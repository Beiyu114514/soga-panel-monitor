"use client";

import * as React from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { REFRESH_OPTIONS, usePrefs } from "@/components/prefs";
import { useRefreshAll } from "@/lib/client/hooks";
import { formatAgo } from "@/lib/shared/format";
import { useMounted, useNow } from "@/components/shared/use-mounted";
import { cn } from "@/lib/utils";

export function RefreshControls({ updatedAt, fetching }: { updatedAt: number; fetching: boolean }) {
  const { prefs, setRefreshSec } = usePrefs();
  const now = useNow();
  const mounted = useMounted();
  const refresh = useRefreshAll();
  const paused = prefs.refreshSec === 0;
  const busy = fetching || refresh.isPending;

  return (
    <div className="flex items-center gap-1">
      <div className="hidden items-center gap-1.5 pr-1 text-xs text-muted-foreground sm:flex">
        <span className="relative flex size-1.5">
          {!paused && (
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-good opacity-50 motion-reduce:hidden" />
          )}
          <span className={cn("relative inline-flex size-1.5 rounded-full", paused ? "bg-muted-foreground/50" : "bg-good")} />
        </span>
        <span className="tnum" suppressHydrationWarning>
          {mounted && updatedAt ? `更新于 ${formatAgo(updatedAt, now)}` : "等待数据"}
        </span>
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground">
            {paused ? "已暂停" : `自动 ${prefs.refreshSec}s`}
            <ChevronDown className="size-3 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-36">
          <DropdownMenuLabel className="text-xs text-muted-foreground">自动刷新</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={String(prefs.refreshSec)}
            onValueChange={(v) => setRefreshSec(Number(v))}
          >
            {REFRESH_OPTIONS.map((o) => (
              <DropdownMenuRadioItem key={o.value} value={String(o.value)} className="text-xs">
                {o.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="立即刷新"
            disabled={busy}
            onClick={() => refresh.mutate()}
            className="text-muted-foreground"
          >
            <RefreshCw className={cn("size-4", busy && "animate-spin motion-reduce:animate-none")} />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">立即刷新（清空服务端缓存并重新采集）</TooltipContent>
      </Tooltip>
    </div>
  );
}
