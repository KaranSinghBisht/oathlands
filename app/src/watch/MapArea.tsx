// The map and everything drawn over it. In stream layout the overlays sit in Byte's safe area: standings, stock and
// buttons along the top, and the banner, "thinking" line and caption stacked at the bottom so they never overlap.

import { useCallback, useMemo, useState } from "react";
import type { WorldView } from "../data/types";
import type { ChainReplay, ReplayControls } from "../data/useWorld";
import type { Announcement } from "../effects/announce";
import { AnnouncementBanner } from "../effects/AnnouncementBanner";
import type { Feed } from "../effects/useFeed";
import type { FollowDrive } from "../map3d/followDriver";
import { LazyMap3D } from "../map3d/LazyMap3D";
import { FlatMap } from "../mapflat/FlatMap";
import { MapLegend } from "../mapflat/MapLegend";
import { LIVE_TEXT } from "../strings";
import { useLingering } from "../ui/hooks";
import type { AsTarget } from "./callsign";
import { ChainControls } from "./ChainControls";
import { SpeedControls } from "./SpeedControls";
import { ActionCaption, FollowChip, ResourceStrip, StreamTop, ThinkingLine } from "./StreamHud";
import { useStreamFollow } from "./useFollow";
import { useThinking } from "./useThinking";
import { ViewToggle } from "./ViewToggle";

export interface MapAreaProps {
  world: WorldView;
  feed: Feed;
  highlight: number | null;
  forceFlat: boolean;
  reducedMotion: boolean;
  replay: ReplayControls | null;
  chain: ChainReplay | undefined;
  onShowVictory: (() => void) | null;
  stream: boolean;
  as: AsTarget;
  /** The page saw this match's lobby, so the first map view is news for the follow camera. */
  fromLobby: boolean;
  /** The board is not live (polls fail or the relay serves a cached board). */
  stale: boolean;
  /** performance.now() of the last world view, for the round clock. */
  receivedAt: number;
}

type Cam = ReturnType<typeof useStreamFollow>;

function MapViewport({ world, feed, view, flat, reducedMotion, follow, quiet, onFail }: {
  world: WorldView;
  feed: Feed;
  view: { seat: number | null; highlight: number | null };
  flat: boolean;
  reducedMotion: boolean;
  follow: FollowDrive;
  quiet: boolean;
  onFail: (reason: string) => void;
}) {
  const bubbles = quiet ? [] : feed.bubbles;
  if (flat) {
    return <FlatMap world={world} seat={view.seat} highlight={view.highlight} cues={feed.cues} bubbles={bubbles} />;
  }
  return (
    <LazyMap3D
      world={world}
      view={view}
      cues={feed.cues}
      bubbles={bubbles}
      reducedMotion={reducedMotion}
      resetKey={follow.resetKey}
      follow={follow}
      onFail={onFail}
    />
  );
}

/**
 * While following, a banner plays with the shot for its own event, and none plays over a caption about another. The
 * flat map has no follow camera to play shots, so there banners keep their own queue.
 */
function useBannerSync(cam: Cam, camera: boolean) {
  const synced = cam.on && camera;
  const shown = synced ? cam.shown : null;
  // Built from the shot's own event, so it is there however late the shot plays.
  const pinned = shown?.banner ?? null;
  const { isShot } = cam;
  const skip = useCallback((a: Announcement) => isShot(a.seq), [isShot]);
  return { pinned, hold: shown !== null, skip: synced ? skip : undefined };
}

function asNotice(as: AsTarget): string | null {
  if (!as.asked || as.seat !== null) return null;
  return as.ambiguous ? LIVE_TEXT.asAmbiguous(as.asked) : LIVE_TEXT.asMissing(as.asked);
}

interface ChromeProps {
  world: WorldView;
  stream: boolean;
  as: AsTarget;
  cam: Cam;
  onShowVictory: (() => void) | null;
}

