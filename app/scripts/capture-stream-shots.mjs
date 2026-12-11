#!/usr/bin/env node
// Captures the stream and normal-layout screenshots into app/screens/stream/ using headless Chromium.
// Starts nothing itself; pass the base URL as the first argument (or BASE_URL env).
//
// Usage:
//   node app/scripts/capture-stream-shots.mjs http://localhost:5199

import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "screens", "stream");

const PLAYWRIGHT_CANDIDATES = [
  process.env.PLAYWRIGHT_DIR,
  "playwright",
].filter(Boolean);

function loadPlaywright() {
  for (const cand of PLAYWRIGHT_CANDIDATES) {
    try {
      return require(cand);
    } catch {
      // try next candidate
    }
  }
  throw new Error("Playwright not found; set PLAYWRIGHT_DIR to its node_modules path.");
}

const { chromium } = loadPlaywright();

const BASE = (process.argv[2] || process.env.BASE_URL || "http://localhost:5199").replace(/\/+$/, "");
// Unset, Playwright uses its own Chromium.
const CHROMIUM = process.env.CHROMIUM_PATH || undefined;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.error("[stream-shots]", ...a);

mkdirSync(OUT, { recursive: true });

async function waitMap3D(page, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const ok = await page
      .evaluate(() => {
        const c = document.querySelector("canvas.map3d-canvas");
        return !!c && c.width > 100 && c.height > 100 && !document.querySelector(".map3d__loading");
      })
      .catch(() => false);
    if (ok) return;
    await sleep(300);
  }
  throw new Error("timed out waiting for 3D map");
}

async function waitCaption(page, needle, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const text = await page.$eval(".action-cap__what", (el) => el.textContent || "").catch(() => "");
    if (text.includes(needle)) return text;
    await sleep(150);
  }
  throw new Error(`timed out waiting for caption containing "${needle}"`);
}

async function waitParcel(page, timeoutMs = 5000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const n = await page.locator(".lbl-parcel").count().catch(() => 0);
    if (n > 0) return;
    await sleep(80);
  }
  throw new Error("timed out waiting for parcel in flight");
}

async function openPage(browser, width, height, urlPath) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto(`${BASE}${urlPath}`, { waitUntil: "domcontentloaded" });
  await waitMap3D(page);
  return { ctx, page, errors };
}

async function snap(page, name, errors) {
  const out = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: out, type: "png" });
  log("saved", `${name}.png`, errors.length ? `errors=${JSON.stringify(errors)}` : "(no console errors)");
  if (errors.length) throw new Error(`console/page errors in ${name}: ${errors.join("; ")}`);
}

async function captureSize(browser, width, height) {
  const prefix = `${width}x${height}`;

  // (a) Camera on an action with its caption (market built at tick 13)
  {
    const { ctx, page, errors } = await openPage(browser, width, height, "/watch/demo?fixture=1&t=12&as=byte-kestrel");
    await waitCaption(page, "built a market");
    await sleep(1350);
    await snap(page, `${prefix}-a-caption`, errors);
    await ctx.close();
  }

  // (b) Trade in flight (tick 16)
  {
    const { ctx, page, errors } = await openPage(browser, width, height, "/watch/demo?fixture=1&t=15&as=byte-kestrel");
    await waitCaption(page, "bought 2 iron");
    await waitParcel(page);
    await sleep(1050);
    await snap(page, `${prefix}-b-trade`, errors);
    await ctx.close();
  }

  // (c) Research callout (tick 10)
  {
    const { ctx, page, errors } = await openPage(browser, width, height, "/watch/demo?fixture=1&t=9&as=byte-kestrel");
    await waitCaption(page, "learned Markets");
    await sleep(1350);
    await snap(page, `${prefix}-c-research`, errors);
    await ctx.close();
  }

  // (d) Stream layout with safe-area debug mask
  {
    const { ctx, page, errors } = await openPage(
      browser,
      width,
      height,
      "/watch/demo?fixture=1&t=9&as=byte-kestrel&debugSafeArea=1",
    );
    await waitCaption(page, "learned Markets");
    await sleep(1350);
    await snap(page, `${prefix}-d-safe`, errors);
    await ctx.close();
  }

  // (e) Normal layout
  {
    const { ctx, page, errors } = await openPage(browser, width, height, "/watch/demo?fixture=1&t=8");
    await sleep(2400);
    await snap(page, `${prefix}-e-normal`, errors);
    await ctx.close();
  }
}

async function captureNarrow(browser) {
  const { ctx, page, errors } = await openPage(browser, 375, 700, "/watch/demo?fixture=1&t=8");
  await sleep(2400);
  await snap(page, "375x700-e-normal", errors);
  await ctx.close();
}

async function main() {
  const launchOpts = {
    headless: true,
    args: [
      "--enable-unsafe-swiftshader",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-webgl",
      "--ignore-gpu-blocklist",
      "--disable-gpu-sandbox",
      "--no-sandbox",
      "--hide-scrollbars",
    ],
  };
  if (existsSync(CHROMIUM)) launchOpts.executablePath = CHROMIUM;

  const browser = await chromium.launch(launchOpts);
  try {
    await captureSize(browser, 1280, 720);
    await captureSize(browser, 1920, 1080);
    await captureNarrow(browser);
  } finally {
    await browser.close();
  }
  log("done");
}

main().catch((err) => {
  console.error("[stream-shots] FAILED:", err);
  process.exit(1);
});
