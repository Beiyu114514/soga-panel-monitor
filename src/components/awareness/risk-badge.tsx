import { StatusBadge } from "@/components/shared/status-badge";
import { RISK_LEVEL_LABEL, TRACKER_CATEGORY_LABEL, type RiskLevel, type TrackerCategory } from "@/lib/shared/risk";
import { clamp } from "@/lib/shared/format";
import { cn } from "@/lib/utils";

export function RiskLevelBadge({ level, size = "sm" }: { level: RiskLevel; size?: "default" | "sm" }) {
  if (level === "critical") return <StatusBadge tone="critical" label={RISK_LEVEL_LABEL.critical} icon="alert" size={size} />;
  if (level === "high") return <StatusBadge tone="critical" label={RISK_LEVEL_LABEL.high} icon="alert" size={size} />;
  if (level === "medium") return <StatusBadge tone="warning" label={RISK_LEVEL_LABEL.medium} icon="alert" size={size} />;
  if (level === "low") return <StatusBadge tone="neutral" label={RISK_LEVEL_LABEL.low} icon="dash" size={size} />;
  return <StatusBadge tone="good" label={RISK_LEVEL_LABEL.normal} icon="check" size={size} />;
}

export function scoreTone(level: RiskLevel): string {
  if (level === "critical" || level === "high") return "bg-critical";
  if (level === "medium") return "bg-warning";
  return "bg-series-1";
}

export function ScoreMeter({
  score,
  level,
  className,
  height = 4,
}: {
  score: number;
  level: RiskLevel;
  className?: string;
  height?: number;
}) {
  return (
    <div
      className={cn("w-full overflow-hidden rounded-full bg-muted", className)}
      style={{ height }}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={score}
      aria-label={`核查评分 ${score} / 100`}
    >
      <div className={cn("h-full rounded-full transition-all", scoreTone(level))} style={{ width: `${clamp(score, 0, 100)}%` }} />
    </div>
  );
}

export function categoryLabel(category: string): string {
  return TRACKER_CATEGORY_LABEL[category as TrackerCategory] ?? category;
}
