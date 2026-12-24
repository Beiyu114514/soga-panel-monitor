import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

await page.goto("http://127.0.0.1:3102/", { waitUntil: "networkidle" });
console.log("redirected to:", page.url());
await page.screenshot({ path: "screenshots/login.png" });

// wrong password first
await page.locator("#access-password").fill("wrong-pass");
await page.getByRole("button", { name: "进入监控台" }).click();
await page.waitForTimeout(1200);
console.log("error shown:", await page.locator("[role=alert]").textContent().catch(() => ""));

await page.locator("#access-password").fill("test-pass-123");
await page.getByRole("button", { name: "进入监控台" }).click();
await page.waitForURL((u) => u.pathname === "/", { timeout: 30000 }).catch(() => {});
await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(800);
console.log("after login url:", page.url(), "has 总览:", await page.getByRole("heading", { name: "总览" }).isVisible().catch(() => false));

// refresh still authenticated
await page.reload({ waitUntil: "networkidle" });
console.log("after reload url:", page.url());

// logout
await page.getByRole("button", { name: "账户菜单" }).click();
await page.getByRole("menuitem", { name: /退出登录/ }).click();
await page.waitForURL((u) => u.pathname === "/login", { timeout: 15000 }).catch(() => {});
console.log("after logout url:", page.url());
console.log(errors.length ? "ERRORS: " + [...new Set(errors)].join(" | ") : "no console errors");
await browser.close();
