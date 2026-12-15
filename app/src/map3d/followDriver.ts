// The follow camera's side of the scene: feeds the director, aims the rig at each shot, plays a shot's goods and
// plate when the camera lands, and pauses while the viewer steers.

import type { Cue } from "../effects/cues";
import type { FollowShot } from "../effects/readout";
import { focusOf } from "./aim";
import { showShotPlate } from "./cuePlayer";
import { FollowDirector, type FollowAction } from "./director";
import type { SceneParts } from "./scene";

export interface FollowDrive {
  enabled: boolean;
  stream: boolean;
  seat: number | null;
  resetKey: number;
  frameTiles: string[];
  shots: FollowShot[];
  onShow: (shot: FollowShot | null) => void;
}

/** A single tile is framed close; a shot that spans tiles (goods in flight, merged orders) may pull back further. */
const SHOT_ZOOM = 0.4;
const SPAN_ZOOM = 0.8;

export class FollowDriver {
  private director = new FollowDirector();
  private on = false;
  private seat: number | null = null;
  private epoch = -1;
  private pendingShot: FollowShot | null = null;
  private wasSteering = false;
  private onShow: (shot: FollowShot | null) => void = () => {};

  constructor(private parts: () => SceneParts | null) {}

  drive(d: FollowDrive): void {
    const p = this.parts();
    if (!p) return;
    if (d.resetKey !== this.epoch) {
      this.epoch = d.resetKey;
      this.pendingShot = null;
      this.director.clear();
    }
    this.seat = d.seat;
    p.rig.setStream(d.stream);
    p.labels.setSafeArea(d.stream);
    this.frameTo(p, d.frameTiles);
    const turnedOn = d.enabled && !this.on;
    p.rig.setFollowEnabled(d.enabled);
    this.on = d.enabled;
    this.onShow = d.onShow;
    this.director.listen(d.onShow);
    if (!d.enabled) {
      this.pendingShot = null;
      this.director.clear();
      return;
    }
    const now = performance.now();
    const steering = p.rig.steering;
    const action = this.director.offer(d.shots, d.seat, now, steering);
    if (action.type === "start") this.aim(p, action.shot, now, steering);
    else if (turnedOn && !this.director.showing()) p.rig.rest();
  }

  /** Trades, tributes and research of the followed realm play when the camera lands on them, not as plain cues. */
  ownsCue(c: Cue): boolean {
    if (!this.on || this.seat === null || c.seat !== this.seat) return false;
    return c.kind === "trade" || c.kind === "tribute" || c.kind === "research";
  }

  tick(now: number): void {
    const p = this.parts();
    if (!p || !this.on) return;
    const steering = p.rig.steering;
    this.noteSteering(p, now, steering);
    this.act(p, this.director.tick(now, steering, steering), now, steering);
  }

  dispose(): void {
    this.pendingShot = null;
    this.director.listen(() => {});
    this.director.clear();
    this.onShow = () => {};
  }

  private act(p: SceneParts, action: FollowAction, now: number, steering: boolean): void {
    if (action.type === "start") this.aim(p, action.shot, now, steering);
    else if (action.type === "rest") {
      this.pendingShot = null;
      p.rig.rest();
    }
  }

  private frameTo(p: SceneParts, ids: string[]): void {
    if (ids.length === 0) return;
    const frame = focusOf(p.layout, ids, p.rig.fitSpan, 0.48);
    if (frame) p.rig.setFrame(frame.x, frame.z, frame.dist);
  }

  private aim(p: SceneParts, shot: FollowShot, now: number, steering: boolean): void {
    const tiles = shot.frame.length ? shot.frame : [shot.tile];
    const aim = focusOf(p.layout, tiles, p.rig.fitSpan, 0.32);
    if (!aim) return;
    const zoom = tiles.length > 1 ? SPAN_ZOOM : SHOT_ZOOM;
    p.rig.startShot(aim.x, aim.z, Math.min(aim.dist, p.rig.fitSpan * zoom));
    if (steering) {
      this.pendingShot = shot;
      return;
    }
    this.pendingShot = null;
    this.playVisuals(p, shot, now);
  }

  private playVisuals(p: SceneParts, shot: FollowShot, now: number): void {
    if (shot.legs.length) p.parcels.fly(shot.legs, p.labels, (id, lift) => p.tilePos(id, lift), now);
    if (shot.note) showShotPlate(p, shot, now);
  }

  private noteSteering(p: SceneParts, now: number, steering: boolean): void {
    if (steering === this.wasSteering) return;
    this.wasSteering = steering;
    if (steering) {
      this.onShow(null);
      return;
    }
    const cur = this.director.showing();
    this.onShow(cur);
    if (this.pendingShot && cur && this.pendingShot.id === cur.id) {
      this.playVisuals(p, this.pendingShot, now);
      this.pendingShot = null;
    }
  }
}
