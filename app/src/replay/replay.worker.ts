// Runs a local replay off the main thread: loads the browser build of the rules engine, plays a bot-only match with
// ReplayDriver, and posts a world view after every visible order, paced in match time and scaled by the speed.

import init, * as engine from "../../wasm/web/oathlands.js";
import wasmUrl from "../../wasm/web/oathlands_bg.wasm?url";
import { ReplayDriver } from "./driver";
import { LOBBY_MS, ROUND_MS, delayFor, type FromWorker, type ToWorker } from "./protocol";

const control = { speed: 1, paused: false, started: false };

function post(msg: FromWorker): void {
  self.postMessage(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Waits `ms` of match time: scaled by the speed, frozen while paused, and quick to react to either changing. */
async function pace(ms: number): Promise<void> {
  let left = ms;
  while (left > 0) {
    if (control.paused) {
      await sleep(100);
      continue;
    }
    const chunk = Math.min(left, 60);
    await sleep(chunk / control.speed);
    left -= chunk;
  }
}

function sendView(driver: ReplayDriver, nextMs: number): void {
  post({ type: "world", json: driver.view(), intervalMs: nextMs / control.speed });
}

async function play(msg: Extract<ToWorker, { type: "start" }>): Promise<void> {
  await init({ module_or_path: wasmUrl });
  const driver = new ReplayDriver(engine, msg.config, msg.matchId);
  if (msg.config.skipRounds === 0) {
    sendView(driver, LOBBY_MS);
    await pace(LOBBY_MS);
  }
  driver.start();
  sendView(driver, ROUND_MS);
  await pace(ROUND_MS);
  for (let guard = 0; guard < 100_000; guard += 1) {
    const step = driver.step();
    if (step.kind === "quiet") continue;
    if (step.kind === "done") break;
    const delay = delayFor(step.kind, step.order);
    sendView(driver, delay);
    await pace(delay);
  }
  sendView(driver, ROUND_MS);
  post({ type: "done" });
}

self.addEventListener("message", (event: MessageEvent<ToWorker>) => {
  const msg = event.data;
  if (msg.type === "speed") control.speed = Math.max(0.25, Math.min(8, msg.speed));
  if (msg.type === "pause") control.paused = msg.paused;
  if (msg.type !== "start" || control.started) return;
  control.started = true;
  control.speed = msg.speed;
  play(msg).catch((err: unknown) => {
    post({ type: "error", message: err instanceof Error ? err.message : "The local replay stopped unexpectedly." });
  });
});
