import * as React from "react";
import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function StatTile({
  label,
  value,
  sub,
  icon,
  tone = "neutral",
  footer,
  className,
  title,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: "neutral" | "good" | "warning" | "critical";
  footer?: React.ReactNode;
  className?: string;
  title?: string;
}) {
  const toneBar: Record<string, string> = {
    neutral: "bg-border",
    good: "bg-good",
    warning: "bg-warning",
    critical: "bg-critical",
  };
  return (
    <Card className={cn("relative gap-0 overflow-hidden py-0", className)} title={title}>
      <div className={cn("absolute inset-x-0 top-0 h-0.5", toneBar[tone])} aria-hidden />
      <div className="flex flex-col gap-2 px-4 pt-4 pb-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">{label}</span>
          {icon && <span className="text-muted-foreground/80 [&_svg]:size-4">{icon}</span>}
        </div>
        <div className="text-2xl leading-none font-semibold tracking-tight">{value}</div>
        {sub && <div className="text-xs leading-relaxed text-muted-foreground">{sub}</div>}
        {footer}
      </div>
    </Card>
  );
}

export function Delta({
  direction,
  children,
  className,
}: {
  direction: "up" | "down" | "flat";
  children: React.ReactNode;
  className?: string;
}) {
  const Icon = direction === "up" ? ArrowUp : direction === "down" ? ArrowDown : Minus;
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs text-muted-foreground", className)}>
      <Icon className="size-3" aria-hidden />
      {children}
    </span>
  );
}
