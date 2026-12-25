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
import { formatAxisTime, formatBytes, formatCount, formatDateTime, formatRate } from "@/lib/shared/format";
import type { TrendBucket } from "@/lib/shared/dto";
import { useMounted } from "@/components/shared/use-mounted";

const config = {
  down: { label: "下行", color: "var(--series-1)" },
  up: { label: "上行", color: "var(--series-2)" },
} satisfies ChartConfig;

export const TrafficChart = React.memo(function TrafficChart({
  points,
  height = 260,
  showLegend = true,
}: {
  points: TrendBucket[];
  height?: number;
  showLegend?: boolean;
}) {
  const mounted = useMounted();
  const span = points.length > 1 ? points[points.length - 1].ts - points[0].ts : 0;
  const tickCount = 6;

  const data = React.useMemo(
    () =>
      points.map((p) => ({
        ts: p.ts,
        down: p.down,
        up: p.up,
      })),
    [points],
  );

  if (points.length === 0) {
    return (
      <div className="flex h-[220px] items-center justify-center text-xs text-muted-foreground">
        所选时间范围内没有流量数据
      </div>
    );
  }

  return (
    <ChartContainer config={config} className="w-full" style={{ height }}>
      <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
        <defs>
          <linearGradient id="fill-down" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-down)" stopOpacity={0.22} />
            <stop offset="100%" stopColor="var(--color-down)" stopOpacity={0.02} />
          </linearGradient>
          <linearGradient id="fill-up" x1="0" y1="0" x2="0" y2="1">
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
          tickCount={tickCount}
          tickFormatter={(v: number) => (mounted ? formatAxisTime(v, span) : "")}
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={96}
          tickMargin={6}
          tickFormatter={(v: number) => formatRate(v)}
        />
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
                    <span className="font-mono tnum font-medium">{formatBytes(Number(value))}/s</span>
                  </div>
                );
              }}
            />
          }
        />
        {showLegend && <ChartLegend content={<ChartLegendContent />} />}
        <Area
          dataKey="down"
          type="monotone"
          fill="url(#fill-down)"
          stroke="var(--color-down)"
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
          isAnimationActive={false}
        />
        <Area
          dataKey="up"
          type="monotone"
          fill="url(#fill-up)"
          stroke="var(--color-up)"
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
});

export function LatestRate({ points }: { points: TrendBucket[] }) {
  const last = points[points.length - 1];
  if (!last) return null;
  return (
    <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-xs text-muted-foreground">
      <span>
        最新下行 <span className="tnum font-medium text-foreground">{formatBytes(last.down)}/s</span>
      </span>
      <span>
        最新上行 <span className="tnum font-medium text-foreground">{formatBytes(last.up)}/s</span>
      </span>
      <span>
        上报节点 <span className="tnum font-medium text-foreground">{formatCount(last.reporting)}</span>
      </span>
    </div>
  );
}
