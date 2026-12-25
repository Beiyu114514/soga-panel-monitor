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
127.0.0.1 localhost.localdomain
0.0.0.0 broadcasthost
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
[Adblock Plus 2.0]
||ads.example.com^
||tracker.example.net^$third-party
||disabled.example.net^$badfilter
||disabled2.example.net^$third-party,badfilter
@@||allow.example.com^
example.com##.banner
||path.example.org/ads.js
||ads.example.com^
`,
      "adblock",
    );
    expect(adblock.domains).toEqual(["ads.example.com", "tracker.example.net"]);

    const json = parseDomainListText(
      "\uFEFF" +
        JSON.stringify({ blacklist: ["scam.example.com", "SCAM.example.com", "not a domain", "wallet.example.net"] }),
      "json",
    );
    expect(json.domains).toEqual(["scam.example.com", "wallet.example.net"]);

    const csv = parseDomainListText(
      `\uFEFF"0eaf.cardinalcommerce.com","443","ae","['216.150.133.235']"
"3dss.visa.com","443","us","['1.2.3.4']"
"0eaf.cardinalcommerce.com","443","am","['216.150.133.235']"
plain-bank.example","443","cn",""
invalid
`,
      "csv",
    );
    expect(csv.domains).toEqual(["0eaf.cardinalcommerce.com", "3dss.visa.com"]);
  });

  it("registers Necurs, gambling and card/3DS rule sources", () => {
    const ids = DOMAIN_SOURCES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ["necurs", "blocklistproject-gambling", "hagezi-gambling", "card3ds-builtin", "cloudipsp-acs"]) {
      expect(ids).toContain(id);
    }
    const builtin = DOMAIN_SOURCES.find((s) => s.id === "card3ds-builtin");
    expect(builtin?.category).toBe("card3ds");
    expect(builtin?.inlineDomains?.length).toBeGreaterThan(0);
    expect(DOMAIN_SOURCES.find((s) => s.id === "necurs")?.category).toBe("malware");
    expect(DOMAIN_SOURCES.find((s) => s.id === "blocklistproject-gambling")?.category).toBe("gambling");
    expect(DOMAIN_SOURCES.find((s) => s.id === "cloudipsp-acs")?.files[0]?.format).toBe("csv");
    expect(DEFAULT_DOMAIN_SYNC_SETTINGS.sourceIds).toContain("necurs");
    expect(DEFAULT_DOMAIN_SYNC_SETTINGS.sourceIds).toContain("blocklistproject-gambling");
    expect(DEFAULT_DOMAIN_SYNC_SETTINGS.sourceIds).toContain("card3ds-builtin");
    expect(DEFAULT_DOMAIN_SYNC_SETTINGS.sourceIds).not.toContain("hagezi-gambling");
    for (const id of DEFAULT_DOMAIN_SYNC_SETTINGS.sourceIds) expect(ids).toContain(id);
    expect(DOMAIN_SOURCES.find((s) => s.id === "hagezi-gambling")?.defaultEnabled).toBe(false);
  });

  it("normalises sync settings and falls back to defaults for bad input", () => {
    expect(DOMAIN_SOURCES.length).toBeGreaterThanOrEqual(10);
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
