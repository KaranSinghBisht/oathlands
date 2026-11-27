import { useCallback, useEffect, useMemo, useState } from "react";
import { winnerSeat } from "../data/normalize";
import type { WorldView } from "../data/types";
import { useWorld } from "../data/useWorld";
import { AnnouncementBanner } from "../effects/AnnouncementBanner";
import { useFeed, type Feed } from "../effects/useFeed";
import { Map3D } from "../map3d/Map3D";
import { FlatMap } from "../mapflat/FlatMap";
import { Rail } from "../panels/Rail";
import { useMediaQuery, useReducedMotion } from "../ui/hooks";
import { Header } from "./Header";
import { VictoryCard } from "./VictoryCard";
import { ViewToggle } from "./ViewToggle";

interface Props {
  matchId: string;
  search: URLSearchParams;
}

function PhaseNote({ phase }: { phase: string }) {
  if (phase === "lobby") return <div className="phase-note">The realms are gathering. The match starts when every seat is taken.</div>;
  if (phase === "generating") return <div className="phase-note">The world is being drawn, one transaction at a time…</div>;
  return null;
}

interface MapAreaProps {
  world: WorldView;
  feed: Feed;
  highlight: number | null;
  forceFlat: boolean;
  reducedMotion: boolean;
  onShowVictory: (() => void) | null;
}

function MapArea({ world, feed, highlight, forceFlat, reducedMotion, onShowVictory }: MapAreaProps) {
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
        <Map3D world={world} view={view} cues={feed.cues} bubbles={feed.bubbles} reducedMotion={reducedMotion} onFail={onFail} />
      )}
      <ViewToggle realms={world.realms} seat={viewSeat} onChange={setViewSeat} />
      <AnnouncementBanner items={feed.announcements} world={world} />
      <PhaseNote phase={world.phase} />
      {!flat && (
        <div className="minimap" aria-hidden>
          <FlatMap world={world} seat={viewSeat} highlight={highlight} mini />
        </div>
      )}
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

function EmptyState({ error }: { error: string | null }) {
  return (
    <div className="watch watch--empty">
      <div className="loading-card">
        <div className="loading-card__title">Oathlands</div>
        <p>{error ?? "Finding the match…"}</p>
        {error && <a className="btn" href="/watch/demo-6">Watch a demo replay instead</a>}
      </div>
    </div>
  );
}

export function WatchPage({ matchId, search }: Props) {
  const fixture = search.get("fixture") === "1";
  const startTick = Math.max(0, Math.min(60, Number(search.get("t")) || 0));
  const asCallsign = (search.get("as") ?? "").trim().toLowerCase();
  const reducedMotion = useReducedMotion();
  const compact = useMediaQuery("(max-width: 1279px), (max-height: 719px)");
  const { world, error, reconnecting, mock, receivedAt } = useWorld(matchId, { fixture, startTick });
  const feed = useFeed(world, reducedMotion);
  const highlight = useMemo(
    () => (world && asCallsign ? world.realms.find((r) => r.callsign.toLowerCase() === asCallsign)?.seat ?? null : null),
    [world, asCallsign],
  );
  const winner = world ? winnerSeat(world) : null;
  const finished = world?.phase === "finished" && winner !== null;
  const victory = useVictory(finished);

  if (!world) return <EmptyState error={error} />;
  return (
    <div className={compact ? "watch is-compact" : "watch"}>
      <Header world={world} receivedAt={receivedAt} reconnecting={reconnecting} mock={mock} />
      <main className="watch__main">
        <MapArea world={world} feed={feed} highlight={highlight} forceFlat={search.get("flat") === "1"}
          reducedMotion={reducedMotion} onShowVictory={victory.reopen} />
        <Rail world={world} feed={feed} highlight={highlight} winner={winner} compact={compact} />
      </main>
      {victory.show && winner !== null && <VictoryCard world={world} winner={winner} onClose={victory.close} />}
    </div>
  );
}
