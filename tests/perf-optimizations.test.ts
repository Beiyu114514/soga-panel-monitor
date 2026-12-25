import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  closeDb,
  ensureTrackerDomains,
  invalidateTrackerDomainsCache,
  matchTracker,
  openDb,
  replaceTrackerDomains,
  trackerDomainCount,
} from "@/lib/server/db";
import { clearMemo, invalidateMemoPrefix, memo } from "@/lib/server/memo";
import { scoreRisk, scoreRiskValue, type RiskInput } from "@/lib/shared/risk";
import { formatAxisTime, formatClock, formatCount, formatDateTime, formatShortDateTime } from "@/lib/shared/format";

describe("tracker matching and incremental sync (P0/P2)", () => {
  let tmpDir = "";
  let dbFile = "";
  let listFile = "";
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "soga-perf-test-"));
    dbFile = path.join(tmpDir, "test.db");
    listFile = path.join(tmpDir, "public-domains.txt");
    for (const key of ["SOGA_DB_PATH", "SOGA_TRACKER_LIST", "SOGA_TRACKER_SEED", "SOGA_DB_DISABLED"]) {
      savedEnv[key] = process.env[key];
    }
    process.env.SOGA_DB_PATH = dbFile;
    process.env.SOGA_TRACKER_LIST = listFile;
    delete process.env.SOGA_TRACKER_SEED;
    delete process.env.SOGA_DB_DISABLED;
    closeDb();
  });

  afterEach(() => {
    closeDb();
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("matches exact and suffix domains via SQLite PK + LRU cache and invalidates on updates", () => {
    fs.writeFileSync(listFile, "evil.example,malware\nads.test,ads\n", "utf8");
    const first = ensureTrackerDomains();
    expect(first.loaded).toBe(true);
    expect(first.error).toBeNull();
    expect(trackerDomainCount()).toBe(first.count);

    // Warm call skips SQL reload when mtime+size is unchanged.
    const second = ensureTrackerDomains();
    expect(second.loaded).toBe(false);
    expect(second.count).toBe(first.count);

    // Exact, subdomain, port, trailing dot, non-match, and IP checks.
    expect(matchTracker("evil.example")).toEqual({ category: "malware", domain: "evil.example" });
    expect(matchTracker("sub.a.evil.example:443")).toEqual({ category: "malware", domain: "evil.example" });
    expect(matchTracker("sub.a.evil.example.")).toEqual({ category: "malware", domain: "evil.example" });
    expect(matchTracker("clean.example")).toBeNull();
    expect(matchTracker("1.2.3.4")).toBeNull();
    expect(matchTracker("[::1]")).toBeNull();

    // Cached hit still returns the same match; incremental replaceTrackerDomains updates and invalidates cache.
    expect(matchTracker("sub.a.evil.example")).toEqual({ category: "malware", domain: "evil.example" });

    // Preserve non-bundled manual entries across incremental bundled sync.
    openDb()
      .prepare("INSERT INTO tracker_domains (domain, category, source, updated_at) VALUES (?, ?, 'local', ?)")
      .run("manual.local.test", "fraud", Date.now());

    const nextMap = new Map<string, string | null>([
      ["evil.example", "phishing"], // category changed
      ["fresh.scam.test", "scam"], // newly added; ads.test removed
    ]);
    const replaced = replaceTrackerDomains(nextMap, listFile);
    expect(replaced.error).toBeNull();

    expect(matchTracker("sub.a.evil.example")).toEqual({ category: "phishing", domain: "evil.example" });
    expect(matchTracker("ads.test")).toBeNull();
    expect(matchTracker("x.fresh.scam.test")).toEqual({ category: "scam", domain: "fresh.scam.test" });
    expect(matchTracker("manual.local.test")).toEqual({ category: "fraud", domain: "manual.local.test" });

    invalidateTrackerDomainsCache();
    expect(matchTracker("x.fresh.scam.test")).toEqual({ category: "scam", domain: "fresh.scam.test" });
  });

  it("enables PRAGMA temp_store = MEMORY and creates samples_node index", () => {
    const db = openDb();
    const tempStore = db.prepare("PRAGMA temp_store").get() as { temp_store?: number };
    expect(tempStore.temp_store).toBe(2); // 2 = MEMORY
    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'samples'")
      .all()
      .map((r) => String((r as { name: string }).name));
    expect(indexes).toContain("samples_node");
  });
});

