"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, LockKeyhole } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { Badge } from "@/components/ui/badge";
import { NAV_ICONS } from "@/components/shell/icons";
import { NAV_ITEMS, activeNav } from "@/components/shell/nav";
import { useOverview } from "@/lib/client/hooks";
import { cn } from "@/lib/utils";

export function AppSidebar() {
  const pathname = usePathname();
  const active = activeNav(pathname);
  const { state } = useSidebar();
  const collapsed = state === "collapsed";
  const { data, isError } = useOverview();

  const online = data ? data.nodes.filter((n) => n.online).length : null;
  const total = data?.nodes.length ?? null;

  const groups = [
    { label: "监控", hrefs: ["/", "/awareness", "/nodes", "/access"] },
    { label: "资源", hrefs: ["/inventory"] },
    { label: "系统", hrefs: ["/settings"] },
  ];

  return (
    <Sidebar collapsible="icon" variant="sidebar">
      <SidebarHeader className="h-14 justify-center border-b border-sidebar-border px-2">
        <div className="flex items-center gap-2.5 overflow-hidden px-1">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-foreground text-background">
            <Activity className="size-4" strokeWidth={2.2} />
          </div>
          {!collapsed && (
            <div className="grid min-w-0 leading-tight">
              <span className="truncate text-sm font-semibold tracking-tight">soga 监控</span>
              <span className="truncate text-[11px] text-muted-foreground">只读观测台</span>
            </div>
          )}
        </div>
      </SidebarHeader>

      <SidebarContent className="px-1 py-2">
        {groups.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel className="text-[11px] font-medium tracking-wide text-muted-foreground">
              {group.label}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-0.5">
                {NAV_ITEMS.filter((item) => group.hrefs.includes(item.href)).map((item) => {
                  const Icon = NAV_ICONS[item.icon];
                  const isActive = active.href === item.href;
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        asChild
                        isActive={isActive}
                        tooltip={item.label}
                        className={cn(
                          "h-9 rounded-lg px-2.5 text-[13.5px]",
                          isActive && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
                        )}
                      >
                        <Link href={item.href} prefetch={false}>
                          <Icon className="size-4" />
                          <span>{item.label}</span>
                          {item.href === "/nodes" && online != null && total != null && (
                            <span
                              className={cn(
                                "ml-auto rounded-md px-1.5 py-0.5 text-[11px] tnum",
                                online === total
                                  ? "bg-muted text-muted-foreground"
                                  : "bg-critical/12 text-foreground ring-1 ring-critical/30",
                              )}
                            >
                              {online}/{total}
                            </span>
                          )}
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border p-2">
        {collapsed ? (
          <div className="flex justify-center py-1">
            <span
              className={cn(
                "size-2 rounded-full",
                isError ? "bg-critical" : data ? "bg-good" : "bg-muted-foreground/40",
              )}
              title={isError ? "MCP 不可达" : data ? "MCP 已连接" : "连接中"}
            />
          </div>
        ) : (
          <div className="grid gap-2 rounded-lg border border-sidebar-border bg-background/60 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium">
                <span
                  className={cn(
                    "size-2 rounded-full",
                    isError ? "bg-critical" : data ? "bg-good" : "bg-muted-foreground/40",
                  )}
                />
                {isError ? "MCP 不可达" : data ? "MCP 已连接" : "连接中…"}
              </span>
              <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[10px] font-normal text-muted-foreground">
                <LockKeyhole className="size-2.5" />
                只读
              </Badge>
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>面板 v{data?.panelVersion ?? "—"}</span>
              <span className="tnum">{total != null ? `${online}/${total} 在线` : "—"}</span>
            </div>
          </div>
        )}
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
