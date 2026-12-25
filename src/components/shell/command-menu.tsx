"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Globe, Search, Server, UserRound } from "lucide-react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { Button } from "@/components/ui/button";
import { NAV_ICONS } from "@/components/shell/icons";
import { NAV_ITEMS } from "@/components/shell/nav";
import { useFleetStatus } from "@/lib/client/hooks";

function looksLikeIp(q: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){0,3}\.?$/.test(q)) return true;
  return /^[0-9a-f:]+$/i.test(q) && q.includes(":");
}

export function CommandMenu({ trigger }: { trigger?: React.ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const { data } = useFleetStatus();

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = React.useCallback(
    (href: string) => {
      setOpen(false);
      setQuery("");
      router.push(href);
    },
    [router],
  );

  const q = query.trim();
  const nodes = data?.nodes ?? [];
  const matchedNodes = q
    ? nodes.filter((n) => n.name.toLowerCase().includes(q.toLowerCase()) || String(n.id) === q)
    : nodes.slice(0, 6);
  const nodeMatchLimit = q ? 8 : 6;

  return (
    <>
      {trigger ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="搜索（⌘K）"
          className="flex items-center justify-center rounded-lg text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4"
        >
          {trigger}
        </button>
      ) : (
        <Button
          variant="outline"
          size="sm"
          onClick={() => setOpen(true)}
          className="h-8 w-8 justify-center gap-2 px-0 text-muted-foreground md:w-56 md:justify-start md:px-2.5"
        >
          <Search className="size-3.5" />
          <span className="hidden md:inline">搜索节点、主机…</span>
          <kbd className="ml-auto hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground md:inline">
            ⌘K
          </kbd>
        </Button>
      )}

      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="命令面板"
        description="跳转页面、打开节点或搜索访问日志"
        showCloseButton
        className="sm:max-w-xl"
      >
        <Command>
          <CommandInput placeholder="搜索节点、主机、用户 ID 或跳转页面…" value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty className="py-6 text-center text-sm text-muted-foreground">没有匹配结果</CommandEmpty>

            {matchedNodes.length > 0 && (
              <CommandGroup heading="节点">
                {matchedNodes.slice(0, nodeMatchLimit).map((n) => (
                  <CommandItem
                    key={`node-${n.id}`}
                    value={`node ${n.name} ${n.id}`}
                    onSelect={() => go(`/nodes/${n.id}`)}
                    className="gap-2"
                  >
                    <Server className="size-4 text-muted-foreground" />
                    <span className="truncate">{n.name}</span>
                    <span className="text-xs text-muted-foreground">#{n.id}</span>
                    <CommandShortcut className="flex items-center tracking-normal">
                      <span
                        className={`size-1.5 rounded-full ${n.online ? "bg-good" : "bg-critical"}`}
                        aria-hidden
                      />
                      <span className="sr-only">{n.online ? "在线" : "离线"}</span>
                    </CommandShortcut>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {q && (
              <CommandGroup heading="在访问日志中搜索">
                {looksLikeIp(q) ? (
                  <CommandItem value={`ip ${q}`} onSelect={() => go(`/access?range=1h&ip=${encodeURIComponent(q)}`)}>
                    <Globe className="size-4 text-muted-foreground" />
                    客户端 IP 前缀 <span className="font-mono text-xs">{q}</span>
                    <CommandShortcut className="flex items-center">
                      <ArrowUpRight className="size-3.5 opacity-60" />
                    </CommandShortcut>
                  </CommandItem>
                ) : (
                  <CommandItem value={`host ${q}`} onSelect={() => go(`/access?range=1h&host=${encodeURIComponent(q)}&mode=contains`)}>
                    <Globe className="size-4 text-muted-foreground" />
                    主机包含 <span className="font-mono text-xs">{q}</span>
                    <CommandShortcut className="flex items-center">
                      <ArrowUpRight className="size-3.5 opacity-60" />
                    </CommandShortcut>
                  </CommandItem>
                )}
                {/^\d+$/.test(q) && (
                  <CommandItem value={`user ${q}`} onSelect={() => go(`/access?range=1h&user=${encodeURIComponent(q)}`)}>
                    <UserRound className="size-4 text-muted-foreground" />
                    用户 ID <span className="font-mono text-xs">{q}</span>
                    <CommandShortcut className="flex items-center">
                      <ArrowUpRight className="size-3.5 opacity-60" />
                    </CommandShortcut>
                  </CommandItem>
                )}
              </CommandGroup>
            )}

            <CommandSeparator />
            <CommandGroup heading="页面">
              {NAV_ITEMS.map((item) => {
                const Icon = NAV_ICONS[item.icon];
                return (
                  <CommandItem key={item.href} value={`page ${item.label}`} onSelect={() => go(item.href)} className="gap-2">
                    <Icon className="size-4 text-muted-foreground" />
                    <span>{item.label}</span>
                    <CommandShortcut className="truncate tracking-normal">{item.description}</CommandShortcut>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
