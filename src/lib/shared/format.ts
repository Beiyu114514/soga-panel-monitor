export const TZ = process.env.NEXT_PUBLIC_TZ || "Asia/Shanghai";

const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];

/** Capacity uses 1024-based units and always labels them explicitly (GiB, MiB/s). */
export function formatBytes(bytes: number | null | undefined, opts: { space?: boolean } = {}): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "—";
  const sep = opts.space === false ? "" : " ";
  if (bytes < 1024) return `${Math.round(bytes)}${sep}B`;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = value >= 100 ? 1 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)}${sep}${BYTE_UNITS[unit]}`;
}

export function formatRate(bytesPerSecond: number | null | undefined): string {
  if (bytesPerSecond == null || bytesPerSecond < 0) return "—";
  const s = formatBytes(bytesPerSecond);
  return s === "—" ? s : `${s}/s`;
}

export function formatPercent(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}%`;
}

export function percentOf(used: number | null | undefined, total: number | null | undefined): number | null {
  if (used == null || total == null || total <= 0) return null;
  return (used / total) * 100;
}

const countFormatter = new Intl.NumberFormat("en-US");

export function formatCount(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return countFormatter.format(Math.round(n));
}

export function formatInt(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return String(Math.round(n));
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分 ${s % 60} 秒`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时 ${m % 60} 分`;
  const d = Math.floor(h / 24);
  return `${d} 天 ${h % 24} 小时`;
}

export function formatUptime(seconds: number | null | undefined): string {
  if (seconds == null || seconds < 0) return "—";
  return formatDuration(seconds * 1000);
}

export function formatAgo(ts: number | null | undefined, now: number): string {
  if (!ts) return "从未";
  const diff = Math.max(0, now - ts);
  if (diff < 60_000) return `${Math.max(1, Math.floor(diff / 1000))} 秒前`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

function createDtf(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat("zh-CN", { timeZone: TZ, hourCycle: "h23", ...options });
  } catch {
    try {
      return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hourCycle: "h23", ...options });
    } catch {
      return new Intl.DateTimeFormat("zh-CN", { hourCycle: "h23", ...options });
    }
  }
}

const dtfDateTime = createDtf({
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const dtfShortDateTime = createDtf({
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
const dtfClock = createDtf({
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const dtfHm = createDtf({
  hour: "2-digit",
  minute: "2-digit",
});
const dtfMdh = createDtf({
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
});

function partsFrom(formatter: Intl.DateTimeFormat, ts: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of formatter.formatToParts(ts)) {
    if (p.type !== "literal") out[p.type] = p.value;
  }
  return out;
}

export function formatDateTime(ts: number | null | undefined): string {
  if (!ts) return "—";
  const p = partsFrom(dtfDateTime, ts);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

export function formatShortDateTime(ts: number | null | undefined): string {
  if (!ts) return "—";
  const p = partsFrom(dtfShortDateTime, ts);
  return `${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

export function formatClock(ts: number | null | undefined): string {
  if (!ts) return "—";
  const p = partsFrom(dtfClock, ts);
  return `${p.hour}:${p.minute}:${p.second}`;
}

export function formatAxisTime(ts: number, spanMs: number): string {
  if (spanMs <= 24 * 3600_000 + 60_000) {
    const p = partsFrom(dtfHm, ts);
    return `${p.hour}:${p.minute}`;
  }
  const p = partsFrom(dtfMdh, ts);
  return `${p.month}-${p.day} ${p.hour}:00`;
}

let cachedTzLabel: string | null = null;
export function tzLabel(): string {
  if (cachedTzLabel !== null) return cachedTzLabel;
  try {
    cachedTzLabel =
      new Intl.DateTimeFormat("en", { timeZone: TZ, timeZoneName: "short" })
        .formatToParts(new Date())
        .find((p) => p.type === "timeZoneName")?.value ?? TZ;
  } catch {
    cachedTzLabel = TZ;
  }
  return cachedTzLabel;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function toNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}
