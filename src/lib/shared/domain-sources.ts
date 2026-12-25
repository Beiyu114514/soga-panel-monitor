import type { TrackerCategory } from "@/lib/shared/risk";

export type DomainSourceFormat = "plain" | "hosts" | "adblock" | "json";

export type DomainSourceFile = {
  url: string;
  /** Defaults to "plain" when omitted. */
  format?: DomainSourceFormat;
};

export type DomainSourceDef = {
  id: string;
  name: string;
  projectUrl: string;
  license: string;
  category: TrackerCategory;
  files: DomainSourceFile[];
  formatLabel: string;
  description: string;
  defaultEnabled: boolean;
};

/**
 * Server-side registry for the scheduled domain-list sync.
 *
 * Order matters: earlier sources win when the same domain appears in multiple
 * lists. Malware and source-specific financial-fraud subsets come first so a
 * domain that is both generic phishing and banking/PayPal phishing is labelled
 * `fraud`, not `phishing`.
 */
export const DOMAIN_SOURCES: DomainSourceDef[] = [
  {
    id: "shadow-malware",
    name: "ShadowWhisperer Malware",
    projectUrl: "https://github.com/ShadowWhisperer/BlockLists",
    license: "Unlicense",
    category: "malware",
    files: [
      { url: "https://raw.githubusercontent.com/ShadowWhisperer/BlockLists/master/Lists/Malware" },
    ],
    formatLabel: "纯域名",
    description: "恶意软件、劫持、PUP、重定向与远程诈骗域名。",
    defaultEnabled: true,
  },
  {
    id: "romain-banking",
    name: "romainmarcoux 银行钓鱼子源",
    projectUrl: "https://github.com/romainmarcoux/malicious-domains",
    license: "MIT",
    category: "fraud",
    files: [
      {
        url: "https://raw.githubusercontent.com/romainmarcoux/malicious-domains/main/sources/alienvault-banking-phishtank",
      },
    ],
    formatLabel: "纯域名",
    description: "AlienVault Banking PhishTank：银行金融钓鱼域名，细化归入金融诈骗。",
    defaultEnabled: true,
  },
  {
    id: "romain-paypal",
    name: "romainmarcoux PayPal 钓鱼子源",
    projectUrl: "https://github.com/romainmarcoux/malicious-domains",
    license: "MIT",
    category: "fraud",
    files: [
      {
        url: "https://raw.githubusercontent.com/romainmarcoux/malicious-domains/main/sources/alienvault-paypal-phishtank",
      },
    ],
    formatLabel: "纯域名",
    description: "AlienVault PayPal PhishTank：支付账户钓鱼域名，细化归入金融诈骗。",
    defaultEnabled: true,
  },
  {
    id: "romain-domains",
    name: "romainmarcoux 全量钓鱼库",
    projectUrl: "https://github.com/romainmarcoux/malicious-domains",
    license: "MIT",
    category: "phishing",
    files: [
      { url: "https://raw.githubusercontent.com/romainmarcoux/malicious-domains/main/full-domains-aa.txt" },
      { url: "https://raw.githubusercontent.com/romainmarcoux/malicious-domains/main/full-domains-ab.txt" },
      { url: "https://raw.githubusercontent.com/romainmarcoux/malicious-domains/main/full-domains-ac.txt" },
    ],
    formatLabel: "纯域名（分段）",
    description: "每小时聚合 OpenPhish、PhishTank、CERT.PL、URLhaus 等来源的钓鱼域名。",
    defaultEnabled: true,
  },
  {
    id: "destroylist-primary",
    name: "PhishDestroy DestroyList Primary Live",
    projectUrl: "https://github.com/phishdestroy/destroylist",
    license: "MIT",
    category: "phishing",
    files: [
      { url: "https://raw.githubusercontent.com/phishdestroy/destroylist/main/rootlist/formats/primary_active/domains.txt" },
    ],
    formatLabel: "纯域名",
    description: "人工筛选且 DNS 活跃的钓鱼根域名，已排除托管平台根域。",
    defaultEnabled: true,
  },
  {
    id: "shadow-crypto",
    name: "ShadowWhisperer Cryptocurrency",
    projectUrl: "https://github.com/ShadowWhisperer/BlockLists",
    license: "Unlicense",
    category: "fraud",
    files: [
      { url: "https://raw.githubusercontent.com/ShadowWhisperer/BlockLists/master/Lists/Cryptocurrency" },
    ],
    formatLabel: "纯域名",
    description: "比特币、以太坊、挖矿与加密资产相关诈骗/滥用域名，归入金融诈骗。",
    defaultEnabled: true,
  },
  {
    id: "gaso",
    name: "GlobalAntiScamOrg 反诈骗库",
    projectUrl: "https://github.com/elliotwutingfeng/GlobalAntiScamOrg-blocklist",
    license: "BSD-3-Clause",
    category: "scam",
    files: [
      {
        url: "https://raw.githubusercontent.com/elliotwutingfeng/GlobalAntiScamOrg-blocklist/main/global-anti-scam-org-scam-urls-pihole.txt",
      },
    ],
    formatLabel: "Pi-hole 纯域名",
    description: "Global Anti Scam Organization 公布的诈骗网站域名，每日更新。",
    defaultEnabled: true,
  },
  {
    id: "shadow-scam",
    name: "ShadowWhisperer Scam",
    projectUrl: "https://github.com/ShadowWhisperer/BlockLists",
    license: "Unlicense",
    category: "scam",
    files: [
      { url: "https://raw.githubusercontent.com/ShadowWhisperer/BlockLists/master/Lists/Scam" },
    ],
    formatLabel: "纯域名",
    description: "假货运、礼品卡、宠物/商品、虚假客服等诈骗与网络钓鱼站点。",
    defaultEnabled: true,
  },
];

export const DOMAIN_SYNC_INTERVALS = [6, 12, 24, 72] as const;

export type DomainSyncIntervalHours = (typeof DOMAIN_SYNC_INTERVALS)[number];

export type DomainSyncSettingsInput = {
  enabled: boolean;
  intervalHours: number;
  sourceIds: string[];
};

export const DEFAULT_DOMAIN_SYNC_SETTINGS: DomainSyncSettingsInput = {
  enabled: true,
  intervalHours: 24,
  sourceIds: DOMAIN_SOURCES.filter((source) => source.defaultEnabled).map((source) => source.id),
};

export function domainSourceById(id: string): DomainSourceDef | undefined {
  return DOMAIN_SOURCES.find((source) => source.id === id);
}

export function isDomainSyncInterval(value: unknown): value is DomainSyncIntervalHours {
  return typeof value === "number" && (DOMAIN_SYNC_INTERVALS as readonly number[]).includes(value);
}

/** Coerce an untrusted settings payload to a safe, valid configuration. */
export function normalizeDomainSyncSettings(raw: unknown): DomainSyncSettingsInput {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const validIds = new Set(DOMAIN_SOURCES.map((source) => source.id));
  const sourceIds = Array.isArray(obj.sourceIds)
    ? [...new Set(obj.sourceIds.filter((id): id is string => typeof id === "string" && validIds.has(id)))]
    : [...DEFAULT_DOMAIN_SYNC_SETTINGS.sourceIds];
  return {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : DEFAULT_DOMAIN_SYNC_SETTINGS.enabled,
    intervalHours: isDomainSyncInterval(obj.intervalHours)
      ? obj.intervalHours
      : DEFAULT_DOMAIN_SYNC_SETTINGS.intervalHours,
    sourceIds: sourceIds.length > 0 ? sourceIds : [...DEFAULT_DOMAIN_SYNC_SETTINGS.sourceIds],
  };
}
