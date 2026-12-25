/**
 * Extract the soga node ids an instance reports as.
 * Supports v2 (`node_id=65,87`) and v3 (`nodes=vmess:1,2;ss:3`) config forms.
 */
export function parseSogaNodeIds(config: string): number[] {
  if (!config) return [];
  const ids = new Set<number>();
  for (const rawLine of config.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "");
    const m = /^\s*(?:node_id|nodes)\s*=\s*(.+)$/.exec(line);
    if (!m) continue;
    for (const raw of m[1].split(/[;,\s]+/)) {
      const token = raw.replace(/^[a-zA-Z0-9_-]+:/, "").trim();
      if (/^\d+$/.test(token)) ids.add(Number(token));
    }
  }
  return [...ids].sort((a, b) => a - b);
}

const SENSITIVE_KEY =
  /(?:^|_)(?:key|secret|token|password|passwd|pass|auth|credential|dsn|cookie)$|key$|secret|password|passwd|token/i;
const SENSITIVE_VALUE = /[a-z][a-z0-9+.-]*:\/\/[^/\s@]+@/i;

export type RedactedLine = { key: string; value: string; masked: boolean };

/** Parse `key=value` lines and mask values whose key or value looks secret. */
export function redactConfigLines(config: string): RedactedLine[] {
  const lines: RedactedLine[] = [];
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) {
      lines.push({ key: "", value: line, masked: false });
      continue;
    }
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (SENSITIVE_KEY.test(key) || SENSITIVE_VALUE.test(value)) {
      lines.push({ key, value: "••••••••", masked: true });
    } else {
      lines.push({ key, value, masked: false });
    }
  }
  return lines;
}
