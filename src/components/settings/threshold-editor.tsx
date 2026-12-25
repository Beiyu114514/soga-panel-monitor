"use client";

import * as React from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_THRESHOLDS, normalizeThresholds, type ThresholdKey, type Thresholds } from "@/lib/shared/health";

const THRESHOLD_FIELDS: { key: ThresholdKey; label: string }[] = [
  { key: "cpuWarn", label: "CPU 警告" },
  { key: "cpuCrit", label: "CPU 严重" },
  { key: "memWarn", label: "内存警告" },
  { key: "memCrit", label: "内存严重" },
  { key: "diskWarn", label: "磁盘警告" },
  { key: "diskCrit", label: "磁盘严重" },
];

type Draft = Record<ThresholdKey, string>;

function toDraft(t: Thresholds): Draft {
  return {
    cpuWarn: String(t.cpuWarn),
    cpuCrit: String(t.cpuCrit),
    memWarn: String(t.memWarn),
    memCrit: String(t.memCrit),
    diskWarn: String(t.diskWarn),
    diskCrit: String(t.diskCrit),
  };
}

function parseField(raw: string): number | null {
  const text = raw.trim();
  if (text === "") return null;
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1 || n > 100) return null;
  return n;
}

function parseDraft(d: Draft): Thresholds | null {
  const t = { ...DEFAULT_THRESHOLDS };
  for (const f of THRESHOLD_FIELDS) {
    const n = parseField(d[f.key]);
    if (n == null) return null;
    t[f.key] = n;
  }
  return t;
}

export function ThresholdEditor({
  initial,
  current,
  onSave,
}: {
  initial: Thresholds;
  current: Thresholds;
  onSave: (t: Thresholds) => void;
}) {
  const [draft, setDraft] = React.useState<Draft>(() => toDraft(initial));
  const parsed = parseDraft(draft);
  const dirty = THRESHOLD_FIELDS.some((f) => draft[f.key].trim() !== String(current[f.key]));
  const invalid = parsed == null;

  return (
    <Card className="content-start gap-4">
      <CardHeader className="gap-1">
        <CardTitle className="text-sm font-medium">告警阈值</CardTitle>
        <CardDescription className="text-xs">
          用于节点列表与总览的“需要关注”判定；仅影响本机显示，不会修改面板配置。
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {THRESHOLD_FIELDS.map((f) => {
            const fieldInvalid = parseField(draft[f.key]) == null;
            return (
              <div key={f.key} className="grid gap-1.5">
                <Label htmlFor={f.key} className="text-xs text-muted-foreground">
                  {f.label} <span className="text-[10px]">（%）</span>
                </Label>
                <Input
                  id={f.key}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={100}
                  step={1}
                  value={draft[f.key]}
                  onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                  className="h-8 w-full text-xs tnum"
                  aria-invalid={fieldInvalid}
                />
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" className="h-8 px-3 text-xs" onClick={() => parsed && onSave(normalizeThresholds(parsed))} disabled={!dirty || invalid}>
            保存阈值
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 px-2.5 text-xs"
            onClick={() => setDraft(toDraft(DEFAULT_THRESHOLDS))}
          >
            <RotateCcw className="size-3.5" /> 恢复默认值
          </Button>
          {invalid && <span className="text-[11px] text-critical">请输入 1–100 之间的整数</span>}
          {!invalid && dirty && <span className="text-[11px] text-muted-foreground">有未保存的修改</span>}
        </div>
        <div className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
          当前生效：CPU {current.cpuWarn}/{current.cpuCrit}% · 内存 {current.memWarn}/{current.memCrit}% · 磁盘{" "}
          {current.diskWarn}/{current.diskCrit}%。严重阈值应大于警告阈值，保存时自动修正。
        </div>
      </CardContent>
    </Card>
  );
}
