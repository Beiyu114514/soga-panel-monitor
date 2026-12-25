"use client";

import * as React from "react";
import { CheckCircle2, KeyRound, Link2, PlugZap, RotateCcw, Save, ShieldAlert, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMcpProbe, useMcpSettings, useMcpSettingsSave } from "@/lib/client/hooks";
import { useAppMeta } from "@/components/shell/app-shell";
import { formatDateTime } from "@/lib/shared/format";
import { cn } from "@/lib/utils";

const sourceLabel: Record<string, string> = {
  settings: "设置覆盖（优先于 env）",
  env: "环境变量",
  none: "未配置",
};

export function McpSettingsForm() {
  const settings = useMcpSettings();
  const save = useMcpSettingsSave();
  const probe = useMcpProbe();
  const [message, setMessage] = React.useState<{ tone: "good" | "bad" | "info"; text: string } | null>(null);
  const { demo } = useAppMeta();

  const data = settings.data;
  const effective = data?.effective;
  const savedUrl = data?.saved?.url ?? "";
  const envUrl = data?.env.url ?? "";
  const formKey = `${savedUrl}|${envUrl}|${data?.saved?.credentialSet ?? false}`;

  const readForm = (form: HTMLFormElement) => {
    const fd = new FormData(form);
    const url = String(fd.get("url") ?? "").trim();
    const credential = String(fd.get("credential") ?? "").trim();
    return { url, credential: credential || null };
  };

  const onProbe = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const form = e.currentTarget.form;
    if (!form) return;
    setMessage(null);
    const input = readForm(form);
    if (!input.url) {
      setMessage({ tone: "bad", text: "请先填写 MCP 服务器地址" });
      return;
    }
    probe.mutate(input, {
      onSuccess: (res) => {
        setMessage(
          res.ok
            ? {
                tone: "good",
                text: `连接成功${res.panelVersion ? ` · 面板 v${res.panelVersion}` : ""}${res.latencyMs != null ? ` · ${res.latencyMs} ms` : ""}（尚未保存）`,
              }
            : { tone: "bad", text: res.error ?? "连接失败" },
        );
      },
      onError: (err) => setMessage({ tone: "bad", text: err instanceof Error ? err.message : "连接失败" }),
    });
  };

  const onSave = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setMessage(null);
    const form = e.currentTarget;
    const input = readForm(form);
    if (!input.url) {
      setMessage({ tone: "bad", text: "请填写 MCP 服务器地址" });
      return;
    }
    save.mutate(
      { url: input.url, credential: input.credential, action: "save" },
      {
        onSuccess: (res) => {
          const hasCredential = res.saved?.credentialSet || res.settings.env.credentialSet;
          setMessage({
            tone: hasCredential ? "good" : "bad",
            text: `已保存并应用：${res.saved?.url ?? input.url}${
              res.saved?.credentialSet
                ? ""
                : res.settings.env.credentialSet
                  ? "（未保存新密钥，继续使用环境变量中的密钥）"
                  : "（尚未配置认证密钥，MCP 调用会失败）"
            }`,
          });
          form.reset();
          settings.refetch();
        },
        onError: (err) => setMessage({ tone: "bad", text: err instanceof Error ? err.message : "保存失败" }),
      },
    );
  };

  const onClear = () => {
    setMessage(null);
    save.mutate(
      { url: "", credential: null, action: "clear" },
      {
        onSuccess: () => {
          setMessage({ tone: "info", text: "已清除设置覆盖，后续请求改用环境变量（若已配置）" });
          settings.refetch();
        },
        onError: (err) => setMessage({ tone: "bad", text: err instanceof Error ? err.message : "清除失败" }),
      },
    );
  };

  const busy = save.isPending || probe.isPending;

  return (
    <Card className="gap-3">
      <CardHeader className="gap-1">
        <CardTitle className="flex items-center gap-2 text-sm font-medium">
          <PlugZap className="size-4 text-muted-foreground" /> MCP 服务器地址与认证密钥
        </CardTitle>
        <CardDescription className="text-xs leading-relaxed">
          保存在这里的值优先于环境变量 <code className="font-mono">SOGA_MCP_URL</code> /{" "}
          <code className="font-mono">SOGA_MCP_TOKEN</code>。认证密钥在服务端加密后写入本地 SQLite，不会回显到浏览器、日志或页面；
          仅同源地址（协议/主机/端口不变）留空时可沿用已有密钥，更换服务器地址时需重新填写认证密钥。保存后立即断开旧连接并用新配置重连。
        </CardDescription>
        <CardAction className="col-span-full col-start-1 row-start-3 flex flex-wrap items-center gap-1.5 justify-self-start pt-1 sm:col-span-1 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:justify-self-end sm:pt-0">
          {demo && (
            <Badge variant="outline" className="h-6 px-2 text-[11px] font-normal">
              演示环境只读
            </Badge>
          )}
          {effective && (
            <Badge
              variant={effective.source === "settings" ? "secondary" : "outline"}
              className="h-6 px-2 text-[11px] font-normal"
            >
              {sourceLabel[effective.source] ?? effective.source}
            </Badge>
          )}
        </CardAction>
      </CardHeader>

      <CardContent className="grid gap-3">
        <div className="grid gap-1.5 rounded-lg border border-border/70 bg-muted/25 px-3 py-2.5 text-xs sm:grid-cols-2">
          <p className="min-w-0">
            <span className="text-muted-foreground">当前生效：</span>
            <span className={cn("break-all font-mono text-[11px]", !effective?.url && "text-muted-foreground")}>
              {effective?.url || "未配置"}
            </span>
          </p>
          <p>
            <span className="text-muted-foreground">认证密钥：</span>
            <span className={effective?.credentialSet ? "text-foreground" : "text-critical"}>
              {effective?.credentialSet ? "已配置（不回显）" : "未配置"}
            </span>
          </p>
          <p>
            <span className="text-muted-foreground">设置覆盖：</span>
            <span>
              {data?.saved
                ? `${data.saved.url}${data.saved.credentialSet ? " · 密钥已保存" : " · 仅地址"} · ${formatDateTime(data.saved.updatedAt)}`
                : "无"}
            </span>
          </p>
          <p>
            <span className="text-muted-foreground">环境变量：</span>
            <span className="break-all font-mono text-[11px]">
              {envUrl || "未设置"} · {data?.env.credentialSet ? "密钥已设置" : "密钥未设置"}
            </span>
          </p>
        </div>

        {data && !data.storeEnabled && (
          <p className="rounded-md bg-warning/12 px-2.5 py-1.5 text-[11px] leading-relaxed ring-1 ring-warning/35">
            本地数据库已关闭（<code className="font-mono">SOGA_DB_DISABLED=1</code>），无法保存设置覆盖，只能使用环境变量。
          </p>
        )}
        {data?.storeError && (
          <p className="rounded-md bg-critical/8 px-2.5 py-1.5 text-[11px] leading-relaxed text-critical ring-1 ring-critical/25">
            存储错误：{data.storeError}
          </p>
        )}

        {demo && (
          <p className="rounded-md bg-muted/40 px-2.5 py-1.5 text-[11px] leading-relaxed ring-1 ring-border">
            演示实例的 MCP 指向模拟面板，地址与密钥由服务端环境变量固定。下面的表单仅展示效果，保存、测试与清除都会被拒绝。
          </p>
        )}

        <form key={formKey} onSubmit={onSave} className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="mcp-url" className="text-xs text-muted-foreground">
              MCP 服务器地址
            </Label>
            <div className="relative">
              <Link2 className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="mcp-url"
                name="url"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                defaultValue={savedUrl || envUrl}
                placeholder="http://panel.example.com:28495/mcp"
                className="h-9 pl-8 font-mono text-xs"
                disabled={demo || (!data?.storeEnabled && data != null)}
              />
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="mcp-credential" className="text-xs text-muted-foreground">
              认证密钥
            </Label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="mcp-credential"
                name="credential"
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                placeholder={
                  data?.saved?.credentialSet
                    ? "已保存，留空则不修改"
                    : data?.env.credentialSet
                      ? "留空则使用环境变量中的密钥"
                      : "粘贴 Bearer 之后的密钥"
                }
                className="h-9 pl-8 font-mono text-xs"
                disabled={demo || (!data?.storeEnabled && data != null)}
              />
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              可以带或不带 <code className="font-mono">Bearer </code> 前缀。密钥只写入服务端加密存储，不进入浏览器存储、日志或 API 响应。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" className="h-8 gap-1.5 text-xs" disabled={demo || busy || (data != null && !data.storeEnabled)}>
              <Save className="size-3.5" /> {save.isPending ? "保存中…" : "保存并应用"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={onProbe}
              disabled={demo || busy}
            >
              <ShieldAlert className="size-3.5" /> {probe.isPending ? "测试中…" : "测试连接（不保存）"}
            </Button>
            {data?.saved && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 gap-1.5 text-xs text-muted-foreground"
                onClick={onClear}
                disabled={demo || busy}
              >
                <RotateCcw className="size-3.5" /> 清除设置，改用环境变量
              </Button>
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
                <RotateCcw className="mt-0.5 size-3.5 shrink-0" />
              )}
              {message.text}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
