// Plays follow shots in seq order on a wall clock. Never dropped: the followed realm's own shots and the major moments
// of anyone (captures, a fall, wars, oaths, a steward taking over), each of which carries its banner. When the queue
// grows, other realms' routine shots go first, then their first contacts and ages, oldest first. When several own
// orders wait, one world view's routine orders are merged into one caption and holds get shorter. A reason that
// arrives on a later poll updates its shot in place.

import type { FollowShot } from "../effects/readout";
import { holdMs, mergedText, mergeShots } from "../effects/shotMerge";

export type FollowAction = { type: "start"; shot: FollowShot } | { type: "keep" } | { type: "rest" };

/** Other realms' droppable shots that may wait: fewer while the followed realm has its own waiting. */
const OTHERS_MAX = 3;
const OTHERS_BEHIND_OWN = 2;
/** Own shots waiting (with the one about to start) before one view's orders are merged. */
const MERGE_FROM = 3;
const MERGE_TEXT_MAX = 200;
/** A long backlog (a reconnect after an outage) merges harder so the stream catches up. */
const BACKLOG = 8;
/** After the viewer lets go of the map, the caption on screen stays at least this long. */
const STEER_GRACE_MS = 1500;
const LATE_REASON_MS = 2500;

export class FollowDirector {
  private done = new Set<string>();
  private wait: FollowShot[] = [];
  private current: FollowShot | null = null;
  private shownAt = 0;
  private until = 0;
  private seat: number | null = null;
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
    this.until = 0;
    this.onShow(null);
  }

  /** New shots from a world view, and earlier ones sent again because their reason arrived late. */
  offer(shots: FollowShot[], seat: number | null, now: number, quiet = false): FollowAction {
    this.seat = seat;
    for (const shot of shots) this.accept(shot, now, quiet);
    this.wait.sort((a, b) => a.seq - b.seq);
    if (this.current) {
      // Shots now waiting shorten the hold on screen, but never below what was promised a moment ago.
      this.until = Math.max(now, Math.min(this.until, this.shownAt + holdMs(this.current, this.wait.length)));
      this.prune();
      return { type: "keep" };
    }
    if (this.wait.length === 0) return { type: "keep" };
    const action = this.start(now, quiet);
    this.prune();
    return action;
  }

  /** Called every frame. The hold ends on wall-clock time, so a low frame rate cannot stretch it. */
  tick(now: number, steering: boolean, quiet = false): FollowAction {
    if (!this.current) return { type: "keep" };
    if (steering) {
      this.until = Math.max(this.until, now + STEER_GRACE_MS);
      return { type: "keep" };
    }
    if (now < this.until) return { type: "keep" };
    this.done.add(this.current.id);
    this.current = null;
    if (this.wait.length === 0) {
      if (!quiet) this.onShow(null);
      return { type: "rest" };
    }
    return this.start(now, quiet);
  }

  private mine(shot: FollowShot): boolean {
    return shot.seat === this.seat;
  }

  private accept(shot: FollowShot, now: number, quiet: boolean): void {
    if (this.current?.seqs.includes(shot.seq)) {
      this.patchCurrent(shot, now, quiet);
      return;
    }
    const i = this.wait.findIndex((w) => w.id === shot.id);
    if (i >= 0) {
      if (!this.wait[i].why && shot.why) this.wait[i] = shot;
      return;
    }
    if (this.done.has(shot.id)) return;
    this.wait.push(shot);
  }

  private patchCurrent(shot: FollowShot, now: number, quiet: boolean): void {
    const cur = this.current;
    if (!cur || !shot.why) return;
    let next: FollowShot | null = null;
    if (cur.parts) {
      const parts = cur.parts.map((p) => (p.seq === shot.seq && !p.why ? shot : p));
      if (parts.some((p, k) => p !== cur.parts?.[k])) next = { ...mergeShots(parts), id: cur.id };
    } else if (!cur.why) {
      next = { ...cur, why: shot.why };
    }
    if (!next) return;
    this.current = next;
    // The reason just appeared: give the longer caption its reading time, and the new line a moment to be seen.
    this.until = Math.max(this.until, this.shownAt + holdMs(next, this.wait.length), now + LATE_REASON_MS);
    if (!quiet) this.onShow(next);
  }

  private start(now: number, quiet: boolean): FollowAction {
    const shot = this.takeNext();
    this.current = shot;
    this.shownAt = now;
    this.until = now + holdMs(shot, this.wait.length);
    if (!quiet) this.onShow(shot);
    return { type: "start", shot };
  }

  private takeNext(): FollowShot {
    const first = this.wait.shift();
    if (!first) throw new Error("The follow queue was empty");
    if (!this.mine(first) || first.big) return first;
    const own = this.wait.filter((s) => this.mine(s)).length + 1;
    if (own < MERGE_FROM) return first;
    const size = own > BACKLOG ? 6 : 4;
    const group = [first];
    // A run of routine orders only: a louder own moment (a founding, a steward taking over) ends the run, so it keeps
    // its own caption and nothing after it is told before it.
    for (const s of this.wait.filter((w) => this.mine(w))) {
      if (s.big || s.batch !== first.batch) break;
      if (group.length >= size || mergedText([...group, s]).length > MERGE_TEXT_MAX) break;
      group.push(s);
    }
    if (group.length === 1) return first;
    this.wait = this.wait.filter((w) => !group.includes(w));
    for (const s of group) this.done.add(s.id);
    return mergeShots(group);
  }

  /** Drops other realms' routine shots first, then their contacts and ages; never own or major ones. */
  private prune(): void {
    const droppable = this.wait.filter((s) => !this.mine(s) && s.tier > 0);
    const ownWaiting = this.wait.some((s) => this.mine(s));
    let excess = droppable.length - (ownWaiting ? OTHERS_BEHIND_OWN : OTHERS_MAX);
    if (excess <= 0) return;
    const drop = new Set<FollowShot>();
    for (const tier of [2, 1]) {
      for (const s of droppable) {
        if (excess <= 0) break;
        if (s.tier !== tier) continue;
        drop.add(s);
        excess -= 1;
      }
    }
    for (const s of drop) this.done.add(s.id);
    this.wait = this.wait.filter((s) => !drop.has(s));
  }
}
