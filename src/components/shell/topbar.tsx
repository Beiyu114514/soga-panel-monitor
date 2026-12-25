"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useIsFetching } from "@tanstack/react-query";
import { ChevronRight, LogOut, Search } from "lucide-react";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CommandMenu } from "@/components/shell/command-menu";
import { RefreshControls } from "@/components/shell/refresh-controls";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { activeNav } from "@/components/shell/nav";
import { useFleetStatus } from "@/lib/client/hooks";
import { apiPost } from "@/lib/client/api";

export function Topbar({ authEnabled }: { authEnabled: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const active = activeNav(pathname);
  const status = useFleetStatus();
  const fetching = useIsFetching() > 0;
  const nodeMatch = /^\/nodes\/(\d+)/.exec(pathname);

  const logout = async () => {
    try {
      await apiPost("/api/auth/logout");
    } finally {
      router.push("/login");
      router.refresh();
    }
  };

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/70 md:px-4">
      <SidebarTrigger className="text-muted-foreground" />
      <Separator orientation="vertical" className="mr-1 h-4" />
      <nav aria-label="面包屑" className="flex min-w-0 items-center gap-1.5 text-sm">
        <Link href="/" className="hidden shrink-0 text-muted-foreground transition-colors hover:text-foreground sm:inline">
          监控台
        </Link>
        <ChevronRight className="hidden size-3.5 shrink-0 text-muted-foreground/60 sm:inline" />
        {nodeMatch ? (
          <>
            <Link href="/nodes" className="shrink-0 text-muted-foreground transition-colors hover:text-foreground">
              节点
            </Link>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" />
            <span className="truncate font-medium">节点 #{nodeMatch[1]}</span>
          </>
        ) : (
          <span className="truncate font-medium">{active.label}</span>
        )}
      </nav>

      <div className="ml-auto flex items-center gap-1">
        <CommandMenu
          trigger={
            <>
              <Search />
            </>
          }
        />
        <RefreshControls updatedAt={status.dataUpdatedAt} fetching={fetching} />
        <ThemeToggle />
        {authEnabled && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="账户菜单" className="text-muted-foreground">
                <span className="flex size-6 items-center justify-center rounded-full bg-muted text-[11px] font-medium text-foreground">
                  管
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">已登录管理会话</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={logout} className="gap-2 text-xs">
                <LogOut className="size-3.5" /> 退出登录
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </header>
  );
}
