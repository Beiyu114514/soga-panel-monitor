import { describe, expect, it } from "vitest";
import { accessBaseArgs, accessWindow, clampPage, maxPagesFor, parseAccessQuery } from "@/lib/shared/access-params";

describe("parseAccessQuery", () => {
  it("applies defaults", () => {
    const q = parseAccessQuery(new URLSearchParams());
    expect(q).toMatchObject({
      range: "1h",
      nodeId: null,
      host: "",
      hostMode: "contains",
      network: "",
      port: null,
      userId: null,
      sort: "start_time",
      desc: true,
      page: 1,
      pageSize: 50,
    });
  });

  it("parses filters and clamps invalid values", () => {
    const q = parseAccessQuery(
      new URLSearchParams({
        range: "24h",
        node: "18",
        host: "  twimg.com ",
        mode: "suffix",
        network: "udp",
        port: "443",
        user: "45761",
        ip: "1.2.3.",
        minDown: String(10 * 1024 * 1024),
        sort: "traffic",
        desc: "0",
        page: "3",
        size: "100",
      }),
    );
    expect(q).toMatchObject({
      range: "24h",
      nodeId: 18,
      host: "twimg.com",
      hostMode: "suffix",
      network: "udp",
      port: 443,
      userId: 45761,
      ipPrefix: "1.2.3.",
      minDown: 10 * 1024 * 1024,
      sort: "traffic",
      desc: false,
      page: 3,
      pageSize: 100,
    });
  });

  it("falls back for nonsense input", () => {
    const q = parseAccessQuery(
      new URLSearchParams({ range: "7d", node: "x", mode: "regex", network: "icmp", sort: "host", page: "-1", size: "999" }),
    );
    expect(q.range).toBe("1h");
    expect(q.nodeId).toBeNull();
    expect(q.hostMode).toBe("contains");
    expect(q.network).toBe("");
    expect(q.sort).toBe("start_time");
    expect(q.page).toBe(1);
    expect(q.pageSize).toBe(50);
  });

  it("clamps ports and caps integers", () => {
    const q = parseAccessQuery(new URLSearchParams({ port: "70000", user: "99999999999999999999999" }));
    expect(q.port).toBe(65535);
    expect(q.userId).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe("accessWindow", () => {
  it("keeps every window strictly under the 24h MCP limit", () => {
    const now = 1_800_000_123_456;
    for (const range of ["15m", "1h", "6h", "24h"] as const) {
      const w = accessWindow(range, now);
      expect(w.to - w.from).toBeLessThan(24 * 3600 * 1000);
      expect(w.to % 30_000).toBe(0);
    }
  });
});

describe("paging", () => {
  it("enforces page * page_size <= 2000", () => {
    expect(maxPagesFor(50)).toBe(40);
    expect(maxPagesFor(100)).toBe(20);
    expect(clampPage(999, 50)).toBe(40);
    expect(clampPage(0, 50)).toBe(1);
  });
});

describe("accessBaseArgs", () => {
  it("maps all filters to MCP argument names", () => {
    const args = accessBaseArgs(
      {
        host: "video.twimg.com",
        hostMode: "exact",
        network: "tcp",
        port: 443,
        userId: 42,
        ipPrefix: "1.2.",
        minDown: 1024,
      },
      1000,
      2000,
      [35, 9],
    );
    expect(args).toMatchObject({
      start_from: 1000,
      start_to: 2000,
      host: "video.twimg.com",
      host_mode: "exact",
      networks: ["tcp"],
      dest_ports: [443],
      user_ids: [42],
      user_ip: "1.2.",
      min_down: 1024,
      node_ids: [35, 9],
    });
  });

  it("omits empty filters", () => {
    const args = accessBaseArgs(
      { host: "", hostMode: "contains", network: "", port: null, userId: null, ipPrefix: "", minDown: null },
      1,
      2,
      [],
    );
    expect(args).toEqual({ start_from: 1, start_to: 2 });
  });
});
