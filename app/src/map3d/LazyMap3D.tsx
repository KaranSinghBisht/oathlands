// The 3D map, loaded as its own chunk (three.js is most of the bundle). If the chunk can't load, the page falls
// back to the flat map through `onFail`, the same as when WebGL is missing.

import { Component, Suspense, lazy, type ComponentProps, type ReactNode } from "react";

const Map3DChunk = lazy(() => import("./Map3D").then((m) => ({ default: m.Map3D })));

type Props = ComponentProps<typeof Map3DChunk>;

class ChunkBoundary extends Component<{ onFail: (reason: string) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(err: unknown): void {
    this.props.onFail(err instanceof Error ? err.message : "The 3D map could not load.");
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

export function LazyMap3D(props: Props) {
  return (
    <ChunkBoundary onFail={props.onFail}>
      <Suspense fallback={<div className="map3d"><div className="map3d__loading">Unrolling the map…</div></div>}>
        <Map3DChunk {...props} />
      </Suspense>
    </ChunkBoundary>
  );
}
