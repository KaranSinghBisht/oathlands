import { useEffect, useMemo, useState } from "react";
import { winnerSeat } from "../data/normalize";
import type { WorldView } from "../data/types";
import { sourceFor, useWorld, type WorldFeed } from "../data/useWorld";
import { useFeed, type Feed } from "../effects/useFeed";
import { Rail } from "../panels/Rail";
import { chainSpeed, useChainReplay } from "../replay/useChainReplay";
import { useMediaQuery, useReducedMotion } from "../ui/hooks";
import { resolveAs, type AsTarget } from "./callsign";
import { ChainControls } from "./ChainControls";
import { EmptyState } from "./EmptyState";
import { Header } from "./Header";
import { MapArea } from "./MapArea";
import { SafeMask } from "./StreamHud";
import { useVictory } from "./useVictory";
import { VictoryCard } from "./VictoryCard";
import { WaitingScreen } from "./WaitingScreen";

interface Props {
  matchId: string;
  search: URLSearchParams;
}

function VictoryActions({
  feed,
  matchId,
  onClose,
}: {
  feed: WorldFeed;
  matchId: string;
  onClose: () => void;
}) {
  if (feed.chain) {
    const chain = feed.chain;
    return (
      <button
        className="btn"
        onClick={() => {
          chain.seek(0);
          onClose();
        }}
      >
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

/** Whether the page has seen this match before its map existed: then the first map view is news, not history. */
function useSawLobby(world: WorldView | null): boolean {
  const [saw, setSaw] = useState<string | null>(null);
  const waiting = world?.phase === "lobby" || world?.phase === "generating";
  const matchId = world?.matchId ?? null;
  useEffect(() => {
    if (waiting && matchId !== null) setSaw(matchId);
  }, [waiting, matchId]);
  return saw !== null && saw === matchId;
}

interface BodyProps {
  world: WorldView;
  worldFeed: WorldFeed;
  feed: Feed;
  search: URLSearchParams;
  as: AsTarget;
  stream: boolean;
  compact: boolean;
  reducedMotion: boolean;
  fromLobby: boolean;
  onShowVictory: (() => void) | null;
}

function WatchBody({ world, worldFeed, feed, search, as, stream, compact, reducedMotion, fromLobby, onShowVictory }: BodyProps) {
  const { replay, chain } = worldFeed;
  if (world.phase === "lobby" || world.phase === "generating") {
    return (
      <main className="watch__main watch__main--waiting">
        <WaitingScreen world={world} />
        {replay && chain && <ChainControls replay={replay} chain={chain} world={world} />}
      </main>
    );
  }
  return (
    <main className="watch__main">
      <MapArea
        key={world.matchId}
        world={world}
        feed={feed}
        highlight={as.seat}
        forceFlat={search.get("flat") === "1"}
        reducedMotion={reducedMotion}
        replay={replay}
        chain={chain}
        onShowVictory={onShowVictory}
        stream={stream}
        as={as}
        fromLobby={fromLobby}
        stale={worldFeed.stale}
        receivedAt={worldFeed.receivedAt}
      />
      {!stream && <Rail world={world} feed={feed} highlight={as.seat} winner={winnerSeat(world)} compact={compact} />}
    </main>
  );
}

function WatchScreen({ matchId, search, feed: worldFeed }: Props & { feed: WorldFeed }) {
  const asParam = search.get("as");
  const stream = (asParam ?? "").trim() !== "" || search.get("layout") === "stream";
  const debugSafe = search.get("debugSafeArea") === "1";
  const reducedMotion = useReducedMotion();
  const compact = useMediaQuery("(max-width: 1279px), (max-height: 719px)");
  // Byte's player can be small; below this the stream overlays switch to their compact sizes.
  const small = useMediaQuery("(max-width: 899px), (max-height: 539px)");
  const { world, stale, freshAt, source, receivedAt, intervalMs, chain } = worldFeed;
  const feed = useFeed(world, reducedMotion, intervalMs, chain?.epoch ?? 0);
  const fromLobby = useSawLobby(world);
  const realms = world?.realms;
  const as = useMemo(() => resolveAs(realms ?? [], asParam), [realms, asParam]);
  const winner = world ? winnerSeat(world) : null;
  const team = world?.winnerTeam ?? null;
  const victory = useVictory(world?.phase === "finished" && (winner !== null || team !== null));

  if (!world || chain?.empty) return <EmptyState feed={worldFeed} stream={stream} debugSafe={debugSafe} />;
  const classes = ["watch", compact && "is-compact", stream && "is-stream", stream && small && "is-small"];
  return (
    <div className={classes.filter(Boolean).join(" ")}>
      <Header world={world} receivedAt={receivedAt} stale={stale} freshAt={freshAt} source={source} stream={stream} />
      <WatchBody
        world={world}
        worldFeed={worldFeed}
        feed={feed}
        search={search}
        as={as}
        stream={stream}
        compact={compact}
        reducedMotion={reducedMotion}
        fromLobby={fromLobby}
        onShowVictory={victory.reopen}
      />
      {victory.show && (
        <VictoryCard world={world} winner={winner} team={team} onClose={victory.close}>
          <VictoryActions feed={worldFeed} matchId={matchId} onClose={victory.close} />
        </VictoryCard>
      )}
      {debugSafe && <SafeMask />}
    </div>
  );
}

export function WatchPage({ matchId, search }: Props) {
  const spec = useMemo(() => sourceFor(matchId, search), [matchId, search]);
  return (
    <WatchScreen matchId={matchId} search={search} feed={useWorld(spec)} />
  );
}

/** `/replay/:matchId`: a finished on-chain match rebuilt from its transactions. */
export function ReplayPage({ matchId, search }: Props) {
  const [speed] = useState(() => chainSpeed(search));
  return (
    <WatchScreen
      matchId={matchId}
      search={search}
      feed={useChainReplay(matchId, speed)}
    />
  );
}
