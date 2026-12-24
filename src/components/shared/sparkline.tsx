import { cn } from "@/lib/utils";

export function Sparkline({
  values,
  className,
  tone = "series-1",
}: {
  values: (number | null)[];
  className?: string;
  tone?: "series-1" | "series-2";
}) {
  const clean = values.filter((v): v is number => v != null && Number.isFinite(v));
  if (clean.length < 2) return <div className={cn("h-8", className)} aria-hidden />;
  const w = 120;
  const h = 32;
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = max - min || 1;
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * w;
    const y = v == null ? h : h - ((v - min) / span) * (h - 4) - 2;
    return { x, y, valid: v != null };
  });
  const path = pts
    .filter((p) => p.valid)
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={cn("h-8 w-full overflow-visible", className)} preserveAspectRatio="none" aria-hidden>
      <path
        d={path}
        fill="none"
        stroke={tone === "series-1" ? "var(--series-1)" : "var(--series-2)"}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
