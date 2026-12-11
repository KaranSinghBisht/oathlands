// The 3D map: renderer, lights, layers and the frame loop. React owns none of this; Map3D.tsx drives it.

import * as THREE from "three";
import type { WorldView } from "../data/types";
import type { Bubble, Cue } from "../effects/cues";
import type { FollowShot } from "../effects/readout";
import { ArmyLayer } from "./armies";
import { focusOf } from "./aim";
import { loadMapAssets, type MapAssets } from "./assets";
import { BorderLayer } from "./borders";
import { CapitalLayer } from "./capitals";
import { playCue, showShotPlate } from "./cuePlayer";
import { FollowDirector } from "./director";
import { FeatureLayer } from "./features";
import { FxLayer } from "./fx";
import { LabelLayer } from "./labels";
import { syncBubbles } from "./mapLabels";
import { Layout } from "./layout";
import { Parcels } from "./parcels";
import { ParchmentLayer } from "./parchment";
import { CameraRig } from "./rig";
import { applyWorld } from "./sync";
import { TileLayer } from "./tiles";
import { prewarm } from "./warmup";

export interface FollowDrive {
  enabled: boolean;
  stream: boolean;
  seat: number | null;
  resetKey: number;
  frameTiles: string[];
  shots: FollowShot[];
  onShow: (shot: FollowShot | null) => void;
}

export interface MapViewOptions {
  /** Show the world through one realm's explored tiles; null shows everything any realm has explored. */
  seat: number | null;
  highlight: number | null;
}

export interface SceneParts {
  layout: Layout;
  tiles: TileLayer;
  parchment: ParchmentLayer;
  borders: BorderLayer;
  features: FeatureLayer;
  capitals: CapitalLayer;
  armies: ArmyLayer;
  fx: FxLayer;
  parcels: Parcels;
  rig: CameraRig;
  labels: LabelLayer;
  world: WorldView | null;
  /** What the ground was last built from; see sync.ts. */
  groundKey: string;
  colorOf: (seat: number | null) => string;
  tilePos: (id: string | null, lift?: number) => THREE.Vector3 | null;
}

const MAX_PIXEL_RATIO = 2;

export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(
    Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO),
  );
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Only tiles cast shadows; the map is redrawn into the shadow map when they change or animate, not every frame.
  renderer.shadowMap.autoUpdate = false;
  return renderer;
}

export class MapScene {
  private scene = new THREE.Scene();
  private parts: SceneParts | null = null;
  private assets: MapAssets | null = null;
  private frame = 0;
  private pendingCues: Cue[] = [];
  private bubbles: Bubble[] = [];
  private view: MapViewOptions = { seat: null, highlight: null };
  private director = new FollowDirector();
  private followOn = false;
  private followSeat: number | null = null;
  private followEpoch = -1;
  private pendingShot: FollowShot | null = null;
  private wasSteering = false;
  private onShow: (shot: FollowShot | null) => void = () => {};
  private resizeObserver: ResizeObserver;
  private hemi = new THREE.HemisphereLight("#e9efff", "#5b4a33", 1.35);
  private sun = new THREE.DirectionalLight("#fff0d8", 2.4);
  private contextHandlers: ((e: Event) => void)[] = [];
  private disposed = false;

