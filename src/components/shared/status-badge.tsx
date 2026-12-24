import { AlertTriangle, CheckCircle2, CircleDashed, CircleOff, MinusCircle, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";

type Tone = "good" | "warning" | "critical" | "neutral";

const toneClass: Record<Tone, string> = {
  good: "text-good ring-good/25 bg-good/8",
  warning: "text-foreground ring-warning/45 bg-warning/12",
  critical: "text-foreground ring-critical/35 bg-critical/10",
  neutral: "text-muted-foreground ring-border bg-muted/60",
};

const toneIcon: Record<Tone, string> = {
  good: "text-good",
  warning: "text-warning",
  critical: "text-critical",
  neutral: "text-muted-foreground",
};

export function StatusBadge({
  tone,
  label,
  icon,
  className,
  size = "default",
}: {
  tone: Tone;
  label: string;
  icon?: "check" | "x" | "alert" | "dash" | "off" | "none";
  className?: string;
  size?: "default" | "sm";
}) {
  const Icon =
    icon === "check"
      ? CheckCircle2
      : icon === "x"
        ? XCircle
        : icon === "alert"
          ? AlertTriangle
          : icon === "off"
            ? CircleOff
            : icon === "dash"
              ? MinusCircle
              : CircleDashed;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md ring-1 font-medium whitespace-nowrap",
        size === "sm" ? "px-1.5 py-px text-[11px]" : "px-2 py-0.5 text-xs",
        toneClass[tone],
        className,
      )}
    >
      {icon !== "none" && <Icon className={cn(size === "sm" ? "size-3" : "size-3.5", toneIcon[tone])} aria-hidden />}
      {label}
    </span>
  );
}

export function NodeStatusBadge({ online, stale, size = "default" }: { online: boolean; stale?: boolean; size?: "default" | "sm" }) {
  if (!online) return <StatusBadge tone="critical" label="离线" icon="off" size={size} />;
  if (stale) return <StatusBadge tone="warning" label="上报延迟" icon="alert" size={size} />;
  return <StatusBadge tone="good" label="在线" icon="check" size={size} />;
}

export function InstanceStatusBadge({
  status,
  size = "default",
}: {
  status: "running" | "abnormal" | "stopped" | "unknown";
  size?: "default" | "sm";
}) {
  if (status === "running") return <StatusBadge tone="good" label="运行中" icon="check" size={size} />;
  if (status === "abnormal") return <StatusBadge tone="critical" label="异常" icon="alert" size={size} />;
  if (status === "stopped") return <StatusBadge tone="warning" label="已停止" icon="dash" size={size} />;
  return <StatusBadge tone="neutral" label="未知" icon="dash" size={size} />;
}
