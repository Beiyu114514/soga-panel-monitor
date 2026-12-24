"use client";

import * as React from "react";
import { ChartLine, Table2 } from "lucide-react";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function ChartFrame({
  title,
  description,
  actions,
  chart,
  table,
  className,
  contentClassName,
  defaultView = "chart",
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  chart: React.ReactNode;
  table: React.ReactNode;
  className?: string;
  contentClassName?: string;
  defaultView?: "chart" | "table";
}) {
  const [view, setView] = React.useState<"chart" | "table">(defaultView);
  return (
    <Card className={cn("gap-3", className)}>
      <CardHeader className="gap-1">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
        {description && <CardDescription className="text-xs leading-relaxed">{description}</CardDescription>}
        <CardAction className="flex items-center gap-1.5">
          {actions}
          <div className="flex items-center rounded-lg border border-border p-0.5" role="group" aria-label="切换图表或表格视图">
            <Button
              variant={view === "chart" ? "secondary" : "ghost"}
              size="icon-xs"
              aria-label="图表视图"
              aria-pressed={view === "chart"}
              onClick={() => setView("chart")}
            >
              <ChartLine />
            </Button>
            <Button
              variant={view === "table" ? "secondary" : "ghost"}
              size="icon-xs"
              aria-label="表格视图"
              aria-pressed={view === "table"}
              onClick={() => setView("table")}
            >
              <Table2 />
            </Button>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent className={cn("min-w-0", contentClassName)}>
        {view === "chart" ? chart : <div className="max-h-[300px] overflow-auto">{table}</div>}
      </CardContent>
    </Card>
  );
}

export function SimpleTable({ columns, rows }: { columns: string[]; rows: React.ReactNode[][] }) {
  return (
    <table className="w-full text-xs">
      <thead className="sticky top-0 bg-card">
        <tr className="border-b border-border text-left text-muted-foreground">
          {columns.map((c, i) => (
            <th key={c} className={cn("px-2 py-1.5 font-medium", i > 0 && "text-right")}>
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, ri) => (
          <tr key={ri} className="border-b border-border/60 last:border-0">
            {r.map((cell, ci) => (
              <td key={ci} className={cn("px-2 py-1.5", ci === 0 ? "text-left text-muted-foreground" : "text-right tnum")}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
