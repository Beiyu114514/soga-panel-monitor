import { describe, expect, it } from "vitest";
import type { NodeDTO } from "@/lib/shared/dto";
import {
  computeFleetIssues,
  computeFleetSummary,
  computeNodeIssues,
  DEFAULT_THRESHOLDS,
  normalizeThresholds,
} from "@/lib/shared/health";

const NOW = 1_800_000_000_000;

function node(overrides: Partial<NodeDTO> = {}): NodeDTO {
  return {
    id: 1,
    name: "hk a1",
    remark: "",
    groups: [],
    online: true,
    stale: false,
    reportAt: NOW - 10_000,
    lastSeenAt: NOW - 10_000,
    checkInterval: 60,
    clientVersion: "1.3.0",
    overLimit: false,
    errorMsg: "",
    cpu: 10,
    memUsed: 100,
    memTotal: 1000,
    swapUsed: 0,
    swapTotal: 0,
    diskUsed: 100,
    diskTotal: 1000,
    loads: [0.1, 0.2, 0.3],
    uptime: 1000,
    tcp: 10,
    udp: 1,
    upBps: 100,
    downBps: 200,
    sentTotal: 1000,
    recvTotal: 2000,
    instances: [
      {
        id: 3,
        name: "vless1",
        status: "running",
        version: "v3.1.0",
        cpu: 1,
        mem: 10,
        tcp: 1,
        udp: 0,
        upBps: 1,
        downBps: 2,
        sentTotal: 1,
        recvTotal: 2,
        sogaNodeIds: [35],
        confIds: [1],
        guard: true,
        autoUpdate: true,
        confVersion: 2,
      },
    ],
    sogaNodeIds: [35],
    ...overrides,
  };
}

describe("computeFleetSummary", () => {
  it("aggregates online nodes and instance states", () => {
    const nodes = [
      node({ id: 1 }),
      node({
        id: 2,
        online: false,
        stale: false,
        reportAt: null,
        cpu: null,
        memUsed: null,
        memTotal: null,
        diskUsed: null,
        diskTotal: null,
        upBps: 0,
        downBps: 0,
        tcp: 0,
        udp: 0,
        instances: [],
      }),
      node({
        id: 3,
        cpu: 90,
        instances: [
          { ...node().instances[0], id: 9, status: "abnormal" },
          { ...node().instances[0], id: 10, status: "stopped" },
        ],
      }),
    ];
    const s = computeFleetSummary(nodes);
    expect(s.nodeTotal).toBe(3);
    expect(s.nodesOnline).toBe(2);
    expect(s.nodesOffline).toBe(1);
    expect(s.instancesTotal).toBe(3);
    expect(s.instancesRunning).toBe(1);
    expect(s.instancesAbnormal).toBe(1);
    expect(s.instancesStopped).toBe(1);
    expect(s.upBps).toBe(200);
    expect(s.downBps).toBe(400);
    expect(s.cpuAvg).toBe(50);
  });
});

describe("computeNodeIssues", () => {
  it("marks offline nodes critical and stops further checks", () => {
    const issues = computeNodeIssues(node({ online: false, reportAt: null }), DEFAULT_THRESHOLDS, "1.3.0", NOW);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("critical");
    expect(issues[0].kind).toBe("offline");
  });

  it("flags CPU, memory and disk thresholds with correct severity", () => {
    const issues = computeNodeIssues(
      node({ cpu: 85, memUsed: 900, diskUsed: 950 }),
      DEFAULT_THRESHOLDS,
      "1.3.0",
      NOW,
    );
    const byKind = Object.fromEntries(issues.map((i) => [i.kind, i]));
    expect(byKind.cpu.severity).toBe("warning");
    expect(byKind.mem.severity).toBe("warning");
    expect(byKind.disk.severity).toBe("critical");
  });

  it("flags abnormal and stopped instances", () => {
    const issues = computeNodeIssues(
      node({
        instances: [
          { ...node().instances[0], id: 3, status: "abnormal" },
          { ...node().instances[0], id: 4, status: "stopped" },
        ],
      }),
      DEFAULT_THRESHOLDS,
      "1.3.0",
      NOW,
    );
    const instanceIssues = issues.filter((i) => i.kind === "instance");
    expect(instanceIssues).toHaveLength(2);
    expect(instanceIssues.map((i) => i.severity).sort()).toEqual(["critical", "warning"]);
  });

  it("reports stale reports, client errors, over-limit and version drift", () => {
    const issues = computeNodeIssues(
      node({ stale: true, errorMsg: "collect failed", overLimit: true, clientVersion: "1.2.0" }),
      DEFAULT_THRESHOLDS,
      "1.3.0",
      NOW,
    );
    const kinds = issues.map((i) => i.kind).sort();
    expect(kinds).toEqual(["error", "over_limit", "stale", "version"]);
    expect(issues.find((i) => i.kind === "version")?.severity).toBe("info");
  });

  it("returns no issues for a healthy node", () => {
    expect(computeNodeIssues(node(), DEFAULT_THRESHOLDS, "1.3.0", NOW)).toEqual([]);
  });

  it("sorts fleet issues critical first", () => {
    const issues = computeFleetIssues(
      [node({ id: 2, stale: true }), node({ id: 1, online: false })],
      DEFAULT_THRESHOLDS,
      "1.3.0",
      NOW,
    );
    expect(issues[0].severity).toBe("critical");
    expect(issues[0].nodeId).toBe(1);
  });
});

describe("thresholds", () => {
  it("normalizes warn below crit", () => {
    const t = normalizeThresholds({ cpuWarn: 95, cpuCrit: 90, memWarn: 90, memCrit: 90, diskWarn: 99, diskCrit: 92 });
    expect(t.cpuWarn).toBe(89);
    expect(t.memWarn).toBe(89);
    expect(t.diskWarn).toBe(91);
  });
});
