// Main-thread side of an on-chain replay: starts the worker and turns its messages into world views and status.

import { normalizeWorld } from "../data/normalize";
import type { WorldView } from "../data/types";
import type { ChainPosition } from "./chainDriver";
import type { ChainFromWorker, ChainToWorker, EmptyReason, MarkInfo, Verdict } from "./chainProtocol";

export interface ChainHandlers {
  onReady: (info: { marks: MarkInfo[]; verdict: Verdict; failure: string | null; unlogged: number }) => void;
  onWorld: (world: WorldView, intervalMs: number, position: ChainPosition, reset: boolean) => void;
  onEmpty: (reason: EmptyReason) => void;
  onMissing: () => void;
  onError: (message: string) => void;
  onDone: (done: boolean) => void;
}

export class ChainClient {
  private worker: Worker;

  constructor(base: string, matchId: string, speed: number, handlers: ChainHandlers) {
    this.worker = new Worker(new URL("./chain.worker.ts", import.meta.url), { type: "module" });
    this.worker.addEventListener("message", (event: MessageEvent<ChainFromWorker>) => this.receive(event.data, handlers));
    this.worker.addEventListener("error", (event) => {
      event.preventDefault();
      handlers.onError(event.message || "The replay could not start in this browser.");
    });
    this.send({ type: "start", base, matchId, speed });
  }

  private receive(msg: ChainFromWorker, h: ChainHandlers): void {
    switch (msg.type) {
      case "ready":
        return h.onReady(msg);
      case "empty":
        return h.onEmpty(msg.reason);
      case "missing":
        return h.onMissing();
      case "error":
        return h.onError(msg.message);
      case "done":
        return h.onDone(msg.done);
      case "world":
        try {
          h.onWorld(normalizeWorld(JSON.parse(msg.json)), msg.intervalMs, msg.position, msg.reset);
        } catch (err) {
          h.onError(err instanceof Error ? err.message : "The replay sent a world view the page could not read.");
        }
    }
  }

  private send(msg: ChainToWorker): void {
    this.worker.postMessage(msg);
  }

  setSpeed(speed: number): void {
    this.send({ type: "speed", speed });
  }

  setPaused(paused: boolean): void {
    this.send({ type: "pause", paused });
  }

  seek(mark: number): void {
    this.send({ type: "seek", mark });
  }

  stop(): void {
    this.worker.terminate();
  }
}
