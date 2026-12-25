"use client";

import * as React from "react";
import { formatAgo } from "@/lib/shared/format";
import { useCoarseNow, useMounted, useNow } from "@/components/shared/use-mounted";

function FastRelativeTime({
  ts,
  prefix,
  suffix,
  className,
  title,
}: {
  ts: number;
  prefix: string;
  suffix: string;
  className?: string;
  title?: string;
}) {
  const now = useNow();
  return (
    <span className={className} title={title} suppressHydrationWarning>
      {prefix}
      {formatAgo(ts, now || ts)}
      {suffix}
    </span>
  );
}

/**
 * Isolated leaf component for relative timestamps ("12 秒前" / "5 分钟前").
 * Keeps clock ticks localized to this span instead of re-rendering parent pages
 * and charts, and automatically downgrades from 1s to 30s ticks once >= 60s old.
 */
export const RelativeTime = React.memo(function RelativeTime({
  ts,
  fallback = "—",
  prefix = "",
  suffix = "",
  className,
  title,
}: {
  ts: number | null | undefined;
  fallback?: React.ReactNode;
  prefix?: string;
  suffix?: string;
  className?: string;
  title?: string;
}) {
  const mounted = useMounted();
  const coarseNow = useCoarseNow();

  if (!ts) {
    return className ? <span className={className}>{fallback}</span> : <>{fallback}</>;
  }
  if (!mounted) {
    return (
      <span className={className} title={title} suppressHydrationWarning>
        {fallback}
      </span>
    );
  }
  if (coarseNow - ts < 60_000) {
    return <FastRelativeTime ts={ts} prefix={prefix} suffix={suffix} className={className} title={title} />;
  }
  return (
    <span className={className} title={title} suppressHydrationWarning>
      {prefix}
      {formatAgo(ts, coarseNow)}
      {suffix}
    </span>
  );
});
