"use client";

import * as React from "react";
import { FlaskConical, X } from "lucide-react";
import { Button } from "@/components/ui/button";

const STORAGE_KEY = "soga.demoNoticeHidden";
const listeners = new Set<() => void>();

function hiddenNow(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function dismiss() {
  try {
    window.localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    /* private mode: hide for this visit only */
  }
  for (const listener of listeners) listener();
}

/**
 * Says plainly that every number on this instance is synthetic. Dismissing it
 * only hides the banner for this browser; the sidebar keeps a static marker.
 */
export function DemoNotice() {
  const hidden = React.useSyncExternalStore(subscribe, hiddenNow, () => false);
  if (hidden) return null;

  return (
    <div className="flex items-start gap-2 border-b border-warning/40 bg-warning/10 px-4 py-2 text-xs text-foreground/85 md:px-6">
      <FlaskConical className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 leading-relaxed">
        <span className="font-medium">演示环境</span>：节点、指标与访问记录均为<b>合成数据</b>（由模拟面板 MCP 生成），与任何真实服务器无关；MCP
        地址/密钥、手动采集与登录设置在演示模式下不可修改。
      </p>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={dismiss}
        aria-label="关闭演示提示"
        className="-my-1 shrink-0 text-muted-foreground hover:bg-warning/15"
      >
        <X />
      </Button>
    </div>
  );
}
