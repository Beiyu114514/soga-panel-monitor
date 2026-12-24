import { chromium } from "playwright-core";
import fs from "node:fs";

const base = process.env.BASE || "http://localhost:3000";
const outDir = process.env.OUT || "screenshots";
fs.mkdirSync(outDir, { recursive: true });

const pages = (process.env.PAGES || "/,/nodes,/access,/inventory,/settings").split(",");
const theme = process.env.THEME || "light";
const width = Number(process.env.W || 1440);
const height = Number(process.env.H || 1000);

const browser = await chromium.launch({
  executablePath: "/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));

for (const p of pages) {
  const started = Date.now();
  await page.goto(base + p, { waitUntil: "networkidle", timeout: 90000 }).catch((e) => errors.push(`goto ${p}: ${e.message}`));
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(1200);
  const name = (theme === "dark" ? "dark-" : "") + (p === "/" ? "overview" : p.replace(/^\//, "").replace(/\//g, "-").replace(/\?.*/, "")) + ".png";
  await page.screenshot({ path: `${outDir}/${name}`, fullPage: process.env.FULL !== "0" });
  console.log(`${p} -> ${name} (${Date.now() - started}ms)`);
}
console.log(errors.length ? "ERRORS:\n" + [...new Set(errors)].join("\n") : "no console errors");
await browser.close();
