import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { closeDb, ensureTrackerDomains, openDb, seedTrackerFileIfMissing } from "@/lib/server/db";
import {
  getDomainSyncView,
  runDomainSyncNow,
  saveDomainSyncSettings,
} from "@/lib/server/domain-sync";
import { POST } from "@/app/api/settings/domain-sync/route";

function parseDomains(file: string): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [domain, cat] = line.split(",");
    out.set(domain, cat ?? null);
  }
  return out;
}

describe("domain-sync persistence, failure preservation and error handling", () => {
  let tmpDir = "";
  let dbFile = "";
  let listFile = "";
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "soga-domain-sync-test-"));
    dbFile = path.join(tmpDir, "test.db");
    listFile = path.join(tmpDir, "public-domains.txt");
    for (const key of ["SOGA_DB_PATH", "SOGA_TRACKER_LIST", "SOGA_TRACKER_SEED", "SOGA_DB_DISABLED", "DEMO_MODE"]) {
      savedEnv[key] = process.env[key];
    }
    process.env.SOGA_DB_PATH = dbFile;
    process.env.SOGA_TRACKER_LIST = listFile;
    delete process.env.SOGA_TRACKER_SEED;
    delete process.env.SOGA_DB_DISABLED;
    delete process.env.DEMO_MODE;
    closeDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    closeDb();
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("keeps existing high-risk domains untouched when all remote sources fail even if inline card3ds-builtin is enabled", async () => {
    const initialContent = [
      "# initial list",
      "ads.base.example",
      "bundled-phish.example,phishing",
      "bundled-malware.example,malware",
      "",
    ].join("\n");
    fs.writeFileSync(listFile, initialContent, "utf8");

    saveDomainSyncSettings({
      enabled: true,
      intervalHours: 24,
      sourceIds: ["necurs", "card3ds-builtin"],
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network unreachable")),
    );

    const res1 = await runDomainSyncNow("schedule");
    expect(res1.ok).toBe(false);
    expect(res1.note).toContain("所有远程来源拉取失败");
    expect(fs.readFileSync(listFile, "utf8")).toBe(initialContent);
    expect(getDomainSyncView().status.failures).toBe(1);
    expect(getDomainSyncView().status.nextRunAt).toBeGreaterThan(Date.now());

    // A second consecutive offline run must also leave bundled high-risk domains intact.
    const res2 = await runDomainSyncNow("schedule");
    expect(res2.ok).toBe(false);
    expect(fs.readFileSync(listFile, "utf8")).toBe(initialContent);
    expect(getDomainSyncView().status.failures).toBe(2);
    const members = (
      openDb().prepare("SELECT COUNT(*) AS c FROM domain_sync_members").get() as { c: number }
    ).c;
    expect(members).toBe(0);
  });

  it("preserves legacy high-risk entries across consecutive partial failures and retires them once all sources succeed", async () => {
    fs.writeFileSync(
      listFile,
      [
        "base-ad.example",
        "legacy-phish.example,phishing",
        "legacy-scam.example,scam",
        "",
      ].join("\n"),
      "utf8",
    );

    saveDomainSyncSettings({
      enabled: true,
      intervalHours: 24,
      sourceIds: ["necurs", "gaso"],
    });

    let failGaso = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("necurs")) {
          return new Response("fresh-necurs.example\n", { status: 200 });
        }
        if (failGaso) {
          return new Response("upstream down", { status: 503 });
        }
        return new Response("fresh-gaso.example\n", { status: 200 });
      }),
    );

    // Run 1: necurs succeeds, gaso fails -> legacy high-risk entries preserved.
    const run1 = await runDomainSyncNow("manual");
    expect(run1.ok).toBe(false);
    expect(run1.sources.find((s) => s.id === "gaso")?.preserved).toBe(true);
    const after1 = parseDomains(listFile);
    expect(after1.get("base-ad.example")).toBeNull();
    expect(after1.get("fresh-necurs.example")).toBe("malware");
    expect(after1.get("legacy-phish.example")).toBe("phishing");
    expect(after1.get("legacy-scam.example")).toBe("scam");

    // Run 2: gaso fails a second time -> legacy entries must STILL be preserved, not wiped!
    const run2 = await runDomainSyncNow("manual");
    expect(run2.ok).toBe(false);
    expect(run2.sources.find((s) => s.id === "gaso")?.preserved).toBe(true);
    const after2 = parseDomains(listFile);
    expect(after2.get("base-ad.example")).toBeNull();
    expect(after2.get("fresh-necurs.example")).toBe("malware");
    expect(after2.get("legacy-phish.example")).toBe("phishing");
    expect(after2.get("legacy-scam.example")).toBe("scam");

    // Run 3: all sources succeed -> fresh lists replace retired legacy entries.
    failGaso = false;
    const run3 = await runDomainSyncNow("manual");
    expect(run3.ok).toBe(true);
    const after3 = parseDomains(listFile);
    expect(after3.get("base-ad.example")).toBeNull();
    expect(after3.get("fresh-necurs.example")).toBe("malware");
    expect(after3.get("fresh-gaso.example")).toBe("scam");
    expect(after3.has("legacy-phish.example")).toBe(false);
    expect(after3.has("legacy-scam.example")).toBe(false);
  });

  it("records failure and exponential backoff instead of throwing when writing the list file fails", async () => {
    // Point SOGA_TRACKER_LIST at a directory so renaming/writing over it fails with EISDIR (even as root).
    const unwritableTarget = path.join(tmpDir, "target-is-a-dir");
    fs.mkdirSync(unwritableTarget);
    process.env.SOGA_TRACKER_LIST = unwritableTarget;

    saveDomainSyncSettings({
      enabled: true,
      intervalHours: 24,
      sourceIds: ["card3ds-builtin"],
    });

    const before = Date.now();
    const res = await runDomainSyncNow("schedule");
    expect(res.ok).toBe(false);
    expect(res.note).toContain("写入失败");
    expect(res.error).toContain("写入域名库文件失败");

    const status = getDomainSyncView().status;
    expect(status.failures).toBe(1);
    expect(status.lastError).toContain("写入域名库文件失败");
    // Backoff must push nextRunAt at least ~10 minutes into the future so the 30s ticker does not storm.
    expect(status.nextRunAt).toBeGreaterThanOrEqual(before + 9 * 60_000);
  });

  it("seeds SOGA_TRACKER_LIST from SOGA_TRACKER_SEED only when the target file is missing", () => {
    const seedFile = path.join(tmpDir, "seed.txt");
    fs.writeFileSync(seedFile, "seeded-malware.example,malware\n", "utf8");
    process.env.SOGA_TRACKER_SEED = seedFile;

    expect(fs.existsSync(listFile)).toBe(false);
    expect(seedTrackerFileIfMissing(listFile)).toBe(true);
    expect(fs.readFileSync(listFile, "utf8")).toBe("seeded-malware.example,malware\n");

    // Existing synced file must never be clobbered by the image seed on restart.
    fs.writeFileSync(listFile, "synced-custom.example,fraud\n", "utf8");
    expect(seedTrackerFileIfMissing(listFile)).toBe(false);
    expect(fs.readFileSync(listFile, "utf8")).toBe("synced-custom.example,fraud\n");

    const loaded = ensureTrackerDomains();
    expect(loaded.error).toBeNull();
    const row = openDb()
      .prepare("SELECT category FROM tracker_domains WHERE domain = ?")
      .get("synced-custom.example") as { category: string } | undefined;
    expect(row?.category).toBe("fraud");
  });

  it("maps POST /api/settings/domain-sync error codes accurately (400 / 403 / 409 / 500 / 503)", async () => {
    const jsonPost = (body: unknown) =>
      POST(
        new Request("http://127.0.0.1:3000/api/settings/domain-sync", {
          method: "POST",
          headers: {
            host: "127.0.0.1:3000",
            origin: "http://127.0.0.1:3000",
            "sec-fetch-site": "same-origin",
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        }),
      );

    // Invalid save payload -> 400
    const badSave = await jsonPost({ action: "save", enabled: true, intervalHours: 99, sourceIds: ["necurs"] });
    expect(badSave.status).toBe(400);
    expect((await badSave.json()).error.code).toBe("invalid_argument");

    // Demo mode -> 403
    process.env.DEMO_MODE = "1";
    const demoRes = await jsonPost({ action: "run" });
    expect(demoRes.status).toBe(403);
    expect((await demoRes.json()).error.code).toBe("demo_read_only");
    delete process.env.DEMO_MODE;

    // DB disabled -> 503 (not 400)
    process.env.SOGA_DB_DISABLED = "1";
    const disabledRes = await jsonPost({ action: "run" });
    expect(disabledRes.status).toBe(503);
    expect((await disabledRes.json()).error.code).toBe("store_disabled");
    delete process.env.SOGA_DB_DISABLED;

    // Unexpected DB/IO failure -> 500 sync_error (not 400 invalid_argument)
    const badDbDir = path.join(tmpDir, "db-is-a-dir");
    fs.mkdirSync(badDbDir);
    closeDb();
    process.env.SOGA_DB_PATH = badDbDir;
    const errRes = await jsonPost({ action: "save", enabled: true, intervalHours: 24, sourceIds: ["necurs"] });
    expect(errRes.status).toBe(500);
    expect((await errRes.json()).error.code).toBe("sync_error");
    closeDb();
    process.env.SOGA_DB_PATH = dbFile;

    // Concurrent sync -> 409 busy
    saveDomainSyncSettings({ enabled: true, intervalHours: 24, sourceIds: ["necurs"] });
    let releaseFetch!: () => void;
    let fetchStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      fetchStarted = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            releaseFetch = () => resolve(new Response("busy-test.example\n", { status: 200 }));
            fetchStarted();
          }),
      ),
    );
    const inFlight = jsonPost({ action: "run" });
    await started;
    const conflict = await jsonPost({ action: "run" });
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.code).toBe("busy");
    releaseFetch();
    const done = await inFlight;
    expect(done.status).toBe(200);
  });

  it("does not downgrade high-risk source domains via curated suffixes, allows disabling card3ds-builtin, and rejects oversized responses", async () => {
    fs.writeFileSync(listFile, "base-ad.example\n", "utf8");
    // Disable card3ds-builtin: only enable necurs (malware).
    saveDomainSyncSettings({ enabled: true, intervalHours: 24, sourceIds: ["necurs"] });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("evil.sentry.io\nc2.doubleclick.net\n", { status: 200 })),
    );

    const res = await runDomainSyncNow("manual");
    expect(res.ok).toBe(true);
    const domains = parseDomains(listFile);
    expect(domains.get("evil.sentry.io")).toBe("malware");
    expect(domains.get("c2.doubleclick.net")).toBe("malware");
    expect(domains.has("visa.com")).toBe(false);

    // Verify visa.com is also NOT force-injected into SQLite tracker_domains when card3ds-builtin is off.
    const visaRow = openDb()
      .prepare("SELECT category FROM tracker_domains WHERE domain = ?")
      .get("visa.com") as { category: string } | undefined;
    expect(visaRow).toBeUndefined();

    // Oversized Content-Length should be rejected immediately without buffering or crashing.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("small-body", {
            status: 200,
            headers: { "content-length": String(50 * 1024 * 1024) },
          }),
      ),
    );
    const oversized = await runDomainSyncNow("manual");
    expect(oversized.ok).toBe(false);
    expect(oversized.sources[0]?.error).toContain("40MB");
  });
});
