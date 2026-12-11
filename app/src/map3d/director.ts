// Plays follow shots in seq order. If more than two are waiting, the older ones are dropped so a stalled
// queue jumps to the recent events instead of narrating the match a minute late.

import type { FollowShot } from "../effects/readout";

export type FollowAction =
  { type: "start"; shot: FollowShot } | { type: "keep" } | { type: "rest" };

const MAX_WAIT = 2;
/** A shot still on screen is finished before a newer one, unless it has been up longer than this. */
const STALE_MS = 8000;

export class FollowDirector {
  private done = new Set<string>();
  private wait: FollowShot[] = [];
  private current: FollowShot | null = null;
  private shownAt = 0;
  private onShow: (shot: FollowShot | null) => void = () => {};

  listen(fn: (shot: FollowShot | null) => void): void {
    this.onShow = fn;
  }

  showing(): FollowShot | null {
    return this.current;
  }

  clear(): void {
    this.done.clear();
    this.wait = [];
    this.current = null;
    this.shownAt = 0;
    this.onShow(null);
  }

  offer(shots: FollowShot[], suppressNotify = false): FollowAction {
    this.enqueue(shots);
    const jumped = this.prune(suppressNotify);
    if (jumped) return { type: "start", shot: jumped };
    if (this.current || this.wait.length === 0) return { type: "keep" };
    return { type: "start", shot: this.take(suppressNotify) };
  }

  /** The hold on the current shot ended. */
  advance(suppressNotify = false): FollowAction {
    if (this.current) this.done.add(this.current.id);
    this.current = null;
    if (this.wait.length === 0) {
      if (!suppressNotify) this.onShow(null);
      return { type: "rest" };
    }
    return { type: "start", shot: this.take(suppressNotify) };
  }

  private enqueue(shots: FollowShot[]): void {
    for (const shot of shots) {
      if (this.done.has(shot.id) || shot.id === this.current?.id) continue;
      if (this.wait.some((w) => w.id === shot.id)) continue;
      this.wait.push(shot);
    }
    this.wait.sort((a, b) => a.seq - b.seq);
  }

  private prune(suppressNotify: boolean): FollowShot | null {
    if (this.wait.length > MAX_WAIT) {
      for (const shot of this.wait.splice(0, this.wait.length - MAX_WAIT))
        this.done.add(shot.id);
    }
    const newest = this.wait[this.wait.length - 1];
    if (!this.current || !newest || performance.now() - this.shownAt < STALE_MS)
      return null;
    this.done.add(this.current.id);
    const last = this.wait.pop();
    if (!last) return null;
    for (const shot of this.wait) this.done.add(shot.id);
    this.wait = [];
    return this.show(last, suppressNotify);
  }

  private take(suppressNotify: boolean): FollowShot {
    const next = this.wait.shift();
    if (!next) throw new Error("Follow queue was empty");
    return this.show(next, suppressNotify);
  }

  private show(shot: FollowShot, suppressNotify: boolean): FollowShot {
    this.current = shot;
    this.shownAt = performance.now();
    if (!suppressNotify) this.onShow(shot);
    return shot;
  }
}
