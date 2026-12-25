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
import { formatAxisTime, formatCount, formatDateTime } from "@/lib/shared/format";
import type { AwarenessDTO } from "@/lib/shared/dto";
import { useMounted } from "@/components/shared/use-mounted";

const config = {
  sampled: { label: "采样连接", color: "var(--series-1)" },
  tracker: { label: "追踪命中", color: "var(--series-2)" },
} satisfies ChartConfig;

export const AwarenessTrend = React.memo(function AwarenessTrend({
  points,
  height = 230,
}: {
  points: AwarenessDTO["trend"];
  height?: number;
}) {
  const mounted = useMounted();
  const span = points.length > 1 ? points[points.length - 1].ts - points[0].ts : 0;
  const data = React.useMemo(
    () => points.map((p) => ({ ts: p.ts, sampled: p.sampled, tracker: p.tracker })),
    [points],
  );

  if (points.length === 0) {
    return (
      <div className="flex h-[200px] items-center justify-center text-xs text-muted-foreground">
        所选时间范围内没有采样数据
      </div>
    );
  }

  return (
    <ChartContainer config={config} className="w-full" style={{ height }}>
      <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
        <defs>
          <linearGradient id="fill-aware-sampled" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-sampled)" stopOpacity={0.18} />
            <stop offset="100%" stopColor="var(--color-sampled)" stopOpacity={0.02} />
          </linearGradient>
          <linearGradient id="fill-aware-tracker" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-tracker)" stopOpacity={0.22} />
            <stop offset="100%" stopColor="var(--color-tracker)" stopOpacity={0.02} />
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
        <YAxis
          tickLine={false}
          axisLine={false}
          width={64}
          tickMargin={6}
          tickFormatter={(v: number) => formatCount(v)}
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
                const label = name === "sampled" ? "采样连接" : "追踪命中";
                return (
                  <div className="flex w-full items-center justify-between gap-4">
                    <span className="text-muted-foreground">{label}</span>
                    <span className="font-mono tnum font-medium">{formatCount(Number(value))} 条</span>
                  </div>
                );
              }}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Area
          dataKey="sampled"
          type="monotone"
          fill="url(#fill-aware-sampled)"
          stroke="var(--color-sampled)"
          strokeWidth={2}
          dot={points.length <= 1 ? { r: 3, strokeWidth: 0 } : false}
          activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
          isAnimationActive={false}
        />
        <Area
          dataKey="tracker"
          type="monotone"
          fill="url(#fill-aware-tracker)"
          stroke="var(--color-tracker)"
          strokeWidth={2}
          dot={points.length <= 1 ? { r: 3, strokeWidth: 0 } : false}
          activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
});
