import "server-only";

/**
 * Public demo instances run against a mock panel with synthetic data. In that
 * mode the write-ish endpoints (MCP endpoint/key, manual collection, URL
 * probing) are refused so the instance can be shared without an operator.
 */
export function isDemoMode(): boolean {
  return process.env.DEMO_MODE === "1";
}