describe("memo LRU eviction and prefix invalidation", () => {
  beforeEach(() => clearMemo());
  afterEach(() => clearMemo());

  it("retains hot keys via LRU order and invalidates only matching prefixes", async () => {
    await memo("awareness:1h", 60_000, async () => "a1");
    await memo("awareness:24h", 60_000, async () => "a24");
    await memo("panel:status", 60_000, async () => "ok");

    let calls = 0;
    const hit = await memo("awareness:1h", 60_000, async () => {
      calls++;
      return "new";
    });
    expect(hit.data).toBe("a1");
    expect(calls).toBe(0);

    invalidateMemoPrefix("awareness:");
    const afterInvalid = await memo("awareness:1h", 60_000, async () => {
      calls++;
      return "refreshed";
    });
    expect(afterInvalid.data).toBe("refreshed");
    expect(calls).toBe(1);

    // Unrelated prefix remains cached.
    let panelCalls = 0;
    const panelHit = await memo("panel:status", 60_000, async () => {
      panelCalls++;
      return "stale";
    });
    expect(panelHit.data).toBe("ok");
    expect(panelCalls).toBe(0);
  });

  it("does not allow an in-flight promise invalidated by invalidateMemoPrefix to poison the cache", async () => {
    let resolveStale!: (v: string) => void;
    const stalePromise = memo(
      "awareness:race",
      60_000,
      () =>
        new Promise<string>((resolve) => {
          resolveStale = resolve;
        }),
    );

    // Collector writes new data while the older awareness query is still in-flight.
    invalidateMemoPrefix("awareness:");
    resolveStale("stale-value");
    await stalePromise;

    // Subsequent call must NOT receive "stale-value" from cache.
    const next = await memo("awareness:race", 60_000, async () => "fresh-value");
    expect(next.data).toBe("fresh-value");
  });

  it("does not allow a slower superseded promise to overwrite a fresh:true result", async () => {
    let resolveSlow!: (v: string) => void;
    const slow = memo(
      "panel:race",
      60_000,
      () =>
        new Promise<string>((resolve) => {
          resolveSlow = resolve;
        }),
    );

    const fast = await memo("panel:race", 60_000, async () => "fresh-fast", { fresh: true });
    expect(fast.data).toBe("fresh-fast");

    resolveSlow("old-slow");
    await slow;

    const cached = await memo("panel:race", 60_000, async () => "should-not-run");
    expect(cached.data).toBe("fresh-fast");
  });
});

describe("scoreRiskValue parity with scoreRisk", () => {
  const cases: RiskInput[] = [
    { connections: 0, trackerConnections: 0, trackerDomains: 0, distinctHosts: 0, up: 0, down: 0 },
    { connections: 100, trackerConnections: 0, trackerDomains: 0, distinctHosts: 30, up: 50_000_000, down: 1_000_000 },
    { connections: 50, trackerConnections: 12, trackerDomains: 3, distinctHosts: 20, up: 2_000_000, down: 1_000_000 },
    {
      connections: 80,
      trackerConnections: 25,
      trackerDomains: 4,
      distinctHosts: 15,
      up: 5_000_000,
      down: 2_000_000,
      highRiskDomains: 2,
      categories: { malware: 5, phishing: 3, ads: 17 },
    },
    {
      connections: 600,
      trackerConnections: 0,
      trackerDomains: 0,
      distinctHosts: 40,
      up: 200_000_000,
      down: 10_000_000,
      behaviorEvents: ["bt_pt", "mass_connections", "port_scan"],
    },
    {
      connections: 200,
      trackerConnections: 150,
      trackerDomains: 10,
      distinctHosts: 80,
      up: 50_000_000,
      down: 5_000_000,
      highRiskDomains: 6,
      categories: { malware: 60, fraud: 40, gambling: 50 },
      behaviorEvents: ["ip_scan"],
    },
  ];

  it("produces identical scores for all test vectors", () => {
    for (const input of cases) {
      expect(scoreRiskValue(input)).toBe(scoreRisk(input).score);
    }
  });
});

describe("singleton formatters preserve exact formatting", () => {
  it("formats counts and timestamps consistently", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(1234567)).toBe("1,234,567");
    expect(formatCount(null)).toBe("—");

    // 2026-01-15T08:05:09Z -> 2026-01-15 16:05:09 in Asia/Shanghai (UTC+8)
    const ts = Date.UTC(2026, 0, 15, 8, 5, 9);
    expect(formatDateTime(ts)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(formatShortDateTime(ts)).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(formatClock(ts)).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(formatAxisTime(ts, 3_600_000)).toMatch(/^\d{2}:\d{2}$/);
    expect(formatAxisTime(ts, 72 * 3_600_000)).toMatch(/^\d{2}-\d{2} \d{2}:00$/);
  });

  it("falls back safely instead of throwing at import time when NEXT_PUBLIC_TZ is invalid", async () => {
    const prev = process.env.NEXT_PUBLIC_TZ;
    process.env.NEXT_PUBLIC_TZ = "Invalid/Timezone_XYZ";
    vi.resetModules();
    try {
      const mod = await import("@/lib/shared/format");
      const ts = Date.UTC(2026, 0, 15, 8, 5, 9);
      expect(mod.formatDateTime(ts)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(mod.formatShortDateTime(ts)).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/);
      expect(mod.tzLabel()).toBe("Invalid/Timezone_XYZ");
    } finally {
      if (prev === undefined) delete process.env.NEXT_PUBLIC_TZ;
      else process.env.NEXT_PUBLIC_TZ = prev;
      vi.resetModules();
    }
  });
});
