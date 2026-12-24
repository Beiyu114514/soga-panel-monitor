import { cn } from "@/lib/utils";
import type { Thresholds } from "@/lib/shared/health";
import { clamp, formatPercent } from "@/lib/shared/format";

export function Meter({
  pct,
  thresholds,
  kind = "cpu",
  className,
  label,
  showValue = true,
  showBar = true,
  width = "w-20",
}: {
  pct: number | null;
  thresholds?: Thresholds;
  kind?: "cpu" | "mem" | "disk";
  className?: string;
  label?: string;
  showValue?: boolean;
  showBar?: boolean;
  width?: string;
}) {
  if (pct == null) return <span className="tnum text-muted-foreground">—</span>;
  const warn = thresholds
    ? kind === "mem"
      ? thresholds.memWarn
      : kind === "disk"
        ? thresholds.diskWarn
        : thresholds.cpuWarn
    : 100;
  const crit = thresholds
    ? kind === "mem"
      ? thresholds.memCrit
      : kind === "disk"
        ? thresholds.diskCrit
        : thresholds.cpuCrit
    : 100;
  const critical = pct >= crit;
  const warning = !critical && pct >= warn;
  const fill = critical
    ? "bg-critical"
    : warning
      ? "bg-warning"
      : "";
  const bar = pct <= 0 ? 0 : Math.max(2, clamp(pct, 0, 100));
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      {showBar && (
        <span
          role="meter"
          aria-label={label ?? "使用率"}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
          className={cn("h-1.5 overflow-hidden rounded-full bg-muted", width, "shrink-0")}
        >
          <span
            className={cn("block h-full rounded-full", fill || "bg-series-1")}
            style={{ width: `${bar}%` }}
          />
        </span>
      )}
      {showValue && (
        <span
          className={cn(
            "tnum text-right text-xs",
            critical ? "font-medium text-critical" : warning ? "font-medium text-foreground" : "text-foreground",
          )}
        >
          {formatPercent(pct, 0)}
        </span>
      )}
    </span>
  );
}
