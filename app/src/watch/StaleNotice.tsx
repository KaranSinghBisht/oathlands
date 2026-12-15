import { useEffect, useState } from "react";
import { LIVE_TEXT } from "../strings";

/** Shown while the board is not live: how long ago it was confirmed from the chain, so it never looks live. */
export function StaleNotice({ since, className }: { since: number; className: string }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const seconds = Math.max(0, Math.round((now - since) / 1000));
  return (
    <span className={className} role="status">
      {LIVE_TEXT.stale(seconds)}
    </span>
  );
}
