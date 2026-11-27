// Replays a finished on-chain match off the main thread: fetches its memo log from the relay, rebuilds it with the
// browser build of the rules engine, checks the final state against the account's hash, then plays it back paced in
// match time, with pause, speed and jumps to any round.

import init, * as engine from "../../wasm/web/oathlands.js";
import wasmUrl from "../../wasm/web/oathlands_bg.wasm?url";
import { ChainDriver } from "./chainDriver";
import { fetchLog, LogMissingError, type ChainLog } from "./chainLog";
import type { ChainFromWorker, ChainToWorker, Verdict } from "./chainProtocol";
import { ROUND_MS } from "./protocol";

const control = { speed: 1, paused: false, started: false, seek: null as number | null };

function post(msg: ChainFromWorker): void {
  self.postMessage(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Waits `ms` of match time: scaled by the speed, frozen while paused, cut short by a jump. */
async function pace(ms: number): Promise<void> {
  let left = ms;
  while (left > 0 && control.seek === null) {
    if (control.paused) {
      await sleep(100);
      continue;
    }
    const chunk = Math.min(left, 60);
    await sleep(chunk / control.speed);
    left -= chunk;
  }
}

async function sha256(bytes: Uint8Array): Promise<string | null> {
  if (!self.crypto?.subtle) return null;
  const digest = await self.crypto.subtle.digest("SHA-256", bytes.slice());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function verdictFor(driver: ChainDriver, log: ChainLog): Promise<Verdict> {
  if (driver.failure) return "failed";
  if (log.account === "closed") return "closed";
  if (!log.finished) return "live";
  const hash = await sha256(driver.finalState);
  if (hash === null || log.stateHash === null) return "unchecked";
  return hash === log.stateHash ? "verified" : "differs";
}

function sendView(driver: ChainDriver, nextMs: number, reset: boolean): void {
  post({ type: "world", json: driver.view(), intervalMs: nextMs / control.speed, position: driver.position(), reset });
}

async function play(driver: ChainDriver): Promise<void> {
  let ended = false;
  for (;;) {
    if (control.seek !== null) {
      driver.seek(control.seek);
      control.seek = null;
      ended = false;
      post({ type: "done", done: false });
      sendView(driver, ROUND_MS, true);
      await pace(ROUND_MS);
      continue;
    }
    if (control.paused || driver.cursor >= driver.end) {
      if (!ended && driver.cursor >= driver.end) post({ type: "done", done: (ended = true) });
      await sleep(100);
      continue;
    }
    const delay = driver.next();
    if (delay === null) continue;
    sendView(driver, delay, false);
    await pace(delay);
  }
}

async function start(msg: Extract<ChainToWorker, { type: "start" }>): Promise<void> {
  const [log] = await Promise.all([fetchLog(msg.base, msg.matchId), init({ module_or_path: wasmUrl })]);
  if (!log.entries.length) return post({ type: "empty", reason: "unrecorded" });
  // The log's first memo says which rules the match was played under; this build can replay only its own.
  const rules = log.rulesVersion ?? (engine.memoRulesVersion(log.entries[0].memo) || null);
  if (rules !== null && rules !== engine.rulesVersion()) return post({ type: "empty", reason: "rules" });
  const driver = new ChainDriver(engine, log);
  if (!driver.complete) return post({ type: "empty", reason: "partial" });
  if (!driver.marks.length) throw new Error(driver.failure ?? "The replay log could not be replayed.");
  const verdict = await verdictFor(driver, log);
  post({ type: "ready", marks: driver.marks.map(({ label, round }) => ({ label, round })), verdict, failure: driver.failure, unlogged: log.unlogged });
  driver.seek(0);
  sendView(driver, ROUND_MS, true);
  await pace(ROUND_MS);
  await play(driver);
}

self.addEventListener("message", (event: MessageEvent<ChainToWorker>) => {
  const msg = event.data;
  if (msg.type === "speed") control.speed = Math.max(0.25, Math.min(8, msg.speed));
  if (msg.type === "pause") control.paused = msg.paused;
  if (msg.type === "seek") control.seek = msg.mark;
  if (msg.type !== "start" || control.started) return;
  control.started = true;
  control.speed = msg.speed;
  start(msg).catch((err: unknown) => {
    if (err instanceof LogMissingError) return post({ type: "missing" });
    post({ type: "error", message: err instanceof Error ? err.message : "The replay stopped unexpectedly." });
  });
});
