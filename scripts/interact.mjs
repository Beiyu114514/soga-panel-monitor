import { chromium } from "playwright-core";

const base = "http://localhost:3000";
const browser = await chromium.launch({ executablePath: "/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(e.message));

// 1. command palette
await page.goto(base + "/", { waitUntil: "networkidle" });
await page.keyboard.press("Control+k");
await page.waitForTimeout(500);
const dialogVisible = await page.locator("[role=dialog]").first().isVisible().catch(() => false);
await page.locator("[role=dialog] input").first().fill("hk");
await page.waitForTimeout(400);
await page.screenshot({ path: "screenshots/i-command.png" });
const items = await page.locator("[role=dialog] [cmdk-item]").count().catch(() => 0);
await page.keyboard.press("Escape");
console.log("command palette visible:", dialogVisible, "items:", items);

// 2. chart table toggle
await page.locator('button[aria-label="表格视图"]').first().click();
await page.waitForTimeout(400);
const tableRows = await page.locator("table tbody tr").count();
await page.screenshot({ path: "screenshots/i-table-view.png" });
console.log("table view rows:", tableRows);
await page.locator('button[aria-label="图表视图"]').first().click();

// 3. access filter + pagination
await page.goto(base + "/access?range=1h&size=25&sort=down", { waitUntil: "networkidle" });
await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 30000 }).catch(() => {});
await page.getByRole("button", { name: "下一页" }).click();
await page.waitForTimeout(2500);
console.log("url after paging:", page.url());
await page.locator("table tbody tr").first().click();
await page.waitForTimeout(600);
const sheetTitle = await page.locator("[role=dialog]").first().textContent().catch(() => "");
await page.screenshot({ path: "screenshots/i-detail-sheet.png" });
console.log("sheet title sample:", (sheetTitle || "").slice(0, 80).replace(/\s+/g, " "));
await page.keyboard.press("Escape");

// 4. filter by host via command palette deep-link
await page.goto(base + "/access?range=1h&host=twimg.com&mode=suffix", { waitUntil: "networkidle" });
await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(1200);
const summary = await page.locator("text=匹配连接数").first().locator("..").textContent().catch(() => "");
console.log("host filter summary:", (summary || "").replace(/\s+/g, " ").slice(0, 60));
await page.screenshot({ path: "screenshots/i-host-filter.png" });

// 5. thresholds low -> issues list
await page.addInitScript(() => {
  window.localStorage.setItem("soga-monitor-prefs-v1", JSON.stringify({ refreshSec: 30, thresholds: { cpuWarn: 5, cpuCrit: 10, memWarn: 20, memCrit: 40, diskWarn: 20, diskCrit: 40 } }));
});
await page.goto(base + "/", { waitUntil: "networkidle" });
await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(1200);
await page.screenshot({ path: "screenshots/i-low-thresholds.png" });
const issueCount = await page.locator("text=需要关注").first().locator("..").textContent();
console.log("issues header:", (issueCount || "").replace(/\s+/g, " ").slice(0, 60));

console.log(errors.length ? "ERRORS:\n" + [...new Set(errors)].join("\n") : "no console errors");
await browser.close();
