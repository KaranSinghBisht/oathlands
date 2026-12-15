import { useEffect, useState } from "react";

const VICTORY_CARD_MS = 12_000;

/** The victory card opens shortly after the match ends, closes on its own, and can be reopened. */
export function useVictory(finished: boolean): {
  show: boolean;
  close: () => void;
  reopen: (() => void) | null;
} {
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
