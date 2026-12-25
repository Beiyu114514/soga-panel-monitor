import { describe, expect, it } from "vitest";
import { parseDomainListText } from "@/lib/shared/domain-list";
import {
  DEFAULT_DOMAIN_SYNC_SETTINGS,
  DOMAIN_SOURCES,
  normalizeDomainSyncSettings,
} from "@/lib/shared/domain-sources";

describe("domain list conversion", () => {
  it("parses plain domain lists, URLs, IDN and deduplicates", () => {
    const parsed = parseDomainListText(`
# comment
// another comment
example.com
WWW.Example.com.
https://url.example.org/path?x=1
port.example.net:443
新竹物流2.top
127.0.0.1
bad_domain.com
example.com,ignored-category
`);
    expect(parsed.domains).toContain("example.com");
    expect(parsed.domains).toContain("www.example.com");
    expect(parsed.domains).toContain("url.example.org");
    expect(parsed.domains).toContain("port.example.net");
    expect(parsed.domains.some((d) => d.startsWith("xn--"))).toBe(true);
    expect(parsed.domains).not.toContain("127.0.0.1");
    expect(parsed.domains).not.toContain("bad_domain.com");
    expect(new Set(parsed.domains).size).toBe(parsed.domains.length);
  });

  it("converts hosts, Adblock and JSON formats", () => {
    const hosts = parseDomainListText(
      `
127.0.0.1 localhost
0.0.0.0 ads.example.com
:: tracker.example.net
0.0.0.0 ads.example.com
`,
      "hosts",
    );
    expect(hosts.domains).toEqual(["ads.example.com", "tracker.example.net"]);

    const adblock = parseDomainListText(
      `
! header
||ads.example.com^
||tracker.example.net^$third-party
@@||allow.example.com^
example.com##.banner
||path.example.org/ads.js
||ads.example.com^
`,
      "adblock",
    );
    expect(adblock.domains).toEqual(["ads.example.com", "tracker.example.net"]);

    const json = parseDomainListText(
      JSON.stringify({ blacklist: ["scam.example.com", "SCAM.example.com", "not a domain", "wallet.example.net"] }),
      "json",
    );
    expect(json.domains).toEqual(["scam.example.com", "wallet.example.net"]);
  });

  it("normalises sync settings and falls back to defaults for bad input", () => {
    expect(DOMAIN_SOURCES.length).toBeGreaterThanOrEqual(6);
    expect(DEFAULT_DOMAIN_SYNC_SETTINGS.sourceIds.length).toBe(DOMAIN_SOURCES.length);
    expect(normalizeDomainSyncSettings({ enabled: "yes", intervalHours: 1, sourceIds: ["unknown"] })).toEqual({
      enabled: true,
      intervalHours: 24,
      sourceIds: DEFAULT_DOMAIN_SYNC_SETTINGS.sourceIds,
    });
    expect(
      normalizeDomainSyncSettings({ enabled: false, intervalHours: 6, sourceIds: ["gaso", "gaso", "unknown"] }),
    ).toEqual({ enabled: false, intervalHours: 6, sourceIds: ["gaso"] });
  });
});
