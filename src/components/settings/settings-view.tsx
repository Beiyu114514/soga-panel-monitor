"use client";

import * as React from "react";
import {
  CheckCircle2,
  Database,
  HardDrive,
  Landmark,
  LockKeyhole,
  Play,
  RefreshCw,
  ShieldCheck,
  Timer,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PageHeader, PageSkeleton } from "@/components/shared/states";
import { Segmented } from "@/components/shared/segmented";
import { useCollectorRun, useHealth, useInventory, useRefreshAll, useStorage } from "@/lib/client/hooks";
import { REFRESH_OPTIONS, usePrefs } from "@/components/prefs";
import { formatAgo, formatBytes, formatCount, formatDateTime, formatShortDateTime, tzLabel } from "@/lib/shared/format";
import { useNow } from "@/components/shared/use-mounted";
import { ThresholdEditor } from "@/components/settings/threshold-editor";
import { McpSettingsForm } from "@/components/settings/mcp-settings-form";
import { DomainSyncPanel } from "@/components/settings/domain-sync-panel";
import { cn } from "@/lib/utils";

const TOOL_NOTES: Record<string, string> = {
  "system.status": "总览 / 节点列表的实时状态与面板时间",
  "node.list": "节点清单（名称、分组、备注）",
  "node.get": "单个节点元信息（按需）",
  "node.status": "单个节点最近一次上报（按需）",
  "node.metrics": "历史指标，驱动趋势图与排行",
  "node_group.list": "节点分组清单",
  "instance.list": "每个节点的实例与配置引用",
  "instance.get": "单个实例详情（按需）",
  "conf.list": "可复用配置清单",
  "conf.get": "配置详情（密钥字段服务端脱敏）",
  "cert.list": "证书域名与到期时间",
  "version.list": "soga 版本清单",
  "stack.list": "Docker compose 服务",
  "stack.get": "单个 Docker 服务详情（按需）",
  "access_log.query": "访问记录汇总、明细与样本",
};

