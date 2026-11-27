// Main-thread side of a local replay: starts the worker and turns its messages into world views.

import { normalizeWorld } from "../data/normalize";
import type { WorldView } from "../data/types";
import type { LocalConfig } from "./driver";
import type { FromWorker, ToWorker } from "./protocol";

export interface ReplayHandlers {
  onWorld: (world: WorldView, intervalMs: number) => void;
  onError: (message: string) => void;
  onDone: () => void;
}

export class ReplayClient {
  private worker: Worker;

  constructor(config: LocalConfig, matchId: string, speed: number, handlers: ReplayHandlers) {
    this.worker = new Worker(new URL("./replay.worker.ts", import.meta.url), { type: "module" });
    this.worker.addEventListener("message", (event: MessageEvent<FromWorker>) => this.receive(event.data, handlers));
    this.worker.addEventListener("error", (event) => {
      event.preventDefault();
      handlers.onError(event.message || "The local replay could not start in this browser.");
    });
    this.send({ type: "start", config, matchId, speed });
  }

  private receive(msg: FromWorker, handlers: ReplayHandlers): void {
    if (msg.type === "error") return handlers.onError(msg.message);
    if (msg.type === "done") return handlers.onDone();
    try {
      handlers.onWorld(normalizeWorld(JSON.parse(msg.json)), msg.intervalMs);
    } catch (err) {
      handlers.onError(err instanceof Error ? err.message : "The local replay sent a world view the page could not read.");
    }
  }

  private send(msg: ToWorker): void {
    this.worker.postMessage(msg);
  }

  setSpeed(speed: number): void {
    this.send({ type: "speed", speed });
  }

  setPaused(paused: boolean): void {
    this.send({ type: "pause", paused });
  }

  stop(): void {
    this.worker.terminate();
  }
}