  private constructor(
    private host: HTMLElement,
    private canvas: HTMLCanvasElement,
    private renderer: THREE.WebGLRenderer,
    private reducedMotion: boolean,
  ) {
    this.scene.add(this.hemi);
    this.sun.position.set(-6, 14, 8);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun, this.sun.target);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.loop = this.loop.bind(this);
  }

  /** Throws if WebGL can't be created or the models can't load; the caller falls back to the flat map. */
  static async create(
    host: HTMLElement,
    reducedMotion: boolean,
  ): Promise<MapScene> {
    const canvas = document.createElement("canvas");
    canvas.className = "map3d-canvas";
    host.appendChild(canvas);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = createRenderer(canvas);
    } catch (err) {
      canvas.remove();
      throw err instanceof Error ? err : new Error("WebGL is not available");
    }
    const scene = new MapScene(host, canvas, renderer, reducedMotion);
    try {
      scene.assets = await loadMapAssets();
    } catch (err) {
      scene.dispose();
      throw err;
    }
    const prevent = (e: Event) => e.preventDefault();
    scene.contextHandlers.push(prevent);
    canvas.addEventListener("webglcontextlost", prevent);
    scene.frame = requestAnimationFrame(scene.loop);
    return scene;
  }

  onContextLost(handler: () => void): void {
    this.contextHandlers.push(handler);
    this.canvas.addEventListener("webglcontextlost", handler);
  }

  private build(world: WorldView): SceneParts {
    if (!this.assets) throw new Error("Map assets are not loaded");
    this.teardownParts();
    const layout = new Layout(world.map.cols, world.map.rows);
    const capacity = world.map.cols * world.map.rows;
    const labels = new LabelLayer(this.host);
    const parts: SceneParts = {
      layout,
      labels,
      world: null,
      groundKey: "",
      rig: new CameraRig(layout, this.canvas, this.reducedMotion),
      tiles: new TileLayer(this.assets, layout, capacity),
      parchment: new ParchmentLayer(this.assets, layout, capacity),
      borders: new BorderLayer(layout),
      features: new FeatureLayer(this.assets, layout),
      capitals: new CapitalLayer(layout),
      armies: new ArmyLayer(layout, labels, this.reducedMotion),
      fx: new FxLayer(this.reducedMotion),
      parcels: new Parcels(),
      colorOf: () => "#888888",
      tilePos: () => null,
    };
    this.scene.add(...this.groups(parts));
    const half = Math.max(layout.width, layout.depth) / 2 + 2;
    Object.assign(this.sun.shadow.camera, {
      left: -half,
      right: half,
      top: half,
      bottom: -half,
      near: 1,
      far: 50,
    });
    this.sun.shadow.camera.updateProjectionMatrix();
    parts.rig.setHoldHandler(this.onHold);
    this.parts = parts;
    this.resize();
    return parts;
  }

  private groups(p: SceneParts): THREE.Object3D[] {
    return [
      p.parchment.group,
      p.tiles.group,
      p.borders.group,
      p.features.group,
      p.capitals.group,
      p.armies.group,
      p.fx.group,
    ];
  }

  setWorld(world: WorldView, view: MapViewOptions): void {
    if (this.disposed) return;
    const first =
      !this.parts || !this.parts.layout.same(world.map.cols, world.map.rows);
    const viewChanged =
      view.seat !== this.view.seat || view.highlight !== this.view.highlight;
    const p = first ? this.build(world) : (this.parts as SceneParts);
    if (first)
      prewarm(
        this.renderer,
        this.scene,
        p.rig.camera,
        p,
        world.realms.map((r) => r.color),
      );
    this.view = view;
    const animate = !first && !viewChanged && !this.reducedMotion;
    const rebuilt = applyWorld(p, world, view, {
      now: performance.now(),
      animate,
      force: first || viewChanged,
    });
    if (rebuilt) this.renderer.shadowMap.needsUpdate = true;
  }

  play(cues: Cue[]): void {
    this.pendingCues.push(...cues);
  }

  clearCues(): void {
    this.pendingCues.length = 0;
  }

  /** In a realm's view, effects on tiles that realm has never seen stay hidden. */
  private cueVisible(c: Cue): boolean {
    const seat = this.view.seat;
    if (seat === null || c.seat === seat || !c.tile) return true;
    const tile = this.parts?.world?.tiles.find((t) => t.id === c.tile);
    return !!tile && tile.exploredBy.includes(seat);
  }

  private followOwnsCue(c: Cue): boolean {
    if (!this.followOn || this.followSeat === null || c.seat !== this.followSeat) return false;
    return c.kind === "trade" || c.kind === "tribute" || c.kind === "research";
  }

  setBubbles(bubbles: Bubble[]): void {
    this.bubbles = bubbles;
  }

  setFollow(drive: FollowDrive): void {
    const p = this.parts;
    if (!p) return;
    if (drive.resetKey !== this.followEpoch) {
      this.followEpoch = drive.resetKey;
      this.pendingShot = null;
      this.director.clear();
    }
    this.followSeat = drive.seat;
    p.rig.setStream(drive.stream);
    this.frameTo(drive.frameTiles);
    const turnedOn = drive.enabled && !this.followOn;
    p.rig.setFollowEnabled(drive.enabled);
    this.followOn = drive.enabled;
    this.onShow = drive.onShow;
    this.director.listen(drive.onShow);
    if (!drive.enabled) {
      this.pendingShot = null;
      this.director.clear();
      return;
    }
    const steering = p.rig.steering;
    const action = this.director.offer(drive.shots, steering);
    if (action.type === "start") this.aimShot(action.shot, performance.now(), steering);
    else if (turnedOn && !this.director.showing()) p.rig.rest();
  }

  private frameTo(ids: string[]): void {
    const p = this.parts;
    if (!p || ids.length === 0) return;
    const frame = focusOf(p.layout, ids, p.rig.fitSpan, 0.48);
    if (frame) p.rig.setFrame(frame.x, frame.z, frame.dist);
  }

  private aimShot(shot: FollowShot, now: number, steering: boolean): void {
    const p = this.parts;
    if (!p) return;
    const aim = focusOf(p.layout, [shot.tile], p.rig.fitSpan, 0.32);
    if (!aim) return;
    p.rig.startShot(aim.x, aim.z, Math.min(aim.dist, p.rig.fitSpan * 0.4));
    if (steering) {
      this.pendingShot = shot;
      return;
    }
    this.pendingShot = null;
    this.playShotVisuals(p, shot, now);
  }

  private playShotVisuals(p: SceneParts, shot: FollowShot, now: number): void {
    if (shot.legs.length) {
      p.parcels.fly(shot.legs, p.labels, (id, lift) => p.tilePos(id, lift), now);
    }
    if (shot.note) showShotPlate(p, shot, now);
  }

  private onHold = (): void => {
    const p = this.parts;
    if (!p || !this.followOn) return;
    const steering = p.rig.steering;
    const action = this.director.advance(steering);
    if (action.type === "start") this.aimShot(action.shot, performance.now(), steering);
    else {
      this.pendingShot = null;
      p.rig.rest();
    }
  };

  private noteSteering(now: number): void {
    if (!this.followOn || !this.parts) return;
    const steering = this.parts.rig.steering;
    if (steering === this.wasSteering) return;
    this.wasSteering = steering;
    if (steering) {
      this.onShow(null);
      return;
    }
    const cur = this.director.showing();
    this.onShow(cur);
    if (this.pendingShot && cur && this.pendingShot.id === cur.id) {
      this.playShotVisuals(this.parts, this.pendingShot, now);
      this.pendingShot = null;
    }
  }

  private resize(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.parts?.rig.resize(w, h);
  }

  private loop(now: number): void {
    if (this.disposed) return;
    this.frame = requestAnimationFrame(this.loop);
    const p = this.parts;
    if (!p) return;
    if (this.pendingCues.length) {
      let write = 0;
      for (let i = 0; i < this.pendingCues.length; i++) {
        const c = this.pendingCues[i];
        if (c.at <= now) {
          if (this.cueVisible(c)) playCue(p, c, now, this.followOwnsCue(c));
        } else {
          this.pendingCues[write++] = c;
        }
      }
      this.pendingCues.length = write;
    }
    p.parcels.tick(p.labels, now);
    syncBubbles(
      p,
      this.bubbles,
      now,
      this.view.seat,
      this.host.clientWidth < 900 ? 2 : 3,
    );
    if (p.tiles.tick(now)) this.renderer.shadowMap.needsUpdate = true;
    p.armies.tick(now);
    p.capitals.tick(now);
    p.features.tick(now);
    p.borders.tick(now);
    p.fx.tick(now);
    p.rig.tick(now);
    this.noteSteering(now);
    this.renderer.render(this.scene, p.rig.camera);
    p.labels.project(
      p.rig.camera,
      this.host.clientWidth,
      this.host.clientHeight,
      now,
    );
  }

  private teardownParts(): void {
    const p = this.parts;
    if (!p) return;
    p.parcels.dispose(p.labels, performance.now());
    this.groups(p).forEach((g) => this.scene.remove(g));
    [
      p.tiles,
      p.parchment,
      p.borders,
      p.features,
      p.capitals,
      p.armies,
      p.fx,
      p.rig,
      p.labels,
    ].forEach((l) => l.dispose());
    this.parts = null;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.pendingCues.length = 0;
    this.bubbles = [];
    this.pendingShot = null;
    this.director.listen(() => {});
    this.director.clear();
    this.onShow = () => {};
    for (const h of this.contextHandlers) this.canvas.removeEventListener("webglcontextlost", h);
    this.contextHandlers.length = 0;
    this.teardownParts();
    this.hemi.dispose();
    this.sun.dispose();
    this.assets?.dispose();
    this.renderer.dispose();
    // Browsers keep only about 16 live WebGL contexts and free old ones on garbage collection.
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
