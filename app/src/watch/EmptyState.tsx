// What the page shows before it has a world view: waiting for a new match to appear, a match that is not there, or a
// replay that cannot be rebuilt. In stream layout the card sits in Byte's safe area.

import type { WorldFeed } from "../data/useWorld";
import { randomLocalPath } from "../replay/config";
import { LIVE_TEXT, NOT_FOUND_TEXT, REPLAY_EMPTY_TEXT } from "../strings";
import { SafeMask } from "./StreamHud";

interface CardProps {
  title: string;
  body: string;
  actions: boolean;
  note?: string;
}

function EmptyCard({ title, body, actions, note }: CardProps) {
  return (
    <div className={actions ? "loading-card loading-card--missing" : "loading-card"}>
      <div className="loading-card__title">{title}</div>
      <p>{body}</p>
      {note && <p className="loading-card__note">{note}</p>}
      {actions && (
        <div className="loading-card__actions">
          <a className="btn" href="/">
            Back to Oathlands
          </a>
          <a className="btn btn--ghost" href={randomLocalPath()}>
            Watch a local replay
          </a>
        </div>
      )}
    </div>
  );
}

function cardFor(feed: WorldFeed): CardProps {
  const empty = feed.chain?.empty;
  if (empty) return { ...REPLAY_EMPTY_TEXT[empty], actions: true };
  // A relay page keeps polling after a miss, so it says so: the match may still appear.
  const note = feed.source === "relay" ? LIVE_TEXT.stillChecking : undefined;
  if (feed.notFound) return { ...NOT_FOUND_TEXT, actions: true, note };
  if (feed.error) return { title: "Oathlands", body: feed.error, actions: true, note };
  const waiting =
    feed.source === "local"
      ? "Waking the rules engine…"
      : feed.source === "chain"
        ? "Reading the match from Solana devnet…"
        : feed.source === "relay"
          ? LIVE_TEXT.appearing
          : "Finding the match…";
  return { title: "Oathlands", body: waiting, actions: false };
}

export function EmptyState({ feed, stream, debugSafe }: { feed: WorldFeed; stream: boolean; debugSafe: boolean }) {
  return (
    <div className={stream ? "watch watch--empty is-stream" : "watch watch--empty"}>
      <EmptyCard {...cardFor(feed)} />
      {debugSafe && <SafeMask />}
    </div>
  );
}
