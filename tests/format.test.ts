import { describe, expect, it } from "vitest";
import {
  clamp,
  formatAgo,
  formatBytes,
  formatDuration,
  formatPercent,
  formatRate,
  percentOf,
} from "@/lib/shared/format";

describe("formatBytes", () => {
  it("uses 1024-based units with explicit labels", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.00 KiB");
    expect(formatBytes(1536)).toBe("1.50 KiB");
    expect(formatBytes(1024 * 1024)).toBe("1.00 MiB");
    expect(formatBytes(109_729_721_054)).toBe("102.2 GiB");
    expect(formatBytes(512, { space: false })).toBe("512B");
    expect(formatBytes(1024, { space: false })).toBe("1.00KiB");
  });
  it("handles null, negative and non-finite values", () => {
    expect(formatBytes(null)).toBe("—");
    expect(formatBytes(undefined)).toBe("—");
    expect(formatBytes(-1)).toBe("—");
    expect(formatBytes(Number.NaN)).toBe("—");
  });
  it("formats rates", () => {
    expect(formatRate(1024 * 1024)).toBe("1.00 MiB/s");
    expect(formatRate(-1)).toBe("—");
  });
});

describe("percent and clamp", () => {
  it("computes ratios defensively", () => {
    expect(percentOf(50, 200)).toBe(25);
    expect(percentOf(1, 0)).toBeNull();
    expect(percentOf(null, 10)).toBeNull();
    expect(formatPercent(42.34)).toBe("42.3%");
  });
  it("clamps", () => {
    expect(clamp(5, 1, 3)).toBe(3);
    expect(clamp(0, 1, 3)).toBe(1);
  });
});

describe("durations and relative time", () => {
  it("formats durations", () => {
    expect(formatDuration(45_000)).toBe("45 秒");
    expect(formatDuration(90_000)).toBe("1 分 30 秒");
    expect(formatDuration(3_600_000)).toBe("1 小时 0 分");
    expect(formatDuration(86_400_000)).toBe("1 天 0 小时");
    expect(formatDuration(null)).toBe("—");
  });
  it("formats ago strings", () => {
    const now = 1_000_000_000;
    expect(formatAgo(now - 12_000, now)).toBe("12 秒前");
    expect(formatAgo(now - 120_000, now)).toBe("2 分钟前");
    expect(formatAgo(now - 7_200_000, now)).toBe("2 小时前");
    expect(formatAgo(now - 2 * 86_400_000, now)).toBe("2 天前");
    expect(formatAgo(0, now)).toBe("从未");
  });
});