/** Standings, stock and buttons: a bar inside the safe area in stream layout, floating chips otherwise. */
function Chrome({ world, stream, as, cam, onShowVictory }: ChromeProps) {
  const toggleFollow = () => cam.setOn((v) => !v);
  if (stream) {
    return (
      <StreamTop
        world={world}
        highlight={as.seat}
        realm={cam.realm}
        followOn={cam.on}
        onToggle={toggleFollow}
        showStock={as.seat !== null || cam.on}
        notice={asNotice(as)}
        onShowVictory={onShowVictory}
      />
    );
  }
  return (
    <>
      <FollowChip realm={cam.realm} on={cam.on} onToggle={toggleFollow} />
      {cam.realm && cam.on ? <ResourceStrip key={cam.realm.seat} realm={cam.realm} /> : null}
      {onShowVictory && (
        <button className="btn btn--small final-btn" onClick={onShowVictory}>
          {LIVE_TEXT.finalStandings}
        </button>
      )}
    </>
  );
}

interface FootProps {
  world: WorldView;
  feed: Feed;
  cam: Cam;
  flat: boolean;
  stream: boolean;
  stale: boolean;
  receivedAt: number;
}

/** How long the thinking line takes to fade out when the realm acts, so it never just blinks off. */
const THINKING_FADE_MS = 450;

/** Banner, "thinking" line and caption: stacked in one column in stream layout, each in its own place otherwise. */
function Foot({ world, feed, cam, flat, stream, stale, receivedAt }: FootProps) {
  const banner = useBannerSync(cam, !flat);
  const now = useThinking(world, cam.seat, cam.on, stale, receivedAt);
  const thinking = useLingering(now && !cam.shown ? now : null, THINKING_FADE_MS);
  const parts = (
    <>
      <AnnouncementBanner items={feed.announcements} world={world} {...banner} />
      {thinking.value ? <ThinkingLine thinking={thinking.value} leaving={thinking.leaving} /> : null}
      {cam.shown ? <ActionCaption shot={cam.shown} world={world} /> : null}
    </>
  );
  return stream ? <div className="stream-foot">{parts}</div> : parts;
}

export function MapArea(props: MapAreaProps) {
  const { world, feed, highlight, forceFlat, reducedMotion, replay, chain, stream, as, fromLobby, stale, receivedAt } = props;
  const [flatReason, setFlatReason] = useState<string | null>(null);
  const [viewSeat, setViewSeat] = useState<number | null>(null);
  const view = useMemo(() => ({ seat: viewSeat, highlight }), [viewSeat, highlight]);
  const resetKey = chain?.epoch ?? 0;
  const autoFollow = as.seat !== null || (stream && as.asked !== "");
  const cam = useStreamFollow(world, as.seat, viewSeat, resetKey, autoFollow, fromLobby);
  const follow = useMemo(
    () => ({ enabled: cam.on, stream, seat: cam.seat, resetKey, frameTiles: cam.frameTiles, shots: cam.shots, onShow: cam.onShow }),
    [cam.on, cam.seat, cam.frameTiles, cam.shots, cam.onShow, stream, resetKey],
  );
  const onFail = useCallback((reason: string) => setFlatReason(reason), []);
  const flat = forceFlat || flatReason !== null;
  return (
    <div className="watch__map">
      <MapViewport world={world} feed={feed} view={view} flat={flat} reducedMotion={reducedMotion} follow={follow} quiet={stream || cam.on} onFail={onFail} />
      {!stream && <ViewToggle realms={world.realms} seat={viewSeat} onChange={setViewSeat} />}
      {!flat && !stream && (
        <div className="minimap" aria-hidden>
          <FlatMap world={world} seat={viewSeat} highlight={highlight} mini />
        </div>
      )}
      {!stream && <MapLegend world={world} seat={viewSeat} />}
      <Chrome world={world} stream={stream} as={as} cam={cam} onShowVictory={props.onShowVictory} />
      <Foot world={world} feed={feed} cam={cam} flat={flat} stream={stream} stale={stale} receivedAt={receivedAt} />
      {replay && chain && <ChainControls replay={replay} chain={chain} world={world} />}
      {replay && !chain && <SpeedControls replay={replay} />}
      {flatReason && (
        <div className="chip chip--info flat-note" title={flatReason}>
          Flat map: 3D is unavailable here
        </div>
      )}
    </div>
  );
}
