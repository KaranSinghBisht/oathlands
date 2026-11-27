// The 3D map: renderer, lights, layers and the frame loop. React owns none of this; Map3D.tsx drives it.

import * as THREE from "three";
import { parseTileId } from "../data/hex";
import type { Army, City, Tile, WorldView } from "../data/types";
import type { Bubble, Cue } from "../effects/cues";
import { ArmyLayer } from "./armies";
import { loadMapAssets, type MapAssets } from "./assets";
import { BorderLayer } from "./borders";
import { playCue } from "./cuePlayer";
import { FxLayer } from "./fx";
import { LabelLayer } from "./labels";
import { syncBubbles, syncCityLabels } from "./mapLabels";
import { Layout } from "./layout";
import { surfaceHeight } from "./models";
import { ParchmentLayer } from "./parchment";
import { CameraRig } from "./rig";
import { TileLayer } from "./tiles";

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
  armies: ArmyLayer;
  fx: FxLayer;
  rig: CameraRig;
  labels: LabelLayer;
  world: WorldView | null;
  colorOf: (seat: number) => string;
  tilePos: (id: string | null, lift?: number) => THREE.Vector3 | null;
}

export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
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
  private resizeObserver: ResizeObserver;
  private sun = new THREE.DirectionalLight("#fff0d8", 2.4);
  private disposed = false;

  private constructor(
    private host: HTMLElement,
    private canvas: HTMLCanvasElement,
    private renderer: THREE.WebGLRenderer,
    private reducedMotion: boolean,
  ) {
    this.scene.add(new THREE.HemisphereLight("#e9efff", "#5b4a33", 1.35));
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
  static async create(host: HTMLElement, reducedMotion: boolean): Promise<MapScene> {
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
    canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
    scene.frame = requestAnimationFrame(scene.loop);
    return scene;
  }

  onContextLost(handler: () => void): void {
    this.canvas.addEventListener("webglcontextlost", handler);
  }

  private build(world: WorldView): SceneParts {
    if (!this.assets) throw new Error("Map assets are not loaded");
    this.teardownParts();
    const layout = new Layout(world.map.cols, world.map.rows);
    const capacity = world.map.cols * world.map.rows;
    const labels = new LabelLayer(this.host);
    const rig = new CameraRig(layout, this.canvas, this.reducedMotion);
    const parts: SceneParts = {
      layout, labels, rig, world: null,
      tiles: new TileLayer(this.assets, layout, capacity),
      parchment: new ParchmentLayer(this.assets, layout, capacity),
      borders: new BorderLayer(layout),
      armies: new ArmyLayer(layout, labels, this.reducedMotion),
      fx: new FxLayer(this.reducedMotion),
      colorOf: () => "#888888",
      tilePos: () => null,
    };
    this.scene.add(parts.parchment.group, parts.tiles.group, parts.borders.group, parts.armies.group, parts.fx.group);
    const half = Math.max(layout.width, layout.depth) / 2 + 2;
    Object.assign(this.sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 50 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.parts = parts;
    this.resize();
    return parts;
  }

  setWorld(world: WorldView, view: MapViewOptions): void {
    if (this.disposed) return;
    const first = !this.parts || !this.parts.layout.same(world.map.cols, world.map.rows);
    const viewChanged = view.seat !== this.view.seat || view.highlight !== this.view.highlight;
    const p = first ? this.build(world) : (this.parts as SceneParts);
    this.view = view;
    p.world = world;
    const colors = new Map(world.realms.map((r) => [r.seat, r.color]));
    p.colorOf = (seat) => colors.get(seat) ?? "#8a8a8a";
    const tilesById = new Map(world.tiles.map((t) => [t.id, t]));
    p.tilePos = (id, lift = 0) => {
      const cr = parseTileId(id);
      return cr ? p.layout.at(cr.col, cr.row, surfaceHeight(tilesById.get(id ?? "")) + lift) : null;
    };
    const seen = (t: Tile) => (view.seat === null ? t.exploredBy.length > 0 : t.exploredBy.includes(view.seat));
    const citiesByTile = new Map<string, City>(world.cities.map((c) => [c.tile, c]));
    const now = performance.now();
    const ctx = { tilesById, cols: world.map.cols, rows: world.map.rows, realmNameOf: (s: number) => world.realms.find((r) => r.seat === s)?.realm ?? "" };
    p.tiles.update(world.tiles, citiesByTile, seen, p.colorOf, ctx, now, !first && !viewChanged && !this.reducedMotion);
    p.parchment.update(world.tiles, (t) => !seen(t));
    p.borders.update(world.tiles, seen, p.colorOf);
    const armyVisible = (a: Army) => view.seat === null || a.owner === view.seat || !!tilesById.get(a.tile)?.exploredBy.includes(view.seat);
    p.armies.update(world.armies, tilesById, armyVisible, p.colorOf, now);
    const cityVisible = (c: City) => {
      const t = tilesById.get(c.tile);
      return (!!t && seen(t)) || c.owner === view.seat;
    };
    syncCityLabels(p, world, cityVisible, view.highlight, now);
  }

  play(cues: Cue[]): void {
    this.pendingCues.push(...cues);
  }

  /** In a realm's view, effects on tiles that realm has never seen stay hidden. */
  private cueVisible(c: Cue): boolean {
    const seat = this.view.seat;
    if (seat === null || c.seat === seat || !c.tile) return true;
    const tile = this.parts?.world?.tiles.find((t) => t.id === c.tile);
    return !!tile && tile.exploredBy.includes(seat);
  }

  setBubbles(bubbles: Bubble[]): void {
    this.bubbles = bubbles;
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
      const due = this.pendingCues.filter((c) => c.at <= now);
      this.pendingCues = this.pendingCues.filter((c) => c.at > now);
      due.filter((c) => this.cueVisible(c)).forEach((c) => playCue(p, c, now));
    }
    syncBubbles(p, this.bubbles, now, this.view.seat, this.host.clientWidth < 900 ? 2 : 3);
    p.tiles.tick(now);
    p.armies.tick(now);
    p.fx.tick(now);
    p.rig.tick(now);
    this.renderer.render(this.scene, p.rig.camera);
    p.labels.project(p.rig.camera, this.host.clientWidth, this.host.clientHeight, now);
  }

  private teardownParts(): void {
    const p = this.parts;
    if (!p) return;
    [p.parchment.group, p.tiles.group, p.borders.group, p.armies.group, p.fx.group].forEach((g) => this.scene.remove(g));
    p.tiles.dispose();
    p.parchment.dispose();
    p.borders.dispose();
    p.armies.dispose();
    p.fx.dispose();
    p.rig.dispose();
    p.labels.dispose();
    this.parts = null;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.teardownParts();
    this.assets?.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }
}