export function SettingsView() {
  const { data: health, isError: healthError, isFetching } = useHealth();
  const { data: inventory } = useInventory();
  const storageQuery = useStorage();
  const runCollector = useCollectorRun();
  const { prefs, setRefreshSec, setThresholds, resetPrefs } = usePrefs();
  const refresh = useRefreshAll();
  const now = useNow();

  if (!health && !healthError) return <PageSkeleton rows={1} />;

  const h = health;
  const connected = h && !h.error;
  const storage = storageQuery.data;
  const collector = storage?.collector;
  const clock = now || storage?.generatedAt || h?.generatedAt || 0;
  const collectorHealthy = Boolean(collector && collector.enabled && collector.lastOkAt && clock - collector.lastOkAt < 5 * 60_000);
  const collectorError = Boolean(collector?.lastError && collector.failures > 0);

  return (
    <>
      <PageHeader
        title="设置"
        description="数据源健康与 MCP 端点、刷新节奏、告警阈值与数据口径。显示/告警偏好保存在这台浏览器；MCP 端点、认证密钥与域名库定时同步设置保存在服务端本地库并优先于环境变量。"
      />

      <Tabs defaultValue="source" className="gap-4">
        <div>
          <TabsList className="flex h-auto w-full flex-wrap justify-start gap-0.5 sm:inline-flex sm:w-fit sm:flex-nowrap [&_[data-slot=tabs-trigger]]:flex-none sm:[&_[data-slot=tabs-trigger]]:flex-1">
            <TabsTrigger value="source" className="px-2.5 text-xs sm:text-sm">数据源</TabsTrigger>
            <TabsTrigger value="storage" className="px-2.5 text-xs sm:text-sm">本地历史库</TabsTrigger>
            <TabsTrigger value="domains" className="px-2.5 text-xs sm:text-sm">域名库同步</TabsTrigger>
            <TabsTrigger value="refresh" className="px-2.5 text-xs sm:text-sm">刷新与告警</TabsTrigger>
            <TabsTrigger value="security" className="px-2.5 text-xs sm:text-sm">安全与访问</TabsTrigger>
            <TabsTrigger value="about" className="px-2.5 text-xs sm:text-sm">口径说明</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="source" className="grid gap-4">
          <McpSettingsForm />

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="gap-2 py-4">
              <CardHeader className="gap-0.5">
                <CardDescription className="text-xs">MCP 连接</CardDescription>
                <CardTitle className="flex items-center gap-2 text-lg font-semibold">
                  {connected ? (
                    <>
                      <CheckCircle2 className="size-4 text-good" /> 已连接
                    </>
                  ) : (
                    <>
                      <XCircle className="size-4 text-critical" /> 异常
                    </>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {h?.error ? h.error : h?.host ? `${h.host} · ${h.source === "settings" ? "设置覆盖" : "环境变量"}` : "未配置"}
              </CardContent>
            </Card>
            <Card className="gap-2 py-4">
              <CardHeader className="gap-0.5">
                <CardDescription className="text-xs">面板</CardDescription>
                <CardTitle className="text-lg font-semibold tnum">v{h?.panelVersion ?? "—"}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tnum">
                {h?.panelTime ? `面板时间 ${formatDateTime(h.panelTime)}` : "—"}
              </CardContent>
            </Card>
            <Card className="gap-2 py-4">
              <CardHeader className="gap-0.5">
                <CardDescription className="text-xs">规模</CardDescription>
                <CardTitle className="text-lg font-semibold tnum">
                  {h?.nodeCount ?? "—"} <span className="text-sm font-normal text-muted-foreground">节点</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tnum">{h?.instanceCount ?? "—"} 个实例</CardContent>
            </Card>
            <Card className="gap-2 py-4">
              <CardHeader className="gap-0.5">
                <CardDescription className="text-xs">最近一次调用</CardDescription>
                <CardTitle className="text-lg font-semibold tnum">
                  {h?.lastOkAt ? formatAgo(h.lastOkAt, now || h.generatedAt) : "—"}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tnum">
                {h?.lastLatencyMs ? `${h.lastLatencyMs} ms · 共 ${h.calls} 次` : "—"}
              </CardContent>
            </Card>
          </div>

          <Card className="gap-3">
            <CardHeader className="gap-1">
              <CardTitle className="flex items-center gap-2 text-sm font-medium">
                <Database className="size-4 text-muted-foreground" /> 只读工具白名单
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed">
                浏览器不能指定任意工具：面板地址与认证密钥只存在于服务端（环境变量或加密后的本地设置），所有请求都经过这 15 个只读工具。
                新增、修改、删除类工具（重启实例、编辑配置、删除节点等）不会进入监控台。
              </CardDescription>
              <CardAction>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1.5 px-2 text-xs"
                  onClick={() => {
                    refresh.mutate();
                  }}
                  disabled={refresh.isPending || isFetching}
                >
                  <RefreshCw className={cn("size-3.5", (refresh.isPending || isFetching) && "animate-spin")} />
                  重新检测
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
              {(h?.allowedTools ?? []).map((tool) => (
                <div
                  key={tool}
                  className="flex items-start gap-2 rounded-lg border border-border/70 bg-muted/30 px-2.5 py-2"
                >
                  <LockKeyhole className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="font-mono text-[11px] font-medium">{tool}</p>
                    <p className="text-[11px] leading-snug text-muted-foreground">{TOOL_NOTES[tool] ?? "只读"}</p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card className="gap-3">
            <CardHeader className="gap-1">
              <CardTitle className="text-sm font-medium">面板资源</CardTitle>
              <CardDescription className="text-xs">
                来自 <code className="font-mono">conf.list</code> / <code className="font-mono">cert.list</code> /{" "}
                <code className="font-mono">version.list</code> / <code className="font-mono">stack.list</code>
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <div className="rounded-lg border border-border/70 px-3 py-2">
                <p className="text-muted-foreground">配置</p>
                <p className="mt-1 text-base font-semibold tnum">{inventory?.confs.length ?? "—"}</p>
              </div>
              <div className="rounded-lg border border-border/70 px-3 py-2">
                <p className="text-muted-foreground">证书</p>
                <p className="mt-1 text-base font-semibold tnum">{inventory?.certs.length ?? "—"}</p>
              </div>
              <div className="rounded-lg border border-border/70 px-3 py-2">
                <p className="text-muted-foreground">版本</p>
                <p className="mt-1 text-base font-semibold tnum">{inventory?.versions.length ?? "—"}</p>
              </div>
              <div className="rounded-lg border border-border/70 px-3 py-2">
                <p className="text-muted-foreground">Docker 服务</p>
                <p className="mt-1 text-base font-semibold tnum">{inventory?.stacks.length ?? "—"}</p>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="storage" className="grid gap-4">
          {!storage && storageQuery.isError && (
            <Card className="gap-2 py-4">
              <CardContent className="text-xs text-critical">
                无法读取本地历史库状态：{storageQuery.error instanceof Error ? storageQuery.error.message : "未知错误"}
              </CardContent>
            </Card>
          )}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="gap-2 py-4">
              <CardHeader className="gap-0.5">
                <CardDescription className="text-xs">采集器</CardDescription>
                <CardTitle className="flex items-center gap-2 text-lg font-semibold">
                  {collector?.enabled ? (
                    collectorError ? (
                      <>
                        <XCircle className="size-4 text-critical" /> 退避重试中
                      </>
                    ) : collectorHealthy ? (
                      <>
                        <CheckCircle2 className="size-4 text-good" /> 正常
                      </>
                    ) : (
                      <>
                        <Timer className="size-4 text-warning" /> 等待首次采集
                      </>
                    )
                  ) : (
                    <>
                      <XCircle className="size-4 text-muted-foreground" /> 已关闭
                    </>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tnum">
                {collector?.lastOkAt ? `最近成功 ${formatAgo(collector.lastOkAt, clock)}` : "尚无成功记录"}
              </CardContent>
            </Card>
            <Card className="gap-2 py-4">
              <CardHeader className="gap-0.5">
                <CardDescription className="text-xs">采样记录</CardDescription>
                <CardTitle className="text-lg font-semibold tnum">{collector ? formatCount(collector.samples) : "—"}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tnum">
                成功 {collector?.cyclesOk ?? "—"} 分钟 · 失败 {collector?.cyclesFailed ?? "—"} 分钟
              </CardContent>
            </Card>
            <Card className="gap-2 py-4">
              <CardHeader className="gap-0.5">
                <CardDescription className="text-xs">历史覆盖</CardDescription>
                <CardTitle className="text-lg font-semibold tnum">
                  {collector?.firstBucket ? formatShortDateTime(collector.firstBucket) : "—"}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tnum">
                最新 {collector?.lastBucket ? formatShortDateTime(collector.lastBucket) : "—"}
              </CardContent>
            </Card>
            <Card className="gap-2 py-4">
              <CardHeader className="gap-0.5">
                <CardDescription className="text-xs">本地库文件</CardDescription>
                <CardTitle className="text-lg font-semibold tnum">
                  {collector ? formatBytes(collector.dbSizeBytes) : "—"}
                </CardTitle>
              </CardHeader>
              <CardContent className="truncate text-xs text-muted-foreground" title={storage?.store.path}>
                {storage?.store.path ?? "—"}
              </CardContent>
            </Card>
          </div>

          <Card className="gap-3">
            <CardHeader className="gap-1">
              <CardTitle className="flex items-center gap-2 text-sm font-medium">
                <HardDrive className="size-4 text-muted-foreground" /> SQLite 历史采集（node:sqlite · WAL）
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed">
                服务端每分钟从 <code className="font-mono">access_log.query</code> 取 1 个 200 条样本（下行优先 / 时间优先按分钟奇偶交替），
                并记录该分钟的精确 total/up/down；每分钟 1 次请求，失败按 1m → 2m → 4m → 8m → 15m 指数退避。
                数据用于“态势感知”页面与“访问分析 · 3 天（历史库）”视图。
              </CardDescription>
              <CardAction className="col-span-full col-start-1 row-start-3 flex flex-wrap items-center gap-1.5 justify-self-start pt-1 sm:col-span-1 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:justify-self-end sm:pt-0">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1.5 px-2 text-xs"
                  onClick={() => runCollector.mutate(5)}
                  disabled={h?.demo || runCollector.isPending || !collector?.enabled}
                >
                  <Play className={cn("size-3.5", runCollector.isPending && runCollector.variables === 5 && "animate-pulse")} />
                  {runCollector.isPending && runCollector.variables === 5 ? "采集中…" : "采集最近 5 分钟"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1.5 px-2 text-xs"
                  onClick={() => runCollector.mutate(30)}
                  disabled={h?.demo || runCollector.isPending || !collector?.enabled}
                  title="最多补 30 个缺失分钟窗口；面板访问日志后端异常时会立即停止并退避"
                >
                  <RefreshCw className={cn("size-3.5", runCollector.isPending && runCollector.variables === 30 && "animate-spin")} />
                  {runCollector.isPending && runCollector.variables === 30 ? "补齐中…" : "补齐最近 30 分钟"}
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="grid gap-2 text-xs">
              <div className="grid gap-1.5 rounded-lg border border-border/70 bg-muted/25 px-3 py-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <p>
                  <span className="text-muted-foreground">周期：</span>
                  <span className="tnum">每 {collector?.intervalSec ?? "—"} 秒 / 窗口</span>
                </p>
                <p>
                  <span className="text-muted-foreground">保留：</span>
                  <span className="tnum">{collector?.retentionHours ?? "—"} 小时（自动清理）</span>
                </p>
                <p>
                  <span className="text-muted-foreground">上次尝试：</span>
                  <span className="tnum">{collector?.lastRunAt ? formatAgo(collector.lastRunAt, clock) : "—"}</span>
                </p>
                <p>
                  <span className="text-muted-foreground">下次调度：</span>
                  <span className="tnum">{collector?.nextRunAt ? formatShortDateTime(collector.nextRunAt) : "—"}</span>
                </p>
                <p>
                  <span className="text-muted-foreground">连续失败：</span>
                  <span className="tnum">{collector?.failures ?? 0} 次</span>
                </p>
                <p className="sm:col-span-2 lg:col-span-3">
                  <span className="text-muted-foreground">最近错误：</span>
                  <span className={collector?.lastError ? "text-critical" : "text-muted-foreground"}>
                    {collector?.lastError || "无"}
                  </span>
                </p>
              </div>

              {runCollector.data && (
                <p
                  className={cn(
                    "rounded-md px-2.5 py-1.5 text-[11px] leading-relaxed ring-1",
                    runCollector.data.ok
                      ? "bg-good/8 text-foreground ring-good/25"
                      : "bg-critical/8 text-foreground ring-critical/25",
                  )}
                  role="status"
                >
                  {runCollector.data.ok ? "采集完成：" : "采集未完成："}
                  {runCollector.data.note}
                  {runCollector.data.ok && runCollector.data.collected === 0
                    ? "（最近窗口已存在，或面板访问日志后端暂不可用）"
                    : ""}
                </p>
              )}
              {storage?.store.error && (
                <p className="rounded-md bg-critical/8 px-2.5 py-1.5 text-[11px] text-critical ring-1 ring-critical/25">
                  存储错误：{storage.store.error}
                </p>
              )}
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                环境变量：<code className="font-mono">SOGA_DB_PATH</code>（默认 <code className="font-mono">./data/soga-monitor.db</code>，容器内为{" "}
                <code className="font-mono">/data/soga-monitor.db</code>）、<code className="font-mono">HISTORY_RETENTION_HOURS</code>（默认 72）、
                <code className="font-mono">COLLECTOR_ENABLED</code>（默认开启，设为 0 关闭）、<code className="font-mono">COLLECTOR_INTERVAL_SEC</code>（默认 60）、
                <code className="font-mono">COLLECTOR_INITIAL_BACKFILL_MIN</code>（首次启动补齐分钟数，默认 6）。
              </p>
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="gap-3">
              <CardHeader className="gap-1">
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <Database className="size-4 text-muted-foreground" /> 公开追踪域名库
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed">
                  来源：StevenBlack/hosts（MIT）+ romainmarcoux/malicious-domains、phishdestroy/destroylist（MIT）+ GlobalAntiScamOrg-blocklist（BSD-3-Clause）+ ShadowWhisperer/BlockLists（Unlicense）+ Necurs DGA（SEC-1275-1）+ The Blocklist Project / HaGeZi Gambling + 内置卡组织/3DS 与 cloudipsp 银行 ACS 列表，并内置常见追踪、统计、归因、遥测域名归类；支持 malware、phishing、fraud、scam、gambling 高风险类别与 card3ds 标记类别。
                  采用后缀匹配（子域名自动命中）。
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-2 text-xs text-muted-foreground">
                <p>
                  <span className="text-muted-foreground">已加载：</span>
                  <span className="font-medium text-foreground tnum">{formatCount(collector?.trackerDomains ?? 0)}</span> 个域名
                </p>
                <p className="break-all">
                  <span className="text-muted-foreground">来源文件：</span>
                  <code className="font-mono text-[11px]">{storage?.tracker.source ?? "尚未加载"}</code>
                </p>
                <p className="leading-relaxed">
                  文件位于 <code className="font-mono">data/public-domains.txt</code>（每行一个域名，可选 <code className="font-mono">,类别</code>；支持 hosts 格式）。
                  追加自定义域名后，下一次请求会自动检测文件变化并重新载入 SQLite；也可用 <code className="font-mono">SOGA_TRACKER_LIST</code> 指向其他文件。
                  定时拉取、格式转换与去重可在“域名库同步”标签页配置。
                </p>
              </CardContent>
            </Card>

            <Card className="gap-3">
              <CardHeader className="gap-1">
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <Database className="size-4 text-muted-foreground" /> 容量估算与选型
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed">
                  SQLite 适合“采样 + 分钟汇总”的 3 天历史：每分钟 ≤200 行，3 天 ≤86 万行，索引后约 150–300 MB，写入 1 次/分钟，远低于 node:sqlite 的 WAL 写入上限。
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-2 text-[11px] leading-relaxed text-muted-foreground">
                <p>
                  写入磁盘的位置由 <code className="font-mono">SOGA_DB_PATH</code> 控制；Docker Compose 将命名卷挂载到 <code className="font-mono">/data</code>，重建容器不会丢失历史。
                </p>
                <p>
                  <span className="font-medium text-foreground">SQLite 不能满足的情况：</span>如果需要保存 3 天全量连接（每小时约 40 万条、3 天约 3000 万行，且 MCP 限 200 条/页、2000 条/查询、24 小时跨度，无法通过 MCP 全量导出），
                  应改为直连面板的 ClickHouse（即 <code className="font-mono">soga</code> 库的访问日志表）做只读查询，或在面板侧做归档。当前实现已把访问层封装在 <code className="font-mono">src/lib/server/access-history.ts</code>，后续可平滑替换为 ClickHouse 查询。
                </p>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="domains" className="grid gap-4">
          <DomainSyncPanel />
        </TabsContent>

        <TabsContent value="refresh" className="grid gap-4 lg:grid-cols-2">
          <Card className="content-start gap-4">
            <CardHeader className="gap-1">
              <CardTitle className="flex items-center gap-2 text-sm font-medium">
                <RefreshCw className="size-4 text-muted-foreground" /> 自动刷新
              </CardTitle>
              <CardDescription className="text-xs">
                每个页面独立拉取数据；切换标签页时重新聚焦会立即刷新一次。暂停后仍可手动刷新。
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Segmented
                value={String(prefs.refreshSec)}
                options={REFRESH_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))}
                onChange={(v) => setRefreshSec(Number(v))}
                ariaLabel="自动刷新间隔"
              />
            </CardContent>
          </Card>

          <ThresholdEditor
            key={JSON.stringify(prefs.thresholds)}
            initial={prefs.thresholds}
            current={prefs.thresholds}
            onSave={setThresholds}
          />

          <Card className="content-start gap-3 lg:col-span-2">
            <CardHeader className="gap-1">
              <CardTitle className="text-sm font-medium">恢复全部本地设置</CardTitle>
              <CardDescription className="text-xs">把刷新间隔和阈值重置为默认值；不会影响服务端缓存或面板配置。</CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" size="sm" className="h-8 text-xs" onClick={resetPrefs}>
                恢复默认设置
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="security" className="grid gap-4">
          <Card className="gap-3">
            <CardHeader className="gap-1">
              <CardTitle className="flex items-center gap-2 text-sm font-medium">
                <ShieldCheck className="size-4 text-muted-foreground" /> 访问控制
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed">
                当前{health?.authEnabled ? "已开启" : "未开启"}密码保护。访问密码仅保存在服务端环境变量中，不写入 SQLite、不进入日志，
                也不会通过任何 API 返回给浏览器；页面只显示是否已启用。
                {health?.authEnabled
                  ? "会话使用 HttpOnly Cookie + HMAC 签名，7 天过期；登录接口按 IP 限速。"
                  : "建议在服务端环境变量中配置访问密码，或把服务放在带 SSO 的反向代理后面。"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={health?.authEnabled ? "secondary" : "outline"} className="h-6 gap-1 px-2 text-xs font-normal">
                  {health?.authEnabled ? <CheckCircle2 className="size-3.5 text-good" /> : <XCircle className="size-3.5 text-muted-foreground" />}
                  {health?.authEnabled ? "密码保护已开启" : "密码保护未开启"}
                </Badge>
                <Badge variant="outline" className="h-6 gap-1 px-2 text-xs font-normal">
                  <LockKeyhole className="size-3.5" /> MCP token 仅在服务端
                </Badge>
                {h?.demo && (
                  <Badge variant="outline" className="h-6 gap-1 px-2 text-xs font-normal text-muted-foreground">
                    演示环境：合成数据、写操作已禁用
                  </Badge>
                )}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Badge variant="outline" className="h-6 gap-1 px-2 text-xs font-normal text-muted-foreground">
                      <Landmark className="size-3.5" /> 只读模式
                    </Badge>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="max-w-xs">
                    监控台只调用白名单里的只读工具；即使 token 有写权限，页面也没有任何写入口。
                  </TooltipContent>
                </Tooltip>
              </div>
            </CardContent>
          </Card>

          <Card className="gap-3">
            <CardHeader className="gap-1">
              <CardTitle className="text-sm font-medium">脱敏规则</CardTitle>
              <CardDescription className="text-xs leading-relaxed">
                资源清单里的配置项在服务端完成脱敏：键名匹配 key / secret / token / password 等模式的值统一显示为
                <span className="mx-1 font-mono">••••••••</span>；节点 SSH 字段、证书私钥与面板 token 从未进入浏览器。
              </CardDescription>
            </CardHeader>
          </Card>
        </TabsContent>

        <TabsContent value="about" className="grid gap-4">
          <Card className="gap-3">
            <CardHeader className="gap-1">
              <CardTitle className="text-sm font-medium">时间、单位与口径</CardTitle>
              <CardDescription className="text-xs leading-relaxed">
                所有时间按 {h?.timezone ?? "Asia/Shanghai"}（{h?.tzAbbr ?? tzLabel()}）显示；容量使用 1024 进制并标注
                KiB / MiB / GiB，速率标注为 /s。面板与 MCP 返回的时间戳都是毫秒。
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2 text-xs leading-relaxed text-muted-foreground">
              <p>
                <span className="font-medium text-foreground">趋势：</span>
                <code className="font-mono">node.metrics</code> 按服务端选择的粒度返回（1h/6h 为 1 分钟，24h 为 5 分钟，7d 为
                1 小时）；全网曲线是各节点速率按时间戳求和，不是节点流量累计值。
              </p>
              <p>
                <span className="font-medium text-foreground">访问汇总：</span>
                <code className="font-mono">access_log.query</code> 返回的 total/up/down 覆盖完整匹配集合；单次查询时间跨度不超过
                24 小时，每页最多 200 条，page × page_size 不超过 2000。实时窗口选择 15 分钟–24 小时；选择“3 天（历史库）”改查本地 SQLite。
              </p>
              <p>
                <span className="font-medium text-foreground">样本排行：</span>
                实时窗口的主机/节点排行取“按单条连接下行排序的前 200 条”，是样本而非全量排行，页面上已标注；需要精确主机总量时用主机筛选再次查询。
              </p>
              <p>
                <span className="font-medium text-foreground">本地历史与采样：</span>
                采集器每分钟调用 1 次 <code className="font-mono">access_log.query</code>，取 200 条样本（按分钟奇偶交替“下行优先 / 时间优先”），并记录该分钟的精确
                total/up/down。无筛选的 3 天汇总与趋势使用精确总量；态势感知排行、筛选后的汇总、主机/节点排行与明细均为采样口径。
                若面板的 ClickHouse 访问日志后端不可用，实时访问页会自动回退到本地历史样本并显示警告，采集器按指数退避重试。
              </p>
              <p>
                <span className="font-medium text-foreground">节点映射：</span>
                访问日志的 node_id 是 soga 实例内的 node_id；监控台从实例配置的 <code className="font-mono">node_id=</code> 建立映射，
                并允许一个实例对应多个 node_id（如 ca a1 → 65, 87）。
              </p>
              <p>
                <span className="font-medium text-foreground">采集：</span>
                服务端每 30 秒内缓存一次 <code className="font-mono">system.status</code>，60 秒缓存实例列表；MCP 返回 busy 时自动退避重试，
                仍失败则显示上一次成功的数据并标注“缓存”。
              </p>
            </CardContent>
          </Card>

          <Card className="gap-3">
            <CardHeader className="gap-1">
              <CardTitle className="text-sm font-medium">二期可选</CardTitle>
              <CardDescription className="text-xs leading-relaxed">
                告警确认与静默、Webhook 通知、保存筛选视图、CSV 导出、按分组/地区的多维聚合，以及受控的运维动作。运维动作需要二次确认、
                RBAC 与操作审计，并依赖面板 MCP 设置里开启对应写工具。
              </CardDescription>
            </CardHeader>
          </Card>
        </TabsContent>
      </Tabs>

      <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11px] text-muted-foreground">
        <span>缓存条目 {h?.cacheEntries ?? "—"}</span>
        {h?.lastError && <span className="text-critical">最近错误：{h.lastError}</span>}
        {h?.startedAt ? <span>服务启动于 {formatDateTime(h.startedAt)}</span> : null}
      </p>
    </>
  );
}
