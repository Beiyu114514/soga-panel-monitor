import { describe, expect, it } from "vitest";
import { parseSogaNodeIds, redactConfigLines } from "@/lib/shared/soga-config";

describe("parseSogaNodeIds", () => {
  it("parses v2 single and multi node ids", () => {
    expect(parseSogaNodeIds("server_type=vless\nnode_id=35")).toEqual([35]);
    expect(parseSogaNodeIds("server_type=vless\nnode_id=65,87")).toEqual([65, 87]);
  });
  it("parses v3 nodes= forms", () => {
    expect(parseSogaNodeIds("nodes=vmess:1,2;ss:3")).toEqual([1, 2, 3]);
    expect(parseSogaNodeIds("nodes=65, 87")).toEqual([65, 87]);
    expect(parseSogaNodeIds("nodes=vless:4")).toEqual([4]);
  });
  it("deduplicates and ignores malformed values", () => {
    expect(parseSogaNodeIds("node_id=1,1,2\nnodes=tx:2,3")).toEqual([1, 2, 3]);
    expect(parseSogaNodeIds("node_id=abc\nnodes=x:y")).toEqual([]);
    expect(parseSogaNodeIds("")).toEqual([]);
  });
});

describe("redactConfigLines", () => {
  it("masks secret-looking keys only", () => {
    const lines = redactConfigLines(
      [
        "# comment",
        "soga_key=ZNfL0pir",
        "webapi_key=abcd",
        "webapi_url=https://panel.example.com",
        "api=webapi",
        "ssh_password=x",
        "auth_token=y",
        "dns_strategy=ipv4_only",
        "node_id=35",
      ].join("\n"),
    );
    const byKey = Object.fromEntries(lines.map((l) => [l.key, l]));
    expect(byKey.soga_key.masked).toBe(true);
    expect(byKey.soga_key.value).toBe("••••••••");
    expect(byKey.webapi_key.masked).toBe(true);
    expect(byKey.ssh_password.masked).toBe(true);
    expect(byKey.auth_token.masked).toBe(true);
    expect(byKey.webapi_url.masked).toBe(false);
    expect(byKey.webapi_url.value).toBe("https://panel.example.com");
    expect(byKey.api.masked).toBe(false);
    expect(byKey.dns_strategy.masked).toBe(false);
    expect(byKey.node_id.value).toBe("35");
    expect(lines.some((l) => l.value === "ZNfL0pir")).toBe(false);
  });

  it("keeps blank and non key-value lines safely", () => {
    const lines = redactConfigLines("\n  \nplain-line\nempty=\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({ key: "", value: "plain-line", masked: false });
    expect(lines[1]).toEqual({ key: "empty", value: "", masked: false });
  });
});
