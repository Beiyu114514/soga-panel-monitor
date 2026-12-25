import { describe, expect, it } from "vitest";
import {
  extractClientIp,
  isHttpsRequest,
  safeRedirectPath,
  trustProxyHops,
  verifyMutationRequest,
} from "@/lib/server/request-security";
import { checkPassword, createSessionToken, verifySessionToken } from "@/lib/session";
import { StackSchema } from "@/lib/soga/types";

function req(url: string, headers: Record<string, string> = {}) {
  return new Request(url, { method: "POST", headers });
}

describe("verifyMutationRequest", () => {
  it("allows same-origin browser JSON requests", () => {
    const r = req("http://127.0.0.1:3000/api/settings/mcp", {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    });
    expect(verifyMutationRequest(r, { requireJson: true })).toEqual({ ok: true });
  });

  it("allows reverse-proxied requests when Origin matches X-Forwarded-Host", () => {
    const r = req("http://127.0.0.1:3000/api/settings/mcp", {
      host: "127.0.0.1:3000",
      "x-forwarded-host": "monitor.example.com",
      origin: "https://monitor.example.com",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    });
    expect(verifyMutationRequest(r, { requireJson: true })).toEqual({ ok: true });
  });

  it("blocks cross-site no-cors text/plain POST attempts", () => {
    const r = req("http://127.0.0.1:3000/api/settings/mcp", {
      host: "127.0.0.1:3000",
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
      "content-type": "text/plain;charset=UTF-8",
    });
    const res = verifyMutationRequest(r, { requireJson: true });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(403);
  });

  it("blocks mismatched Origin even without Sec-Fetch-Site", () => {
    const r = req("http://127.0.0.1:3000/api/refresh", {
      host: "127.0.0.1:3000",
      origin: "https://evil.example",
    });
    const res = verifyMutationRequest(r);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(403);
  });

  it("blocks null Origin and form/text content types", () => {
    expect(
      verifyMutationRequest(req("http://127.0.0.1:3000/api/refresh", { host: "127.0.0.1:3000", origin: "null" })).ok,
    ).toBe(false);
    expect(
      verifyMutationRequest(
        req("http://127.0.0.1:3000/api/refresh", {
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          "content-type": "application/x-www-form-urlencoded",
        }),
      ),
    ).toMatchObject({ ok: false, status: 415 });
    expect(
      verifyMutationRequest(
        req("http://127.0.0.1:3000/api/settings/mcp", {
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          "content-type": "text/plain",
        }),
        { requireJson: true },
      ),
    ).toMatchObject({ ok: false, status: 415 });
  });

  it("allows non-browser JSON CLI requests without Origin", () => {
    const r = req("http://127.0.0.1:3000/api/collector/run", {
      "content-type": "application/json",
    });
    expect(verifyMutationRequest(r)).toEqual({ ok: true });
  });
});

describe("extractClientIp & proxy trust", () => {
  it("ignores X-Forwarded-For and X-Real-IP when TRUST_PROXY_HOPS is 0", () => {
    const r = req("http://127.0.0.1:3000/api/auth/login", {
      "x-forwarded-for": "1.2.3.4, 5.6.7.8",
      "x-real-ip": "9.9.9.9",
    });
    expect(trustProxyHops({})).toBe(0);
    expect(extractClientIp(r, 0)).toBe("direct");
  });

  it("reads the N-th entry from the right when behind N trusted proxies", () => {
    const r = req("http://127.0.0.1:3000/api/auth/login", {
      "x-forwarded-for": "198.51.100.1, 203.0.113.5, 172.18.0.1",
    });
    expect(extractClientIp(r, 1)).toBe("172.18.0.1");
    expect(extractClientIp(r, 2)).toBe("203.0.113.5");
    expect(trustProxyHops({ TRUST_PROXY_HOPS: "2" })).toBe(2);
    expect(trustProxyHops({ TRUST_PROXY: "1" })).toBe(1);
  });

  it("detects https via FORCE_HTTPS, X-Forwarded-Proto, or URL protocol", () => {
    expect(isHttpsRequest(req("http://127.0.0.1:3000/api/auth/login"), { FORCE_HTTPS: "1" })).toBe(true);
    expect(
      isHttpsRequest(req("http://127.0.0.1:3000/api/auth/login", { "x-forwarded-proto": "https, http" }), {}),
    ).toBe(true);
    expect(isHttpsRequest(req("https://monitor.example.com/api/auth/login"), {})).toBe(true);
    expect(isHttpsRequest(req("http://127.0.0.1:3000/api/auth/login"), {})).toBe(false);
  });
});

describe("safeRedirectPath", () => {
  it("allows relative app paths and blocks open redirects", () => {
    expect(safeRedirectPath("/nodes/1?range=24h")).toBe("/nodes/1?range=24h");
    expect(safeRedirectPath("//evil.example/path")).toBe("/");
    expect(safeRedirectPath("/\\evil.example")).toBe("/");
    expect(safeRedirectPath("https://evil.example")).toBe("/");
    expect(safeRedirectPath("/ok\r\nSet-Cookie: a=b")).toBe("/");
    expect(safeRedirectPath(undefined)).toBe("/");
  });
});

describe("session password & token verification", () => {
  it("validates passwords of varying lengths and signed session tokens", () => {
    const prevPw = process.env.DASHBOARD_PASSWORD;
    const prevSecret = process.env.AUTH_SECRET;
    process.env.DASHBOARD_PASSWORD = "correct-horse-battery";
    process.env.AUTH_SECRET = "unit-test-secret";
    try {
      expect(checkPassword("correct-horse-battery")).toBe(true);
      expect(checkPassword("short")).toBe(false);
      expect(checkPassword("correct-horse-batterx")).toBe(false);

      const now = 1_800_000_000_000;
      const token = createSessionToken(now);
      expect(verifySessionToken(token, now + 1000)).toBe(true);
      expect(verifySessionToken(token, now + 8 * 24 * 3600 * 1000)).toBe(false);
      expect(verifySessionToken(`${token}tampered`, now + 1000)).toBe(false);
    } finally {
      if (prevPw === undefined) delete process.env.DASHBOARD_PASSWORD;
      else process.env.DASHBOARD_PASSWORD = prevPw;
      if (prevSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = prevSecret;
    }
  });
});

describe("StackSchema field stripping", () => {
  it("strips unknown/sensitive properties such as compose YAML or env vars", () => {
    const parsed = StackSchema.parse({
      id: 1,
      name: "app",
      images: ["nginx:latest"],
      stopped: false,
      machines: [{ node_id: 1, state: "running", message: "ok" }],
      compose: "services:\n  db:\n    environment:\n      MYSQL_ROOT_PASSWORD: secret",
      env: { API_KEY: "top-secret" },
    });
    expect(Object.keys(parsed).sort()).toEqual(["id", "images", "machines", "name", "stopped"]);
    expect("compose" in parsed).toBe(false);
    expect("env" in parsed).toBe(false);
  });
});
