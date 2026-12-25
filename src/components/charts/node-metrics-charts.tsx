"use client";

import * as React from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { ChartFrame, SimpleTable } from "@/components/charts/chart-frame";
import { EmptyState } from "@/components/shared/states";
import { useMounted } from "@/components/shared/use-mounted";
import {
  formatAxisTime,
  formatBytes,
  formatCount,
  formatDateTime,
  formatInt,
  formatPercent,
  formatRate,
  percentOf,
} from "@/lib/shared/format";
import type { MetricPointDTO, RangeKey } from "@/lib/shared/dto";
import type { Thresholds } from "@/lib/shared/health";

type SeriesDef = { key: string; label: string; color: string; format: (v: number) => string };

function downsample<T>(arr: T[], max = 48): T[] {
  if (arr.length <= max) return arr;
  const step = Math.ceil(arr.length / max);
  const out: T[] = [];
  for (let i = 0; i < arr.length; i += step) out.push(arr[i]);
  const last = arr[arr.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

function MetricChart({
  title,
  description,
  data,
  series,
  chartType = "line",
  yTickFormat,
  xSpanMs,
  yDomain = ["auto", "auto"],
  thresholds,
  sampleRows,
}: {
  title: string;
  description: string;
  data: Record<string, number | null>[];
  series: SeriesDef[];
  chartType?: "line" | "area";
  yTickFormat: (v: number) => string;
  xSpanMs: number;
  yDomain?: [number | "auto" | "dataMin", number | "auto" | "dataMax"];
  thresholds?: { warn: number; crit: number };
  sampleRows: { ts: number; values: Record<string, number | null> }[];
}) {
  const mounted = useMounted();
  const config = React.useMemo<ChartConfig>(() => {
    const c: ChartConfig = {};
    for (const s of series) c[s.key] = { label: s.label, color: s.color };
    return c;
  }, [series]);

  if (data.length === 0) {
    return (
      <ChartFrame
        title={title}
        description={description}
        chart={<EmptyState title="暂无历史指标" description="该节点在所选时间窗口内没有上报历史指标。" className="py-8" />}
        table={<EmptyState title="暂无历史指标" className="py-6" />}
      />
    );
  }

  const tooltipFormatter = (value: unknown, name: unknown) => {
    const s = series.find((x) => x.key === String(name));
    return (
      <div className="flex w-full items-center justify-between gap-4">
        <span className="text-muted-foreground">{s?.label ?? String(name)}</span>
        <span className="font-mono tnum font-medium">{s ? s.format(Number(value)) : String(value)}</span>
      </div>
    );
  };

  const commonAxes = (
    <>
      <CartesianGrid vertical={false} />
      <XAxis
        dataKey="ts"
        type="number"
        scale="time"
        domain={["dataMin", "dataMax"]}
        tickLine={false}
        axisLine={false}
        tickMargin={10}
        minTickGap={40}
        tickCount={5}
        tickFormatter={(v: number) => (mounted ? formatAxisTime(v, xSpanMs) : "")}
      />
      <YAxis
        tickLine={false}
        axisLine={false}
        width={92}
        tickMargin={6}
        domain={yDomain}
        tickFormatter={(v: number) => yTickFormat(v)}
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
            formatter={tooltipFormatter}
          />
        }
      />
    </>
  );

  return (
    <ChartFrame
      title={title}
      description={description}
      chart={
        chartType === "area" ? (
          <ChartContainer config={config} className="aspect-auto h-[210px] w-full">
            <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
              <defs>
                {series.map((s) => (
                  <linearGradient key={s.key} id={`fill-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={`var(--color-${s.key})`} stopOpacity={0.22} />
                    <stop offset="100%" stopColor={`var(--color-${s.key})`} stopOpacity={0.02} />
                  </linearGradient>
                ))}
              </defs>
              {commonAxes}
              {thresholds && (
                <>
                  <ReferenceLine y={thresholds.warn} stroke="var(--status-warning)" strokeWidth={1} strokeDasharray="4 4" />
                  <ReferenceLine y={thresholds.crit} stroke="var(--status-critical)" strokeWidth={1} strokeDasharray="4 4" />
                </>
              )}
              {series.map((s) => (
                <Area
                  key={s.key}
                  dataKey={s.key}
                  type="monotone"
                  fill={`url(#fill-${s.key})`}
                  stroke={`var(--color-${s.key})`}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
                  isAnimationActive={false}
                  connectNulls
                />
              ))}
              {series.length > 1 && <ChartLegend content={<ChartLegendContent />} />}
            </AreaChart>
          </ChartContainer>
        ) : (
          <ChartContainer config={config} className="aspect-auto h-[210px] w-full">
            <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
              {commonAxes}
              {thresholds && (
                <>
                  <ReferenceLine y={thresholds.warn} stroke="var(--status-warning)" strokeWidth={1} strokeDasharray="4 4" />
                  <ReferenceLine y={thresholds.crit} stroke="var(--status-critical)" strokeWidth={1} strokeDasharray="4 4" />
                </>
              )}
              {series.map((s) => (
                <Line
                  key={s.key}
                  dataKey={s.key}
                  type="monotone"
                  stroke={`var(--color-${s.key})`}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
                  isAnimationActive={false}
                  connectNulls
                />
              ))}
              {series.length > 1 && <ChartLegend content={<ChartLegendContent />} />}
            </LineChart>
          </ChartContainer>
        )
      }
      table={
        <SimpleTable
          columns={["时间", ...series.map((s) => s.label)]}
          rows={sampleRows.map((r) => [
            formatDateTime(r.ts),
            ...series.map((s) => {
              const v = r.values[s.key];
              return v == null ? "—" : s.format(v);
            }),
          ])}
        />
      }
    />
  );
}

export function NodeMetricCharts({
  points,
  range,
  thresholds,
}: {
  points: MetricPointDTO[];
  range: RangeKey;
  thresholds: Thresholds;
}) {
  const span = points.length > 1 ? points[points.length - 1].ts - points[0].ts : 0;

  const cpuData = React.useMemo(
    () => points.map((p) => ({ ts: p.ts, cpu: Math.max(0, p.cpu) })),
    [points],
  );
  const memDiskData = React.useMemo(
    () =>
      points.map((p) => ({
        ts: p.ts,
        mem: percentOf(p.memUsed, p.memTotal),
        disk: percentOf(p.diskUsed, p.diskTotal),
      })),
    [points],
  );
  const netData = React.useMemo(
    () =>
      points
        .filter((p) => p.upBps >= 0 && p.downBps >= 0)
        .map((p) => ({ ts: p.ts, down: p.downBps, up: p.upBps })),
    [points],
  );
  const connData = React.useMemo(
    () => points.map((p) => ({ ts: p.ts, tcp: p.tcp, udp: p.udp })),
    [points],
  );

  function rowsFor<T extends { ts: number }>(
    mapper: (p: T) => Record<string, number | null>,
    source: T[],
  ) {
    return downsample(source).map((p) => ({ ts: p.ts, values: mapper(p) }));
  }

  const rangeLabel: Record<RangeKey, string> = {
    "1h": "近 1 小时",
    "6h": "近 6 小时",
    "24h": "近 24 小时",
    "7d": "近 7 天",
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <MetricChart
        title="CPU 使用率"
        description={`${rangeLabel[range]} · 虚线为告警阈值 ${thresholds.cpuWarn}% / ${thresholds.cpuCrit}%`}
        data={cpuData}
        series={[{ key: "cpu", label: "CPU", color: "var(--series-1)", format: (v) => formatPercent(v, 1) }]}
        chartType="area"
        yTickFormat={(v) => `${Math.round(v)}%`}
        yDomain={[0, 100]}
        xSpanMs={span}
        thresholds={{ warn: thresholds.cpuWarn, crit: thresholds.cpuCrit }}
        sampleRows={rowsFor((p) => ({ cpu: Math.max(0, p.cpu) }), points)}
      />
      <MetricChart
        title="内存与磁盘使用率"
        description={`${rangeLabel[range]} · 按 已用/总量 计算，虚线为内存阈值 ${thresholds.memWarn}% / ${thresholds.memCrit}%`}
        data={memDiskData}
        series={[
          { key: "mem", label: "内存", color: "var(--series-1)", format: (v) => formatPercent(v, 1) },
          { key: "disk", label: "磁盘", color: "var(--series-2)", format: (v) => formatPercent(v, 1) },
        ]}
        yTickFormat={(v) => `${Math.round(v)}%`}
        yDomain={[0, 100]}
        xSpanMs={span}
        thresholds={{ warn: thresholds.memWarn, crit: thresholds.memCrit }}
        sampleRows={rowsFor(
          (p) => ({
            mem: percentOf(p.memUsed, p.memTotal),
            disk: percentOf(p.diskUsed, p.diskTotal),
          }),
          points,
        )}
      />
      <MetricChart
        title="网络吞吐"
        description={`${rangeLabel[range]} · 节点上报的平均速率（字节/秒）`}
        data={netData}
        series={[
          { key: "down", label: "下行", color: "var(--series-1)", format: (v) => `${formatBytes(v)}/s` },
          { key: "up", label: "上行", color: "var(--series-2)", format: (v) => `${formatBytes(v)}/s` },
        ]}
        chartType="area"
        yTickFormat={(v) => formatRate(v)}
        xSpanMs={span}
        sampleRows={rowsFor((p: { ts: number; down: number; up: number }) => ({ down: p.down, up: p.up }), netData)}
      />
      <MetricChart
        title="连接数"
        description={`${rangeLabel[range]} · TCP / UDP 并发连接`}
        data={connData}
        series={[
          { key: "tcp", label: "TCP", color: "var(--series-1)", format: (v) => formatCount(v) },
          { key: "udp", label: "UDP", color: "var(--series-2)", format: (v) => formatCount(v) },
        ]}
        yTickFormat={(v) => formatInt(v)}
        xSpanMs={span}
        sampleRows={rowsFor((p) => ({ tcp: p.tcp, udp: p.udp }), points)}
      />
    </div>
  );
}
