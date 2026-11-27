import { useEffect, useRef, useState } from "react";
import type { WorldView } from "../data/types";
import type { Bubble, Cue } from "../effects/cues";
import { MapScene, type MapViewOptions } from "./scene";

interface Props {
  world: WorldView;
  view: MapViewOptions;
  cues: Cue[];
  bubbles: Bubble[];
  reducedMotion: boolean;
  /** Called when WebGL or the models fail; the page switches to the flat map. */
  onFail: (reason: string) => void;
}

export function Map3D({ world, view, cues, bubbles, reducedMotion, onFail }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<MapScene | null>(null);
  const [ready, setReady] = useState(false);
  const played = useRef(new Set<string>());
  const failRef = useRef(onFail);
  failRef.current = onFail;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let cancelled = false;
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
  }, [reducedMotion]);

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

  return (
    <div className="map3d" ref={host}>
      {!ready && <div className="map3d__loading">Unrolling the map…</div>}
    </div>
  );
}
