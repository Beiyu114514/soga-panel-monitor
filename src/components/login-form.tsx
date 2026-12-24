"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Activity, Loader2, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiPost } from "@/lib/client/api";

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [value, setValue] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value) {
      setError("请输入访问密码");
      return;
    }
    setPending(true);
    setError(null);
    try {
      await apiPost("/api/auth/login", { p: value });
      router.push(next || "/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
      setPending(false);
    }
  };

  return (
    <div className="flex min-h-svh items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-foreground text-background">
            <Activity className="size-5" strokeWidth={2.2} />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">soga 监控面板</h1>
            <p className="text-xs text-muted-foreground">只读观测台 · 需要访问密码</p>
          </div>
        </div>
        <form onSubmit={submit} className="grid gap-4 rounded-xl border border-border bg-card p-5 shadow-sm">
          <div className="grid gap-2">
            <Label htmlFor="access-password" className="text-xs text-muted-foreground">
              访问密码
            </Label>
            <Input
              id="access-password"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="请输入访问密码"
            />
          </div>
          {error && (
            <p role="alert" className="text-xs text-critical">
              {error}
            </p>
          )}
          <Button type="submit" disabled={pending} className="h-9 gap-2">
            {pending ? <Loader2 className="size-4 animate-spin" /> : <LockKeyhole className="size-4" />}
            进入监控台
          </Button>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            会话保存在 HttpOnly Cookie 中，有效期 7 天。访问密码只存于服务端环境变量，不写入浏览器存储；也可以把本服务放在带 SSO 的反向代理之后，并关闭密码保护。
          </p>
        </form>
      </div>
    </div>
  );
}
