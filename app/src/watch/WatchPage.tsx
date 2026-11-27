import { useCallback, useEffect, useMemo, useState } from "react";
import { winnerSeat } from "../data/normalize";
import type { WorldView } from "../data/types";
import { sourceFor, useWorld, type ChainReplay, type ReplayControls, type WorldFeed } from "../data/useWorld";
import { AnnouncementBanner } from "../effects/AnnouncementBanner";
import { useFeed, type Feed } from "../effects/useFeed";
import { LazyMap3D } from "../map3d/LazyMap3D";
import { FlatMap } from "../mapflat/FlatMap";
import { MapLegend } from "../mapflat/MapLegend";
import { Rail } from "../panels/Rail";
import { randomLocalPath } from "../replay/config";
import { chainSpeed, useChainReplay } from "../replay/useChainReplay";
import { NOT_FOUND_TEXT, REPLAY_EMPTY_TEXT } from "../strings";
import { useMediaQuery, useReducedMotion } from "../ui/hooks";
import { ChainControls } from "./ChainControls";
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
  chain: ChainReplay | undefined;
  onShowVictory: (() => void) | null;
}

function MapArea({ world, feed, highlight, forceFlat, reducedMotion, replay, chain, onShowVictory }: MapAreaProps) {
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
      {replay && chain && <ChainControls replay={replay} chain={chain} world={world} />}
      {replay && !chain && <SpeedControls replay={replay} />}
      {flatReason && <div className="chip chip--info flat-note" title={flatReason}>Flat map: 3D is unavailable here</div>}
      {onShowVictory && (
        <button className="btn btn--small final-btn" onClick={onShowVictory}>
          Final standings
        </button>
      )}
    </div>
  );
}

const VICTORY_CARD_MS = 12_000;

function useVictory(finished: boolean): { show: boolean; close: () => void; reopen: (() => void) | null } {
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!finished) {
      // A replay can jump back from the end; the card shows again when the match ends again.
      setReady(false);
      setClosed(false);
      return;
    }
    const t = window.setTimeout(() => setReady(true), 1800);
    return () => window.clearTimeout(t);
  }, [finished]);
  useEffect(() => {
    if (!finished || !ready || closed) return;
    // An unattended broadcast frame should end on the final map and standings, not on the card.
    const t = window.setTimeout(() => setClosed(true), VICTORY_CARD_MS);
    return () => window.clearTimeout(t);
  }, [finished, ready, closed]);
  return {
    show: finished && ready && !closed,
    close: () => setClosed(true),
    reopen: finished && closed ? () => setClosed(false) : null,
  };
}

function EmptyCard({ title, body, actions }: { title: string; body: string; actions: boolean }) {
  return (
    <div className="watch watch--empty">
      <div className={actions ? "loading-card loading-card--missing" : "loading-card"}>
        <div className="loading-card__title">{title}</div>
        <p>{body}</p>
        {actions && (
          <div className="loading-card__actions">
            <a className="btn" href="/">Back to Oathlands</a>
            <a className="btn btn--ghost" href={randomLocalPath()}>Watch a local replay</a>
          </div>
        )}
      </div>
    </div>
  );
}

function EmptyState({ feed }: { feed: WorldFeed }) {
  const empty = feed.chain?.empty;
  if (empty) return <EmptyCard {...REPLAY_EMPTY_TEXT[empty]} actions />;
  if (feed.notFound) return <EmptyCard {...NOT_FOUND_TEXT} actions />;
  const waiting = feed.source === "local" ? "Waking the rules engine…" : feed.source === "chain" ? "Reading the match from Solana devnet…" : "Finding the match…";
  return <EmptyCard title="Oathlands" body={feed.error ?? waiting} actions={feed.error !== null} />;
}

function VictoryActions({ feed, matchId, onClose }: { feed: WorldFeed; matchId: string; onClose: () => void }) {
  if (feed.chain) {
    const chain = feed.chain;
    return (
      <button className="btn" onClick={() => { chain.seek(0); onClose(); }}>
        Watch again
      </button>
    );
  }
  if (feed.source !== "relay") return null;
  return (
    <a className="btn" href={`/replay/${encodeURIComponent(matchId)}`}>
      Replay
    </a>
  );
}

function WatchScreen({ matchId, search, feed: worldFeed }: Props & { feed: WorldFeed }) {
  const asCallsign = (search.get("as") ?? "").trim().toLowerCase();
  const reducedMotion = useReducedMotion();
  const compact = useMediaQuery("(max-width: 1279px), (max-height: 719px)");
  const { world, reconnecting, source, receivedAt, intervalMs, replay, chain } = worldFeed;
  const feed = useFeed(world, reducedMotion, intervalMs, chain?.epoch ?? 0);
  const highlight = useMemo(
    () => (world && asCallsign ? world.realms.find((r) => r.callsign.toLowerCase() === asCallsign)?.seat ?? null : null),
    [world, asCallsign],
  );
  const winner = world ? winnerSeat(world) : null;
  const finished = world?.phase === "finished" && winner !== null;
  const victory = useVictory(finished);

  if (!world || chain?.empty) return <EmptyState feed={worldFeed} />;
  const waiting = world.phase === "lobby" || world.phase === "generating";
  return (
    <div className={compact ? "watch is-compact" : "watch"}>
      <Header world={world} receivedAt={receivedAt} reconnecting={reconnecting} source={source} />
      {waiting ? (
        <main className="watch__main watch__main--waiting">
          <WaitingScreen world={world} />
          {replay && chain && <ChainControls replay={replay} chain={chain} world={world} />}
        </main>
      ) : (
        <main className="watch__main">
          <MapArea world={world} feed={feed} highlight={highlight} forceFlat={search.get("flat") === "1"}
            reducedMotion={reducedMotion} replay={replay} chain={chain} onShowVictory={victory.reopen} />
          <Rail world={world} feed={feed} highlight={highlight} winner={winner} compact={compact} />
        </main>
      )}
      {victory.show && winner !== null && (
        <VictoryCard world={world} winner={winner} onClose={victory.close}>
          <VictoryActions feed={worldFeed} matchId={matchId} onClose={victory.close} />
        </VictoryCard>
      )}
    </div>
  );
}

export function WatchPage({ matchId, search }: Props) {
  const spec = useMemo(() => sourceFor(matchId, search), [matchId, search]);
  return <WatchScreen matchId={matchId} search={search} feed={useWorld(spec)} />;
}

/** `/replay/:matchId`: a finished on-chain match rebuilt from its transactions. */
export function ReplayPage({ matchId, search }: Props) {
  const [speed] = useState(() => chainSpeed(search));
  return <WatchScreen matchId={matchId} search={search} feed={useChainReplay(matchId, speed)} />;
}
