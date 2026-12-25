"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  Database,
  Play,
  RefreshCw,
  Save,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Segmented } from "@/components/shared/segmented";
import { StatusBadge } from "@/components/shared/status-badge";
import { useDomainSync, useDomainSyncRun, useDomainSyncSave } from "@/lib/client/hooks";
import { RelativeTime } from "@/components/shared/relative-time";
import { useCoarseNow } from "@/components/shared/use-mounted";
import {
  DEFAULT_DOMAIN_SYNC_SETTINGS,
  DOMAIN_SOURCES,
  DOMAIN_SYNC_INTERVALS,
} from "@/lib/shared/domain-sources";
import { TRACKER_CATEGORY_LABEL, type TrackerCategory } from "@/lib/shared/risk";
import { formatCount, formatShortDateTime } from "@/lib/shared/format";
import { cn } from "@/lib/utils";

const CATEGORY_TONE: Record<string, string> = {
  malware: "border-critical/35 text-critical",
  fraud: "border-critical/30 text-critical",
  phishing: "border-warning/45 text-warning",
  scam: "border-warning/45 text-warning",
  gambling: "border-warning/45 text-warning",
};

function categoryText(category: string): string {
  return TRACKER_CATEGORY_LABEL[category as TrackerCategory] ?? category;
}

function CategoryBadge({ category }: { category: string }) {
  return (
    <Badge
      variant="outline"
      className={cn("h-5 shrink-0 px-1.5 text-[10px] font-medium", CATEGORY_TONE[category])}
    >
      {categoryText(category)}
    </Badge>
  );
}

const NextRunLabel = React.memo(function NextRunLabel({ ts }: { ts: number }) {
  const now = useCoarseNow();
  return <span suppressHydrationWarning>{now > 0 && ts <= now ? "即将执行" : formatShortDateTime(ts)}</span>;
});

