import { describe, expect, it } from "vitest";
import {
  domainSuffixes,
  isValidDomain,
  normalizeDomain,
  parseDomainList,
  riskLevel,
  scoreRisk,
  type RiskInput,
} from "@/lib/shared/risk";

function input(patch: Partial<RiskInput> = {}): RiskInput {
  return {
    connections: 100,
    trackerConnections: 10,
    trackerDomains: 2,
    distinctHosts: 20,
    up: 1024,
    down: 1024 * 1024,
    ...patch,
  };
}

describe("scoreRisk", () => {
  it("scores zero when no tracker domain is matched", () => {
    const r = scoreRisk(input({ trackerConnections: 0, trackerDomains: 0 }));
    expect(r.score).toBe(0);
    expect(r.level).toBe("normal");
    expect(r.trackerShare).toBe(0);
    expect(r.reasons).toHaveLength(0);
  });

  it("produces a bounded score with an explainable breakdown", () => {
    const r = scoreRisk(input());
    expect(r.score).toBeGreaterThan(0);
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.breakdown).toHaveLength(10);
    expect(Math.round(r.breakdown.reduce((a, b) => a + b.score, 0))).toBe(r.score);
    expect(r.reasons.some((x) => x.code === "tracker")).toBe(true);
    expect(r.trackerShare).toBeCloseTo(0.1);
  });

  it("scores heavy serious tracker traffic as critical and bounds the score", () => {
    const r = scoreRisk(
      input({
        connections: 40_000,
        trackerConnections: 40_000,
        trackerDomains: 60,
        highRiskDomains: 60,
        distinctHosts: 500,
        up: 100 * 1024 * 1024,
        down: 1024 * 1024,
        categories: { malware: 30_000, phishing: 10_000 },
      }),
    );
    expect(r.score).toBe(90);
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.level).toBe("critical");
    expect(r.reasons.some((x) => x.code === "category")).toBe(true);
    expect(r.reasons.some((x) => x.code === "upload")).toBe(true);
  });

  it("scores behavior categories as high-risk even without domain hits", () => {
    const r = scoreRisk(
      input({
        connections: 30,
        trackerConnections: 0,
        trackerDomains: 0,
        distinctHosts: 30,
        up: 60 * 1024 * 1024,
        down: 40 * 1024 * 1024,
        behaviorEvents: ["port_scan", "ip_scan"],
      }),
    );
    expect(r.breakdown.find((b) => b.key === "behavior")?.score).toBe(40);
    expect(r.score).toBeGreaterThan(0);
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.reasons.some((x) => x.code === "behavior")).toBe(true);
  });

  it("ranks high-risk hits above a much larger public blocklist volume", () => {
    const publicOnly = scoreRisk(
      input({
        connections: 1000,
        trackerConnections: 500,
        trackerDomains: 20,
        distinctHosts: 100,
        categories: { ads: 500 },
      }),
    );
    const serious = scoreRisk(
      input({
        connections: 1000,
        trackerConnections: 5,
        trackerDomains: 1,
        highRiskDomains: 1,
        distinctHosts: 100,
        categories: { fraud: 5 },
      }),
    );
    expect(publicOnly.score).toBeLessThanOrEqual(20);
    expect(serious.score).toBeGreaterThan(publicOnly.score);
    expect(serious.breakdown.find((b) => b.key === "highRiskVolume")?.score).toBeGreaterThan(0);
    expect(serious.breakdown.find((b) => b.key === "blocklistVolume")?.score).toBe(0);
  });

  it("does not count tracker connections above total connections for share", () => {
    const r = scoreRisk(input({ connections: 2, trackerConnections: 9, trackerDomains: 1 }));
    expect(r.trackerShare).toBe(1);
    expect(r.score).toBeLessThanOrEqual(100);
  });

  it("treats fraud, scam and gambling categories as high risk", () => {
    for (const categories of [{ fraud: 1 }, { scam: 1 }, { gambling: 1 }] as const) {
      const r = scoreRisk(input({ trackerConnections: 1, trackerDomains: 1, categories }));
      const category = r.breakdown.find((b) => b.key === "category");
      expect(category?.score).toBe(5);
      expect(r.reasons.some((x) => x.code === "category")).toBe(true);
    }
  });

  it("keeps card/3DS hits as an informational, low-weight category", () => {
    const r = scoreRisk(input({ trackerConnections: 2, trackerDomains: 1, categories: { card3ds: 2 } }));
    expect(r.breakdown.find((b) => b.key === "category")?.score).toBe(0);
    expect(r.breakdown.find((b) => b.key === "blocklistVolume")?.score).toBeGreaterThan(0);
    expect(r.reasons.some((x) => x.code === "category")).toBe(false);
    expect(r.score).toBeLessThanOrEqual(20);
  });

  it("reports non-high-risk baseline share separately from total tracker share", () => {
    const r = scoreRisk(
      input({
        connections: 100,
        trackerConnections: 100,
        trackerDomains: 2,
        highRiskDomains: 1,
        categories: { malware: 99, ads: 1 },
      }),
    );
    const trackerReason = r.reasons.find((x) => x.code === "tracker");
    expect(trackerReason?.detail).toContain("占比 1.0%");
    expect(trackerReason?.detail).not.toContain("占比 100.0%");
  });

  it("classifies levels at the documented thresholds", () => {
    expect(riskLevel(0)).toBe("normal");
    expect(riskLevel(1)).toBe("low");
    expect(riskLevel(30)).toBe("medium");
    expect(riskLevel(55)).toBe("high");
    expect(riskLevel(80)).toBe("critical");
  });
});

describe("domain helpers", () => {
  it("normalises hosts and validates domains", () => {
    expect(normalizeDomain("  WWW.Example.COM.:443 ")).toBe("www.example.com");
    expect(isValidDomain("example.com")).toBe(true);
    expect(isValidDomain("a.b-c.example")).toBe(true);
    expect(isValidDomain("localhost")).toBe(false);
    expect(isValidDomain("bad_domain.com")).toBe(false);
  });

  it("returns suffix candidates from most to least specific", () => {
    expect(domainSuffixes("a.b.example.com")).toEqual(["a.b.example.com", "b.example.com", "example.com"]);
    expect(domainSuffixes("example.com")).toEqual(["example.com"]);
  });

  it("parses hosts files, comments and optional categories", () => {
    const list = parseDomainList(`
# comment
0.0.0.0 ads.example.com
127.0.0.1 tracker.example.net,analytics
fraud.example.com,fraud
scam.example.net,scam
plain.example.org
bad line with spaces
plain.example.org
invalid
    `);
    expect(list).toEqual([
      { domain: "ads.example.com", category: undefined },
      { domain: "tracker.example.net", category: "analytics" },
      { domain: "fraud.example.com", category: "fraud" },
      { domain: "scam.example.net", category: "scam" },
      { domain: "plain.example.org", category: undefined },
    ]);
  });
});
