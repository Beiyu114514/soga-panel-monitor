import Link from "next/link";
import { cn } from "@/lib/utils";

export type RankBarItem = {
  key: string;
  label: string;
  value: number;
  display: string;
  sub?: string;
  href?: string;
};

export function RankBars({
  items,
  emptyText = "暂无数据",
  tone = "series-1",
  className,
}: {
  items: RankBarItem[];
  emptyText?: string;
  tone?: "series-1" | "series-2";
  className?: string;
}) {
  if (items.length === 0) {
    return <div className="flex h-[120px] items-center justify-center text-xs text-muted-foreground">{emptyText}</div>;
  }
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <ul className={cn("grid gap-2.5", className)}>
      {items.map((item) => {
        const pct = Math.max(1.5, (item.value / max) * 100);
        const inner = (
          <div className="grid gap-1">
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="truncate font-medium text-foreground">{item.label}</span>
              <span className="shrink-0 tnum text-muted-foreground">
                <span className="font-medium text-foreground">{item.display}</span>
                {item.sub ? <span className="ml-1.5">{item.sub}</span> : null}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className={cn("h-full rounded-full", tone === "series-1" ? "bg-series-1" : "bg-series-2")}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
        return (
          <li key={item.key}>
            {item.href ? (
              <Link href={item.href} className="block rounded-md -mx-1.5 px-1.5 py-1 transition-colors hover:bg-muted/60">
                {inner}
              </Link>
            ) : (
              <div className="-mx-1.5 px-1.5 py-1">{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
