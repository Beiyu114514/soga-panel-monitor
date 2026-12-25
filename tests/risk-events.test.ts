import { describe, expect, it } from "vitest";
import {
  BEHAVIOR_EVENT_SCORE_CAP,
  BEHAVIOR_THRESHOLDS,
  behaviorEventScore,
  btPtScore,
  detectBehaviorEvents,
} from "@/lib/shared/risk-events";

describe("behavior risk events", () => {
  it("returns no events for ordinary traffic", () => {
    expect(
      detectBehaviorEvents({ connections: 5, up: 1024, down: 1024 * 1024, distinctPorts: 2, distinctIps: 3 }),
    ).toEqual([]);
  });

  it("detects mass connections, port scan and IP scan thresholds", () => {
    const mass = detectBehaviorEvents({
      connections: BEHAVIOR_THRESHOLDS.massConnections,
      up: 0,
      down: 0,
      distinctPorts: 1,
      distinctIps: 1,
    });
    expect(mass.map((e) => e.category)).toEqual(["mass_connections"]);

    const scans = detectBehaviorEvents({
      connections: 30,
      up: 1000,
      down: 100 * 1024 * 1024,
      distinctPorts: BEHAVIOR_THRESHOLDS.portScanPorts,
      distinctIps: BEHAVIOR_THRESHOLDS.ipScanIps,
    });
    expect(scans.map((e) => e.category)).toEqual(["port_scan", "ip_scan"]);
    expect(scans.every((e) => e.score > 0 && e.detail.length > 0)).toBe(true);
  });

  it("scores upload-heavy peer-to-peer traffic as BT/PT high score", () => {
    const metrics = { connections: 100, up: 200 * 1024 * 1024, down: 50 * 1024 * 1024, distinctPorts: 2, distinctIps: 5 };
    expect(btPtScore(metrics)).toBeGreaterThanOrEqual(BEHAVIOR_THRESHOLDS.btPtScore);
    expect(detectBehaviorEvents(metrics).map((e) => e.category)).toContain("bt_pt");

    const normal = { connections: 100, up: 10 * 1024 * 1024, down: 500 * 1024 * 1024 };
    expect(btPtScore(normal)).toBeLessThan(BEHAVIOR_THRESHOLDS.btPtScore);
    expect(detectBehaviorEvents(normal).map((e) => e.category)).not.toContain("bt_pt");

    // Few connections or low upload volume should not trigger bt_pt even when btPtScore >= 70.
    const tooFewConns = { connections: 5, up: 100 * 1024 * 1024, down: 10 * 1024 * 1024 };
    expect(btPtScore(tooFewConns)).toBeGreaterThanOrEqual(BEHAVIOR_THRESHOLDS.btPtScore);
    expect(detectBehaviorEvents(tooFewConns).map((e) => e.category)).not.toContain("bt_pt");

    const tooLittleUp = { connections: 99, up: 5 * 1024 * 1024, down: 1024 * 1024 };
    expect(btPtScore(tooLittleUp)).toBeGreaterThanOrEqual(BEHAVIOR_THRESHOLDS.btPtScore);
    expect(detectBehaviorEvents(tooLittleUp).map((e) => e.category)).not.toContain("bt_pt");
  });

  it("caps combined behavior event score", () => {
    expect(behaviorEventScore(["bt_pt", "mass_connections", "port_scan", "ip_scan"])).toBe(
      BEHAVIOR_EVENT_SCORE_CAP,
    );
    expect(behaviorEventScore(["port_scan"])).toBe(20);
    expect(behaviorEventScore([])).toBe(0);
  });
});