export function DomainSyncPanel() {
  const sync = useDomainSync();
  const save = useDomainSyncSave();
  const run = useDomainSyncRun();
  const data = sync.data;
  const status = data?.status;
  const last = status?.lastResult ?? null;
  const demo = data?.demo ?? false;
  const readOnly = demo || (data != null && !data.storeEnabled);
  const busy = save.isPending || run.isPending || Boolean(status?.running);

  type Draft = {
    stamp: number | undefined;
    enabled: boolean;
    intervalHours: number;
    sourceIds: string[];
  };
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [message, setMessage] = React.useState<{ tone: "good" | "bad" | "info"; text: string } | null>(null);

  const stamp = data?.settings.updatedAt;
  const savedEnabled = data?.settings.enabled ?? DEFAULT_DOMAIN_SYNC_SETTINGS.enabled;
  const savedInterval = data?.settings.intervalHours ?? DEFAULT_DOMAIN_SYNC_SETTINGS.intervalHours;
  const savedSourceIds = data?.settings.sourceIds ?? DEFAULT_DOMAIN_SYNC_SETTINGS.sourceIds;
  const activeDraft = draft && draft.stamp === stamp ? draft : null;
  const enabled = activeDraft?.enabled ?? savedEnabled;
  const intervalHours = activeDraft?.intervalHours ?? savedInterval;
  const sourceIds = activeDraft?.sourceIds ?? savedSourceIds;
  const isDirty =
    enabled !== savedEnabled ||
    intervalHours !== savedInterval ||
    sourceIds.length !== savedSourceIds.length ||
    sourceIds.some((id) => !savedSourceIds.includes(id));

  const updateDraft = (patch: Partial<Pick<Draft, "enabled" | "intervalHours" | "sourceIds">>) => {
    setDraft((prev) => {
      const base = prev && prev.stamp === stamp ? prev : { stamp, enabled, intervalHours, sourceIds };
      return { ...base, ...patch };
    });
  };

  const toggleSource = (id: string) => {
    const next = sourceIds.includes(id) ? sourceIds.filter((x) => x !== id) : [...sourceIds, id];
    updateDraft({ sourceIds: next });
  };

  const onSave = () => {
    if (sourceIds.length === 0) {
      setMessage({ tone: "bad", text: "至少保留一个域名来源" });
      return;
    }
    setMessage(null);
    save.mutate(
      { enabled, intervalHours, sourceIds },
      {
        onSuccess: (res) => {
          setMessage({
            tone: "good",
            text: res.view.settings.enabled
              ? `设置已保存，将在约 5 秒后或下次调度时拉取（每 ${res.view.settings.intervalHours} 小时）`
              : "设置已保存：定时拉取已关闭，仍可手动同步",
          });
        },
        onError: (err) => setMessage({ tone: "bad", text: err instanceof Error ? err.message : "保存失败" }),
      },
    );
  };

  const onRun = () => {
    setMessage(null);
    run.mutate(undefined, {
      onSuccess: (res) => {
        const result = res.result;
        if (result) {
          setMessage({
            tone: result.ok ? "good" : "bad",
            text: `${result.note}${result.error ? `：${result.error}` : ""}（耗时 ${(result.durationMs / 1000).toFixed(1)} 秒）`,
          });
        } else {
          setMessage({ tone: res.ok ? "good" : "bad", text: res.ok ? "同步完成" : "同步未完成" });
        }
      },
      onError: (err) => setMessage({ tone: "bad", text: err instanceof Error ? err.message : "同步失败" }),
    });
  };

  const categoryEntries = Object.entries(last?.categoryCounts ?? {}).sort((a, b) => b[1] - a[1]);
  const sourceCount = DOMAIN_SOURCES.filter((s) => sourceIds.includes(s.id)).length;

  return (
    <div className="grid gap-4">
      <Card className="gap-3">
        <CardHeader className="gap-1">
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <CloudDownload className="size-4 text-muted-foreground" /> 定时拉取、转换与去重
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed">
            服务端按设定周期拉取所选公开域名来源，自动转换 hosts / 纯域名 / Adblock / CSV / JSON 格式并标准化域名，去重后写回{" "}
            <code className="font-mono">public-domains.txt</code>，同时保留原有 StevenBlack 基础条目与本地自定义条目，并触发热重载。
            所有设置保存在服务端本地 SQLite。
          </CardDescription>
          <CardAction className="flex flex-wrap items-center gap-1.5">
            {demo && (
              <Badge variant="outline" className="h-6 px-2 text-[11px] font-normal">
                演示环境只读
              </Badge>
            )}
            <StatusBadge
              tone={enabled ? "good" : "neutral"}
              label={enabled ? "定时同步开启" : "定时同步关闭"}
              icon={enabled ? "check" : "off"}
              size="sm"
            />
          </CardAction>
        </CardHeader>

        <CardContent className="grid gap-3">
          {data && !data.storeEnabled && (
            <p className="rounded-md bg-warning/12 px-2.5 py-1.5 text-[11px] leading-relaxed ring-1 ring-warning/35">
              本地数据库已关闭（<code className="font-mono">SOGA_DB_DISABLED=1</code>），无法保存同步设置或执行定时同步。
            </p>
          )}
          {data?.storeError && (
            <p className="rounded-md bg-critical/8 px-2.5 py-1.5 text-[11px] leading-relaxed text-critical ring-1 ring-critical/25">
              存储错误：{data.storeError}
            </p>
          )}
          {demo && (
            <p className="rounded-md bg-muted/40 px-2.5 py-1.5 text-[11px] leading-relaxed ring-1 ring-border">
              演示实例不执行网络同步；下面的开关和按钮仅展示界面，保存与手动同步会被服务端拒绝。
            </p>
          )}

          <div className="grid gap-3 rounded-lg border border-border/70 bg-muted/20 px-3 py-3 sm:grid-cols-[auto_1fr] sm:items-center">
            <label className="flex items-center gap-2 text-xs">
              <Switch
                checked={enabled}
                onCheckedChange={(v) => updateDraft({ enabled: v })}
                disabled={readOnly || busy}
                aria-label="开启定时拉取"
              />
              <span className="font-medium">开启定时拉取</span>
            </label>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <span className="text-[11px] text-muted-foreground">同步间隔</span>
              <Segmented
                value={String(intervalHours)}
                options={DOMAIN_SYNC_INTERVALS.map((hours) => ({
                  value: String(hours),
                  label: `每 ${hours} 小时`,
                }))}
                onChange={(v) => updateDraft({ intervalHours: Number(v) })}
                ariaLabel="域名同步间隔"
                className={cn((readOnly || busy) && "pointer-events-none opacity-60")}
              />
            </div>
          </div>

          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium">来源（已选 {sourceCount} / {DOMAIN_SOURCES.length}）</p>
              <p className="text-[11px] text-muted-foreground">同一域名按列表顺序先到先得；越靠前的来源优先级越高</p>
            </div>
            <div className="grid gap-1.5 lg:grid-cols-2">
              {DOMAIN_SOURCES.map((source) => {
                const checked = sourceIds.includes(source.id);
                return (
                  <div
                    key={source.id}
                    className={cn(
                      "flex items-start gap-2.5 rounded-lg border px-2.5 py-2 transition-colors",
                      checked ? "border-border bg-background" : "border-border/60 bg-muted/20 opacity-70",
                    )}
                  >
                    <Switch
                      size="sm"
                      checked={checked}
                      onCheckedChange={() => toggleSource(source.id)}
                      disabled={readOnly || busy}
                      aria-label={`启用来源 ${source.name}`}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium">{source.name}</span>
                        <CategoryBadge category={source.category} />
                        <span className="text-[10px] text-muted-foreground">{source.license}</span>
                        <span className="text-[10px] text-muted-foreground">· {source.formatLabel}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{source.description}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" className="h-8 gap-1.5 text-xs" onClick={onSave} disabled={readOnly || busy || sourceIds.length === 0}>
              <Save className="size-3.5" /> {save.isPending ? "保存中…" : "保存设置"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={onRun}
              disabled={readOnly || busy || sourceIds.length === 0 || isDirty}
              title={
                isDirty
                  ? "当前有未保存的设置修改，请先点击“保存设置”后再立即同步"
                  : "立即按已保存来源拉取、转换、去重并重载"
              }
            >
              {run.isPending || status?.running ? (
                <RefreshCw className="size-3.5 animate-spin" />
              ) : (
                <Play className="size-3.5" />
              )}
              {run.isPending || status?.running ? "同步中…" : "立即同步"}
            </Button>
            {isDirty && !readOnly && (
              <span className="text-[11px] text-warning">有未保存修改，请先点击“保存设置”</span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 text-xs text-muted-foreground"
              onClick={() => {
                updateDraft({
                  enabled: DEFAULT_DOMAIN_SYNC_SETTINGS.enabled,
                  intervalHours: DEFAULT_DOMAIN_SYNC_SETTINGS.intervalHours,
                  sourceIds: [...DEFAULT_DOMAIN_SYNC_SETTINGS.sourceIds],
                });
                setMessage({ tone: "info", text: "已恢复默认选项，点击“保存设置”生效" });
              }}
              disabled={readOnly || busy}
            >
              恢复默认
            </Button>
            {status?.lastError && (
              <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-critical">
                <AlertTriangle className="size-3.5 shrink-0" />
                <span className="truncate" title={status.lastError}>{status.lastError}</span>
              </span>
            )}
          </div>

          {message && (
            <p
              role="status"
              className={cn(
                "flex items-start gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] leading-relaxed ring-1",
                message.tone === "good"
                  ? "bg-good/8 ring-good/25"
                  : message.tone === "bad"
                    ? "bg-critical/8 text-critical ring-critical/25"
                    : "bg-muted/40 ring-border",
              )}
            >
              {message.tone === "good" ? (
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-good" />
              ) : message.tone === "bad" ? (
                <XCircle className="mt-0.5 size-3.5 shrink-0" />
              ) : (
                <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
              )}
              {message.text}
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <Card className="gap-3">
          <CardHeader className="gap-1">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              <Database className="size-4 text-muted-foreground" /> 同步状态与最近结果
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed">
              写回文件：<code className="break-all font-mono text-[11px]">{status?.outputFile ?? "—"}</code>
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 text-xs">
            <div className="grid gap-2 rounded-lg border border-border/70 bg-muted/25 px-3 py-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="text-[11px] text-muted-foreground">当前总域名</p>
                <p className="mt-0.5 text-sm font-semibold tnum">
                  {last ? formatCount(last.totalEntries) : "—"}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">来源管理</p>
                <p className="mt-0.5 text-sm font-semibold tnum">
                  {status ? formatCount(status.managedDomains) : "—"}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">保留基础/本地</p>
                <p className="mt-0.5 text-sm font-semibold tnum">
                  {status ? formatCount(status.baseDomains) : "—"}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">连续失败</p>
                <p className="mt-0.5 text-sm font-semibold tnum">{status?.failures ?? 0}</p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-[11px] text-muted-foreground">上次尝试</p>
                <p className="mt-0.5">
                  {status?.lastRunAt ? (
                    <>
                      {formatShortDateTime(status.lastRunAt)}（
                      <RelativeTime ts={status.lastRunAt} />）
                    </>
                  ) : (
                    "尚未执行"
                  )}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-[11px] text-muted-foreground">上次成功</p>
                <p className="mt-0.5">
                  {status?.lastOkAt ? (
                    <>
                      {formatShortDateTime(status.lastOkAt)}（
                      <RelativeTime ts={status.lastOkAt} />）
                    </>
                  ) : (
                    "—"
                  )}
                </p>
              </div>
              <div className="sm:col-span-2 lg:col-span-4">
                <p className="text-[11px] text-muted-foreground">下次调度</p>
                <p className="mt-0.5">
                  {!status?.enabled
                    ? "定时同步已关闭（可手动同步）"
                    : status.nextRunAt
                      ? <NextRunLabel ts={status.nextRunAt} />
                      : "等待首次调度"}
                </p>
              </div>
            </div>

            {!last ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-[11px] text-muted-foreground">
                尚未执行过同步。点击“立即同步”可先手动验证来源与写权限。
              </p>
            ) : (
              <div className="grid gap-2">
                <p
                  className={cn(
                    "rounded-md px-2.5 py-1.5 text-[11px] leading-relaxed ring-1",
                    last.ok ? "bg-good/8 ring-good/25" : "bg-warning/12 ring-warning/35",
                  )}
                >
                  {last.note}
                  {last.error ? `：${last.error}` : ""}
                </p>
                <div className="overflow-hidden rounded-lg border border-border/70">
                  <div className="grid grid-cols-[minmax(0,1.3fr)_auto_auto] gap-2 border-b border-border/70 bg-muted/30 px-2.5 py-1.5 text-[10px] text-muted-foreground">
                    <span>来源</span>
                    <span>状态</span>
                    <span className="text-right">解析 / 写入</span>
                  </div>
                  {last.sources.map((source) => (
                    <div
                      key={source.id}
                      className="grid grid-cols-[minmax(0,1.3fr)_auto_auto] items-start gap-2 border-b border-border/50 px-2.5 py-2 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[11px] font-medium" title={source.name}>{source.name}</span>
                          <CategoryBadge category={source.category} />
                        </div>
                        {source.error && (
                          <p className="mt-0.5 break-words text-[10px] leading-snug text-critical">{source.error}</p>
                        )}
                      </div>
                      <div className="pt-0.5">
                        {source.ok ? (
                          <StatusBadge tone="good" label="成功" icon="check" size="sm" />
                        ) : source.preserved ? (
                          <StatusBadge tone="warning" label="失败·保留旧" icon="alert" size="sm" />
                        ) : (
                          <StatusBadge tone="critical" label="失败" icon="x" size="sm" />
                        )}
                      </div>
                      <span className="pt-0.5 text-right text-[11px] text-muted-foreground tnum">
                        {formatCount(source.domains)} / {formatCount(source.added)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="gap-3">
          <CardHeader className="gap-1">
            <CardTitle className="text-sm font-medium">类别口径与进一步细化</CardTitle>
            <CardDescription className="text-xs leading-relaxed">
              目前按来源可可靠拆分出 5 个高风险类别（恶意软件 / 钓鱼 / 金融诈骗 / 诈骗 / 赌博），
              以及仅作命中标记、不计入高风险评分的卡组织/3DS 类别；不使用纯关键字猜测，避免把正常域名误标为诈骗。
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 text-xs">
            <div className="grid gap-1.5">
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                <span className="font-medium text-foreground">phishing 钓鱼</span>：romainmarcoux 全量钓鱼库 + DestroyList Primary Live。
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                <span className="font-medium text-foreground">fraud 金融诈骗</span>：romainmarcoux 银行/PayPal 钓鱼子源 + ShadowWhisperer Cryptocurrency（较之前进一步细化）。
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                <span className="font-medium text-foreground">scam 诈骗</span>：GlobalAntiScamOrg + ShadowWhisperer Scam（假商城、礼品卡、虚假客服等）。
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                <span className="font-medium text-foreground">malware 恶意软件</span>：ShadowWhisperer Malware + Necurs DGA（SEC-1275-1）。
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                <span className="font-medium text-foreground">gambling 赌博</span>：The Blocklist Project Gambling（默认）+ HaGeZi Gambling（可选）。
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                <span className="font-medium text-foreground">card3ds 卡组织/3DS</span>：内置卡组织与 3DS/ACS 服务商域名 + cloudipsp 银行 ACS 列表；
                仅作命中标记，不计入高风险评分。
              </p>
            </div>

            <div className="grid gap-1.5">
              <p className="text-[11px] font-medium">最近一次类别分布</p>
              {categoryEntries.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border px-3 py-3 text-center text-[11px] text-muted-foreground">
                  同步完成后显示
                </p>
              ) : (
                <div className="grid gap-1">
                  {categoryEntries.map(([category, count]) => (
                    <div
                      key={category}
                      className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/20 px-2.5 py-1.5"
                    >
                      <span className="flex items-center gap-1.5">
                        <CategoryBadge category={category} />
                        <span className="text-[10px] text-muted-foreground">{category}</span>
                      </span>
                      <span className="text-[11px] font-medium tnum">{formatCount(count)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <p className="text-[11px] leading-relaxed text-muted-foreground">
              来源本身的元数据有限：GlobalAntiScamOrg 与 DestroyList 只提供单一域名集合，没有再分投资/冒充/恋爱诈骗；
              若后续引入带明确标签的来源（如 Fake 商店、加密钓鱼专用源），可以继续按来源映射到 fraud/scam 子类。
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
