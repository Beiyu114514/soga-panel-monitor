import { describe, expect, it } from "vitest";
import { parseAwarenessQuery } from "@/lib/shared/awareness-params";

describe("parseAwarenessQuery", () => {
  it("applies defaults", () => {
    expect(parseAwarenessQuery(new URLSearchParams())).toEqual({
      range: "1h",
      limit: 10,
      search: "",
      minScore: 0,
    });
  });

  it("accepts 3d and clamps values", () => {
    const q = parseAwarenessQuery(
      new URLSearchParams({ range: "3d", limit: "500", search: "  1.2.3.4  ", minScore: "-5" }),
    );
    expect(q.range).toBe("3d");
    expect(q.limit).toBe(100);
    expect(q.search).toBe("1.2.3.4");
    expect(q.minScore).toBe(0);
  });

  it("rejects unknown ranges and truncates long search text", () => {
    const q = parseAwarenessQuery(new URLSearchParams({ range: "7d", minScore: "999", search: "x".repeat(200) }));
    expect(q.range).toBe("1h");
    expect(q.minScore).toBe(100);
    expect(q.search).toHaveLength(100);
  });
});
