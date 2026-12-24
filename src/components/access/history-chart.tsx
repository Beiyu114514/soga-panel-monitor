"use client";

import * as React from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatAxisTime, formatBytes, formatCount, formatDateTime } from "@/lib/shared/format";
import type { AccessResponseDTO } from "@/lib/shared/dto";
import { useMounted } from "@/components/shared/use-mounted";

const config = {
  down: { label: "下行", color: "var(--series-1)" },
  up: { label: "上行", color: "var(--series-2)" },
} satisfies ChartConfig;

export function AccessHistoryChart({ points, height = 220 }: { points: NonNullable<AccessResponseDTO["history"]>["series"]; height?: number }) {
  const mounted = useMounted();
  const span = points.length > 1 ? points[points.length - 1].ts - points[0].ts : 0;
  const data = React.useMemo(() => points.map((p) => ({ ts: p.ts, down: p.down, up: p.up })), [points]);

  if (points.length === 0) {
    return (
      <div className="flex h-[200px] items-center justify-center text-xs text-muted-foreground">
        所选时间范围内没有历史总量数据
      </div>
    );
  }

  return (
    <ChartContainer config={config} className="w-full" style={{ height }}>
      <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
        <defs>
          <linearGradient id="fill-hist-down" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-down)" stopOpacity={0.22} />
            <stop offset="100%" stopColor="var(--color-down)" stopOpacity={0.02} />
          </linearGradient>
          <linearGradient id="fill-hist-up" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-up)" stopOpacity={0.18} />
            <stop offset="100%" stopColor="var(--color-up)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="ts"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          tickLine={false}
          axisLine={false}
          tickMargin={10}
          minTickGap={36}
          tickCount={6}
          tickFormatter={(v: number) => (mounted ? formatAxisTime(v, span) : "")}
        />
        <YAxis tickLine={false} axisLine={false} width={76} tickMargin={6} tickFormatter={(v: number) => formatBytes(v)} />
        <ChartTooltip
          cursor={{ stroke: "var(--axis-line)", strokeWidth: 1 }}
          content={
            <ChartTooltipContent
              indicator="line"
              labelFormatter={(_, payload) => {
                const ts = payload?.[0]?.payload?.ts;
                return ts ? formatDateTime(ts) : "";
              }}
              formatter={(value, name) => {
                const label = name === "down" ? "下行" : "上行";
                return (
                  <div className="flex w-full items-center justify-between gap-4">
                    <span className="text-muted-foreground">{label}</span>
                    <span className="font-mono tnum font-medium">{formatBytes(Number(value))}</span>
                  </div>
                );
              }}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Area
          dataKey="down"
          type="monotone"
          fill="url(#fill-hist-down)"
          stroke="var(--color-down)"
          strokeWidth={2}
          dot={points.length <= 1 ? { r: 3, strokeWidth: 0 } : false}
          activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
          isAnimationActive={false}
        />
        <Area
          dataKey="up"
          type="monotone"
          fill="url(#fill-hist-up)"
          stroke="var(--color-up)"
          strokeWidth={2}
          dot={points.length <= 1 ? { r: 3, strokeWidth: 0 } : false}
          activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}

export function historyTableRows(series: NonNullable<AccessResponseDTO["history"]>["series"]) {
  return series.map((p) => [
    formatDateTime(p.ts),
    formatCount(p.total),
    formatBytes(p.down),
    formatBytes(p.up),
  ]);
}
