import { isValidDomain, normalizeDomain } from "@/lib/shared/risk";

export type DomainListFormat = "plain" | "hosts" | "adblock" | "csv" | "json";

export type ParsedDomainList = {
  /** Unique, normalised lower-case (punycode) domains. */
  domains: string[];
  /** Non-empty, non-comment input lines considered. */
  lines: number;
  /** Lines that did not yield a valid domain. */
  skipped: number;
};

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const IGNORED_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "broadcasthost",
]);

function toAsciiHost(raw: string): string | null {
  let host = raw.trim().toLowerCase();
  if (!host) return null;
  // Strip a trailing comment / whitespace token.
  host = host.split(/[\s,]+/)[0] ?? "";
  if (!host) return null;
  if (host.includes("://")) {
    try {
      host = new URL(host).hostname;
    } catch {
      return null;
    }
  }
  host = host
    .replace(/^\|\|/, "")
    .replace(/^@@/, "")
    .replace(/^\*\./, "")
    .replace(/^\.+/, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
  if (!host || host.startsWith("[") || host.includes(":")) return null;
  if (IPV4_RE.test(host)) return null;
  if (/[^\x00-\x7f]/.test(host)) {
    try {
      host = new URL(`http://${host}`).hostname;
    } catch {
      return null;
    }
  }
  const d = normalizeDomain(host);
  if (d.length > 253 || IGNORED_HOSTS.has(d) || !isValidDomain(d)) return null;
  return d;
}

function csvFirstField(line: string): string {
  const trimmed = line.trim();
  if (!trimmed.startsWith('"')) return (trimmed.split(",", 1)[0] ?? "").trim();
  let out = "";
  for (let i = 1; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '"') {
      if (trimmed[i + 1] === '"') {
        out += '"';
        i++;
        continue;
      }
      break;
    }
    out += ch;
  }
  return out.trim();
}

function extractLineDomain(line: string, format: Exclude<DomainListFormat, "json">): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) return null;
  if (trimmed.startsWith("!") || trimmed.startsWith("[")) return null;
  if (format === "adblock") {
    if (trimmed.startsWith("@@")) return null;
    if (!trimmed.startsWith("||")) return null;
    const match = /^\|\|([^/^$|\s]+)\^(?:\$([^\s]+))?/.exec(trimmed);
    if (!match) return null;
    if (match[2] && match[2].split(",").some((opt) => opt.trim().toLowerCase() === "badfilter")) return null;
    return toAsciiHost(match[1]);
  }
  if (format === "hosts") {
    const stripped = trimmed.replace(/^(?:0\.0\.0\.0|127\.0\.0\.1|::1?)\s+/, "");
    return toAsciiHost(stripped);
  }
  if (format === "csv") return toAsciiHost(csvFirstField(trimmed));
  return toAsciiHost(trimmed);
}

/**
 * Convert a downloaded public domain list into normalised, deduplicated
 * domains. Supports plain domain lines, hosts files, Adblock `||domain^` rules,
 * CSV (first column is the domain) and JSON `string[]` payloads.
 */
export function parseDomainListText(text: string, format: DomainListFormat = "plain"): ParsedDomainList {
  const cleanText = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rawItems: string[] = [];
  if (format === "json") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(cleanText);
    } catch {
      parsed = null;
    }
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object"
        ? ((parsed as { blacklist?: unknown; domains?: unknown }).blacklist ??
          (parsed as { blacklist?: unknown; domains?: unknown }).domains)
        : null;
    if (Array.isArray(list)) {
      for (const item of list) if (typeof item === "string") rawItems.push(item);
    }
    const seen = new Set<string>();
    const domains: string[] = [];
    let skipped = 0;
    for (const item of rawItems) {
      const d = toAsciiHost(item);
      if (!d) {
        skipped++;
        continue;
      }
      if (seen.has(d)) continue;
      seen.add(d);
      domains.push(d);
    }
    return { domains, lines: rawItems.length, skipped };
  }

  let lines = 0;
  let skipped = 0;
  const seen = new Set<string>();
  const domains: string[] = [];
  for (const line of cleanText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) continue;
    if (format === "adblock" && (trimmed.startsWith("!") || trimmed.startsWith("["))) continue;
    lines++;
    const d = extractLineDomain(trimmed, format);
    if (!d) {
      skipped++;
      continue;
    }
    if (seen.has(d)) continue;
    seen.add(d);
    domains.push(d);
  }
  return { domains, lines, skipped };
}
