import { useEffect, useRef, useState } from "react";
import type { WorldView } from "../data/types";
import type { Bubble, Cue } from "../effects/cues";
import { MapScene, type FollowDrive, type MapViewOptions } from "./scene";

interface Props {
  world: WorldView;
  view: MapViewOptions;
  cues: Cue[];
  bubbles: Bubble[];
  reducedMotion: boolean;
  resetKey?: number;
  follow?: FollowDrive | null;
  /** Called when WebGL or the models fail; the page switches to the flat map. */
  onFail: (reason: string) => void;
}

function useMapLifecycle(
  host: { current: HTMLDivElement | null },
  scene: { current: MapScene | null },
  reducedMotion: boolean,
  failRef: { current: (reason: string) => void },
): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let cancelled = false;
    setReady(false);
    MapScene.create(el, reducedMotion)
      .then((s) => {
        if (cancelled) return s.dispose();
        scene.current = s;
        s.onContextLost(() => failRef.current("The graphics context was lost."));
        setReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) failRef.current(err instanceof Error ? err.message : "WebGL is not available.");
      });
    return () => {
      cancelled = true;
      scene.current?.dispose();
      scene.current = null;
    };
  }, [host, scene, reducedMotion, failRef]);
  return ready;
}

export function Map3D({
  world,
  view,
  cues,
  bubbles,
  reducedMotion,
  resetKey = 0,
  follow,
  onFail,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<MapScene | null>(null);
  const played = useRef(new Set<string>());
  const failRef = useRef(onFail);
  failRef.current = onFail;
  const ready = useMapLifecycle(host, scene, reducedMotion, failRef);

  useEffect(() => {
    played.current.clear();
    scene.current?.clearCues();
  }, [world.matchId, resetKey]);

  useEffect(() => {
    if (!ready || !scene.current) return;
    try {
      scene.current.setWorld(world, view);
    } catch (err) {
      failRef.current(err instanceof Error ? err.message : "The 3D map failed to draw.");
    }
  }, [ready, world, view]);

  useEffect(() => {
    if (!ready || !scene.current) return;
    const fresh = cues.filter((c) => !played.current.has(c.id));
    fresh.forEach((c) => played.current.add(c.id));
    if (fresh.length) scene.current.play(fresh);
  }, [ready, cues]);

  useEffect(() => {
    if (ready) scene.current?.setBubbles(bubbles);
  }, [ready, bubbles]);

  useEffect(() => {
    if (ready && follow) scene.current?.setFollow(follow);
  }, [ready, follow]);

  return (
    <div className="map3d" ref={host}>
      {!ready && <div className="map3d__loading">Unrolling the map…</div>}
    </div>
  );
}
