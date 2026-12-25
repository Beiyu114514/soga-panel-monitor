import { describe, expect, it } from "vitest";
import {
  normalizeMcpCredential,
  resolveMcp,
  resolveProbeCredential,
  sameUrlOrigin,
  stripUrlCredentials,
  urlHost,
  validateMcpUrl,
} from "@/lib/shared/mcp-config";

describe("validateMcpUrl", () => {
  it("accepts http and https endpoints", () => {
    expect(validateMcpUrl("http://panel.example.com:28495/mcp")).toEqual({
      ok: true,
      url: "http://panel.example.com:28495/mcp",
    });
    expect(validateMcpUrl("  https://panel.example.com/mcp  ").ok).toBe(true);
  });

  it("rejects blank, relative, non-http and fragment URLs", () => {
    expect(validateMcpUrl("").ok).toBe(false);
    expect(validateMcpUrl("panel.example.com/mcp").ok).toBe(false);
    expect(validateMcpUrl("ftp://panel.example.com/mcp").ok).toBe(false);
    expect(validateMcpUrl("http://panel.example.com/mcp#frag").ok).toBe(false);
    expect(validateMcpUrl(`http://panel.example.com/${"a".repeat(600)}`).ok).toBe(false);
  });

  it("refuses userinfo in the URL so the key stays in its own field", () => {
    const res = validateMcpUrl("http://admin:hunter2@panel.example.com/mcp");
    expect(res.ok).toBe(false);
  });
});

describe("credential helpers", () => {
  it("strips a Bearer prefix and surrounding whitespace", () => {
    expect(normalizeMcpCredential("  Bearer   abc.def  ")).toBe("abc.def");
    expect(normalizeMcpCredential("bearer xyz")).toBe("xyz");
    expect(normalizeMcpCredential("plain-token")).toBe("plain-token");
  });

  it("never exposes userinfo in display values", () => {
    expect(stripUrlCredentials("http://admin:pw@panel.example.com:28495/mcp")).toBe(
      "http://panel.example.com:28495/mcp",
    );
    expect(urlHost("http://admin:pw@panel.example.com:28495/mcp")).toBe("panel.example.com:28495");
    expect(urlHost("not a url")).toBe("");
  });
});

describe("resolveMcp precedence", () => {
  const env = { envUrl: "http://env-panel:28495/mcp", envCredential: "env-key" };

  it("uses saved settings over env, including URL and credential", () => {
    const r = resolveMcp({ saved: { url: "https://saved-panel/mcp", credential: "saved-key" }, ...env });
    expect(r).toMatchObject({ url: "https://saved-panel/mcp", credential: "saved-key", source: "settings", configured: true });
  });

  it("falls back to the env credential only when the saved URL shares the env origin", () => {
    const sameOrigin = resolveMcp({ saved: { url: "http://env-panel:28495/v2/mcp", credential: null }, ...env });
    expect(sameOrigin.credential).toBe("env-key");
    expect(sameOrigin.source).toBe("settings");
    expect(sameOrigin.configured).toBe(true);

    const crossOrigin = resolveMcp({ saved: { url: "https://attacker.example/mcp", credential: null }, ...env });
    expect(crossOrigin.credential).toBe("");
    expect(crossOrigin.source).toBe("settings");
    expect(crossOrigin.configured).toBe(false);
  });

  it("uses env when no saved URL exists", () => {
    const r = resolveMcp({ saved: null, ...env });
    expect(r).toMatchObject({ url: env.envUrl, credential: "env-key", source: "env", configured: true });
  });

  it("reports an unconfigured state when neither source is complete", () => {
    expect(resolveMcp({ saved: null, envUrl: "", envCredential: "" }).source).toBe("none");
    expect(resolveMcp({ saved: { url: "http://only-url/mcp", credential: null }, envUrl: "", envCredential: "" }).configured).toBe(false);
  });
});

describe("sameUrlOrigin & resolveProbeCredential", () => {
  it("compares exact http(s) origin including scheme, host and port", () => {
    expect(sameUrlOrigin("http://panel:28495/mcp", "http://panel:28495/other")).toBe(true);
    expect(sameUrlOrigin("https://panel:28495/mcp", "http://panel:28495/mcp")).toBe(false);
    expect(sameUrlOrigin("http://panel:28495/mcp", "http://panel:28496/mcp")).toBe(false);
    expect(sameUrlOrigin("http://panel/mcp", "http://evil.example/mcp")).toBe(false);
    expect(sameUrlOrigin("ftp://panel/mcp", "ftp://panel/mcp")).toBe(false);
  });

  it("blocks reusing saved or env credentials when probing a different origin", () => {
    const saved = { url: "http://saved-panel:28495/mcp", credential: "saved-secret" };
    const env = { envUrl: "http://env-panel:28495/mcp", envCredential: "env-secret" };

    expect(resolveProbeCredential({ targetUrl: "https://attacker.example/mcp", provided: null, saved, ...env })).toEqual({
      credential: "",
      blockedCrossOrigin: true,
    });
    expect(resolveProbeCredential({ targetUrl: "http://saved-panel:28495/v2", provided: "", saved, ...env })).toEqual({
      credential: "saved-secret",
      blockedCrossOrigin: false,
    });
    expect(resolveProbeCredential({ targetUrl: "http://env-panel:28495/v2", provided: null, saved, ...env })).toEqual({
      credential: "env-secret",
      blockedCrossOrigin: false,
    });
    expect(resolveProbeCredential({ targetUrl: "https://new-panel.example/mcp", provided: "Bearer explicit", saved, ...env })).toEqual({
      credential: "explicit",
      blockedCrossOrigin: false,
    });
  });
});
