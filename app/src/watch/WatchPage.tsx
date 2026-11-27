import { useCallback, useEffect, useMemo, useState } from "react";
import { winnerSeat } from "../data/normalize";
import type { WorldView } from "../data/types";
import { sourceFor, useWorld, type ReplayControls, type WorldFeed } from "../data/useWorld";
import { AnnouncementBanner } from "../effects/AnnouncementBanner";
import { useFeed, type Feed } from "../effects/useFeed";
import { LazyMap3D } from "../map3d/LazyMap3D";
import { FlatMap } from "../mapflat/FlatMap";
import { MapLegend } from "../mapflat/MapLegend";
import { Rail } from "../panels/Rail";
import { randomLocalPath } from "../replay/config";
import { NOT_FOUND_TEXT } from "../strings";
import { useMediaQuery, useReducedMotion } from "../ui/hooks";
import { Header } from "./Header";
import { SpeedControls } from "./SpeedControls";
import { VictoryCard } from "./VictoryCard";
import { ViewToggle } from "./ViewToggle";
import { WaitingScreen } from "./WaitingScreen";

interface Props {
  matchId: string;
  search: URLSearchParams;
}

interface MapAreaProps {
  world: WorldView;
  feed: Feed;
  highlight: number | null;
  forceFlat: boolean;
  reducedMotion: boolean;
  replay: ReplayControls | null;
  onShowVictory: (() => void) | null;
}

function MapArea({ world, feed, highlight, forceFlat, reducedMotion, replay, onShowVictory }: MapAreaProps) {
  const [flatReason, setFlatReason] = useState<string | null>(null);
  const [viewSeat, setViewSeat] = useState<number | null>(null);
  const view = useMemo(() => ({ seat: viewSeat, highlight }), [viewSeat, highlight]);
  const onFail = useCallback((reason: string) => setFlatReason(reason), []);
  const flat = forceFlat || flatReason !== null;
  return (
    <div className="watch__map">
      {flat ? (
        <FlatMap world={world} seat={viewSeat} highlight={highlight} cues={feed.cues} bubbles={feed.bubbles} />
      ) : (
        <LazyMap3D world={world} view={view} cues={feed.cues} bubbles={feed.bubbles} reducedMotion={reducedMotion} onFail={onFail} />
      )}
      <ViewToggle realms={world.realms} seat={viewSeat} onChange={setViewSeat} />
      <AnnouncementBanner items={feed.announcements} world={world} />
      {!flat && (
        <div className="minimap" aria-hidden>
          <FlatMap world={world} seat={viewSeat} highlight={highlight} mini />
        </div>
      )}
      <MapLegend world={world} seat={viewSeat} />
      {replay && <SpeedControls replay={replay} />}
      {flatReason && <div className="chip chip--info flat-note" title={flatReason}>Flat map: 3D is unavailable here</div>}
      {onShowVictory && (
        <button className="btn btn--small final-btn" onClick={onShowVictory}>
          Final standings
        </button>
      )}
    </div>
  );
}

function useVictory(finished: boolean): { show: boolean; close: () => void; reopen: (() => void) | null } {
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!finished) return;
    const t = window.setTimeout(() => setReady(true), 1800);
    return () => window.clearTimeout(t);
  }, [finished]);
  return {
    show: finished && ready && !closed,
    close: () => setClosed(true),
    reopen: finished && closed ? () => setClosed(false) : null,
  };
}

function EmptyState({ feed }: { feed: WorldFeed }) {
  if (feed.notFound) {
    return (
      <div className="watch watch--empty">
        <div className="loading-card loading-card--missing">
          <div className="loading-card__title">{NOT_FOUND_TEXT.title}</div>
          <p>{NOT_FOUND_TEXT.body}</p>
          <div className="loading-card__actions">
            <a className="btn" href="/">Back to Oathlands</a>
            <a className="btn btn--ghost" href={randomLocalPath()}>Watch a local replay</a>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="watch watch--empty">
      <div className="loading-card">
        <div className="loading-card__title">Oathlands</div>
        <p>{feed.error ?? (feed.source === "local" ? "Waking the rules engine…" : "Finding the match…")}</p>
        {feed.error && (
          <div className="loading-card__actions">
            <a className="btn" href="/">Back to Oathlands</a>
            <a className="btn btn--ghost" href={randomLocalPath()}>Watch a local replay</a>
          </div>
        )}
      </div>
    </div>
  );
}

export function WatchPage({ matchId, search }: Props) {
  const asCallsign = (search.get("as") ?? "").trim().toLowerCase();
  const reducedMotion = useReducedMotion();
  const compact = useMediaQuery("(max-width: 1279px), (max-height: 719px)");
  const spec = useMemo(() => sourceFor(matchId, search), [matchId, search]);
  const worldFeed = useWorld(spec);
  const { world, reconnecting, source, receivedAt, intervalMs, replay } = worldFeed;
  const feed = useFeed(world, reducedMotion, intervalMs);
  const highlight = useMemo(
    () => (world && asCallsign ? world.realms.find((r) => r.callsign.toLowerCase() === asCallsign)?.seat ?? null : null),
    [world, asCallsign],
  );
  const winner = world ? winnerSeat(world) : null;
  const finished = world?.phase === "finished" && winner !== null;
  const victory = useVictory(finished);

  if (!world) return <EmptyState feed={worldFeed} />;
  const waiting = world.phase === "lobby" || world.phase === "generating";
  return (
    <div className={compact ? "watch is-compact" : "watch"}>
      <Header world={world} receivedAt={receivedAt} reconnecting={reconnecting} source={source} />
      {waiting ? (
        <main className="watch__main watch__main--waiting">
          <WaitingScreen world={world} />
        </main>
      ) : (
        <main className="watch__main">
          <MapArea world={world} feed={feed} highlight={highlight} forceFlat={search.get("flat") === "1"}
            reducedMotion={reducedMotion} replay={replay} onShowVictory={victory.reopen} />
          <Rail world={world} feed={feed} highlight={highlight} winner={winner} compact={compact} />
        </main>
      )}
      {victory.show && winner !== null && <VictoryCard world={world} winner={winner} onClose={victory.close} />}
    </div>
  );
}
