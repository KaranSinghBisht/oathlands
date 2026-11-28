// Records a web page with its sound to a .webm file, using Chrome's own tab capture.
//
//   PLAYWRIGHT_DIR=<path to node_modules/playwright> CHROMIUM=<path to a Chrome binary> node scripts/record-tab.mjs \
//     --url <page> --out <file.webm> --seconds <n> [--until-text <text>] [--click <button text>]... [--tone]
//
// --click presses a button by its exact text after the page loads (repeatable).
// --until-text stops early when the page shows that text. --tone plays a test tone (self-check).
import { appendFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);

function parseArgs(argv) {
  const out = { clicks: [], seconds: 60, width: 1280, height: 720 };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--tone") out.tone = true;
    else if (flag === "--click") out.clicks.push(argv[++i]);
    else if (flag === "--url") out.url = argv[++i];
    else if (flag === "--out") out.out = argv[++i];
    else if (flag === "--seconds") out.seconds = Number(argv[++i]);
    else if (flag === "--until-text") out.untilText = argv[++i];
    else if (flag === "--width") out.width = Number(argv[++i]);
    else if (flag === "--height") out.height = Number(argv[++i]);
    else throw new Error(`Unknown option ${flag}`);
  }
  if (!out.url || !out.out) throw new Error("Both --url and --out are required.");
  return out;
}

function loadPlaywright() {
  const dir = process.env.PLAYWRIGHT_DIR;
  if (!dir) throw new Error("Set PLAYWRIGHT_DIR to a node_modules/playwright folder.");
  return require(join(dir, "index.js"));
}

const START_CAPTURE = `(async () => {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: 30 }, audio: { suppressLocalAudioPlayback: true }, preferCurrentTab: true,
  });
  const type = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
    .find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4000000 });
  recorder.ondataavailable = async (event) => {
    if (!event.data.size) return;
    const bytes = new Uint8Array(await event.data.arrayBuffer());
    let text = "";
    for (let i = 0; i < bytes.length; i += 32768) {
      text += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
    }
    await window.__saveChunk(btoa(text));
  };
  recorder.start(2000);
  window.__recorder = recorder;
  return { type, audioTracks: stream.getAudioTracks().length, videoTracks: stream.getVideoTracks().length };
})()`;

const STOP_CAPTURE = `new Promise((resolve) => {
  const recorder = window.__recorder;
  recorder.onstop = () => setTimeout(resolve, 1500);
  recorder.stop();
  recorder.stream.getTracks().forEach((track) => track.stop());
})`;

const TEST_TONE = `(() => {
  const ctx = new AudioContext();
  const osc = ctx.createOscillator();
  osc.frequency.value = 440;
  osc.connect(ctx.destination);
  osc.start();
  return ctx.state;
})()`;

async function clickByText(page, text) {
  const pressed = await page.evaluate((wanted) => {
    const el = [...document.querySelectorAll("button,a")].find((b) => b.innerText.trim() === wanted);
    if (el) el.click();
    return Boolean(el);
  }, text);
  process.stderr.write(`click "${text}": ${pressed ? "pressed" : "not found"}\n`);
}

async function waitForEnd(page, options) {
  const deadline = Date.now() + options.seconds * 1000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(5000);
    if (!options.untilText) continue;
    const seen = await page.evaluate((t) => document.body.innerText.includes(t), options.untilText);
    if (seen) return "text seen";
  }
  return "time up";
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || undefined,
    headless: true,
    ignoreDefaultArgs: process.env.RECORD_AUDIBLE ? ["--mute-audio"] : [],
    args: [
      "--auto-accept-this-tab-capture",
      "--autoplay-policy=no-user-gesture-required",
      "--enable-unsafe-swiftshader",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-webgl",
      "--ignore-gpu-blocklist",
      "--hide-scrollbars",
    ],
  });
  try {
    const page = await browser.newPage({ viewport: { width: options.width, height: options.height } });
    writeFileSync(options.out, "");
    await page.exposeFunction("__saveChunk", (b64) => appendFileSync(options.out, Buffer.from(b64, "base64")));
    await page.goto(options.url, { waitUntil: "load", timeout: 60000 });
    await page.waitForTimeout(4000);
    for (const text of options.clicks) await clickByText(page, text);
    if (options.tone) await page.evaluate(TEST_TONE);
    const cdp = await page.context().newCDPSession(page);
    const started = await cdp.send("Runtime.evaluate", {
      expression: START_CAPTURE, awaitPromise: true, userGesture: true, returnByValue: true,
    });
    if (started.exceptionDetails) throw new Error(`Capture did not start: ${started.exceptionDetails.exception?.description}`);
    process.stderr.write(`recording ${JSON.stringify(started.result.value)}\n`);
    const why = await waitForEnd(page, options);
    await page.evaluate(STOP_CAPTURE);
    process.stderr.write(`stopped (${why}): ${options.out}\n`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
