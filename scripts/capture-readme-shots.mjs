#!/usr/bin/env node
// Captures the README screenshots from the LIVE Oathlands site with headless Chromium.
//
// What it produces (PNG, then sips to JPEG): landing, match, flat-map, victory, replay.
// The 3D map needs WebGL, so Chromium is launched with SwiftShader software WebGL
// (the same way progress/web.md took its screenshots).
//
// Requirements (not project dependencies):
//   - Playwright (set PLAYWRIGHT_DIR to its installed node_modules dir, or install it)
//   - A Chromium for Testing binary (set CHROMIUM_PATH)
//
// Usage:
//   PLAYWRIGHT_DIR=.../node_modules/playwright \
//   CHROMIUM_PATH=.../Google\ Chrome\ for\ Testing \
//   node scripts/capture-readme-shots.mjs                 # full run, starts one demo match
//   node scripts/capture-readme-shots.mjs --match <id> --only landing|match|flat|victory|replay
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_DIR || "playwright");

const BASE = process.env.BASE_URL || "https://oathlands-game.vercel.app";
const OUT = process.env.OUT_DIR || "/tmp/oath-readme-shots";
const CHROMIUM =
  process.env.CHROMIUM_PATH ||
  "/Users/kryptos/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
};
const only = flag("--only"); // optional: landing|match|flat|victory|replay
const matchArg = flag("--match");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.error("[capture]", ...a);

mkdirSync(OUT, { recursive: true });

async function startDemo() {
  const res = await fetch(`${BASE}/api/demo`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const body = await res.json();
  if (!res.ok || !body.matchId) throw new Error(`demo failed: ${res.status} ${JSON.stringify(body)}`);
  return body.matchId;
}

async function capture(page, name) {
  const p = `${OUT}/${name}.png`;
  await page.screenshot({ path: p, type: "png" });
  log("saved", p);
  return p;
}

function roundOf(text) {
  const m = /Round\s+(\d+)/.exec(text || "");
  return m ? Number(m[1]) : null;
}

async function waitForRound(page, min, max, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const text = await page
      .$eval(".hud__round-big", (el) => el.textContent)
      .catch(() => null);
    const r = roundOf(text);
    if (r !== null && r >= min && r <= max) return r;
    await sleep(300);
  }
  throw new Error(`timed out waiting for round ${min}-${max}`);
}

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
    await sleep(400);
  }
  throw new Error("timed out waiting for the 3D map canvas");
}

async function waitFlatMap(page, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const ok = await page
      .evaluate(() => !!document.querySelector("svg.flatmap:not(.flatmap--mini)"))
      .catch(() => false);
    if (ok) return;
    await sleep(400);
  }
  throw new Error("timed out waiting for the flat map");
}

async function newPage(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    deviceScaleFactor: 1,
  });
  return ctx.newPage();
}

async function captureLanding(browser) {
  const page = await newPage(browser);
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await page.waitForSelector(".hero__title", { timeout: 30000 });
  await waitMap3D(page);
  await sleep(2500);
  await capture(page, "landing");
  await page.close();
  log("landing console errors:", errors.length ? errors : "none");
}

async function captureMatch(browser, matchId) {
  const page = await newPage(browser);
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${BASE}/watch/${encodeURIComponent(matchId)}`, { waitUntil: "domcontentloaded" });
  const round = await waitForRound(page, 6, 10, 120000);
  await waitMap3D(page);
  await sleep(800);
  await capture(page, "match");
  log("captured match at round", round);
  log("watch console errors:", errors.length ? errors : "none");
  await page.close();
}

async function captureFlat(browser, matchId) {
  const page = await newPage(browser);
  await page.goto(`${BASE}/watch/${encodeURIComponent(matchId)}?flat=1`, { waitUntil: "domcontentloaded" });
  const round = await waitForRound(page, 6, 10, 120000);
  await waitFlatMap(page);
  await sleep(800);
  await capture(page, "flat-map");
  log("captured flat map at round", round);
  await page.close();
}

async function captureVictory(browser, matchId) {
  const page = await newPage(browser);
  await page.goto(`${BASE}/watch/${encodeURIComponent(matchId)}`, { waitUntil: "domcontentloaded" });
  // The card appears ~1.8 s after the match finishes, then auto-closes after 12 s.
  // Wait for it; if it has already closed, reopen it with the "Final standings" button.
  const appeared = await page
    .waitForSelector(".victory", { timeout: 180000 })
    .then(() => true)
    .catch(() => false);
  if (!appeared) {
    log("victory card did not appear within timeout; trying the Final standings button");
    await page
      .waitForSelector(".final-btn", { timeout: 30000 })
      .catch(() => null);
    const btn = await page.$(".final-btn").catch(() => null);
    if (btn) await btn.click();
  }
  await page.waitForSelector(".victory", { timeout: 15000 });
  await waitMap3D(page);
  await sleep(1200);
  await capture(page, "victory");
  await page.close();
}

async function captureReplay(browser, matchId) {
  const page = await newPage(browser);
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${BASE}/replay/${encodeURIComponent(matchId)}`, { waitUntil: "domcontentloaded" });
  // Wait for the verdict mark. It is computed as soon as the log is fetched and replayed,
  // independent of playback, and only shows "Verified" once the match account is checked.
  let verdictText = null;
  const verdictTimeout = 120000;
  const verdictEnd = Date.now() + verdictTimeout;
  while (Date.now() < verdictEnd) {
    verdictText = await page
      .$eval(".verdict", (el) => el.textContent)
      .catch(() => null);
    if (verdictText && verdictText.includes("Verified")) break;
    await sleep(500);
  }
  log("verdict:", verdictText || "(not found)");

  // Pause, then step forward with the "Next round" button to the middle of the match.
  await page.waitForSelector(".replaybar__scrub", { timeout: 60000 });
  const pauseBtn = page.locator('.replaybar button[aria-label="Pause"]');
  if ((await pauseBtn.count()) > 0) await pauseBtn.click().catch(() => null);
  await sleep(400);
  const { cur, max } = await page
    .$eval(".replaybar__scrub", (el) => ({ cur: Number(el.value), max: Number(el.max) }))
    .catch(() => ({ cur: 0, max: 0 }));
  const target = Math.round(max / 2);
  const clicks = Math.max(0, target - cur);
  log(`scrubber: current mark ${cur}, max ${max}, stepping to ${target} (${clicks} clicks)`);
  for (let i = 0; i < clicks; i++) {
    await page.locator('button[aria-label="Next round"]').click();
    await sleep(180);
  }
  await sleep(1200);
  await waitMap3D(page);
  await sleep(1200);
  const roundLabel = await page.$eval(".replaybar__round", (el) => el.textContent).catch(() => "(none)");
  log("replay paused at:", roundLabel);
  log("replay console errors:", errors.length ? errors : "none");
  await capture(page, "replay");
  await page.close();
}

async function main() {
  const phases = only ? [only] : ["landing", "match", "flat", "victory", "replay"];

  let matchId = matchArg;
  if (!only && !matchId) {
    log("starting a demo match…");
    matchId = await startDemo();
    log("match id:", matchId);
  }
  if (!matchId && only && only !== "landing") {
    throw new Error(`--only ${only} needs --match <id>`);
  }

  const browser = await chromium.launch({
    executablePath: CHROMIUM,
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
  });

  try {
    for (const phase of phases) {
      log("phase:", phase, "match:", matchId || "(none)");
      if (phase === "landing") await captureLanding(browser);
      else if (phase === "match") await captureMatch(browser, matchId);
      else if (phase === "flat") await captureFlat(browser, matchId);
      else if (phase === "victory") await captureVictory(browser, matchId);
      else if (phase === "replay") await captureReplay(browser, matchId);
      else throw new Error(`unknown phase ${phase}`);
    }
  } finally {
    await browser.close();
  }
  log("done");
}

main().catch((err) => {
  console.error("[capture] FAILED:", err);
  process.exit(1);
});
