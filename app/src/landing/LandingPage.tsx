import { useEffect, useState } from "react";
import { cleanText } from "../data/sanitize";
import { useWorld } from "../data/useWorld";
import { Emblem } from "../emblems/Emblem";
import { Map3D } from "../map3d/Map3D";
import { navigate } from "../router";
import { EXPLORER_ADDRESS, FEATURES, GAME_TITLE, PITCH, REALMS } from "../strings";
import { useReducedMotion } from "../ui/hooks";
import { listMatches, startDemo, type LiveMatch } from "./api";

const NO_CUES: never[] = [];
const HERO_VIEW = { seat: null, highlight: null };

function HeroMap() {
  const reducedMotion = useReducedMotion();
  const { world } = useWorld("demo-hero", { fixture: true, startTick: 24 });
  const [failed, setFailed] = useState(false);
  if (!world || failed) return <div className="hero__fallback" />;
  return <Map3D world={world} view={HERO_VIEW} cues={NO_CUES} bubbles={NO_CUES} reducedMotion={reducedMotion} onFail={() => setFailed(true)} />;
}

function WatchButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const id = await startDemo();
      navigate(`/watch/${encodeURIComponent(id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start a match.");
      setBusy(false);
    }
  };
  return (
    <div className="cta">
      <div className="cta__row">
        <button className="btn btn--primary" onClick={() => void go()} disabled={busy}>
          {busy ? "Summoning the realms…" : "Watch a match"}
        </button>
        <a className="btn btn--ghost" href="/watch/demo-6">
          Demo replay
        </a>
      </div>
      {error && (
        <p className="cta__error" role="alert">
          {error} The demo replay runs entirely in your browser.
        </p>
      )}
    </div>
  );
}

function LiveMatches() {
  const [matches, setMatches] = useState<LiveMatch[] | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    void listMatches(ctrl.signal).then(setMatches);
    return () => ctrl.abort();
  }, []);
  if (!matches) return null;
  return (
    <section className="live">
      <h2 className="live__title">Live matches</h2>
      {matches.length === 0 ? (
        <p className="live__empty">No match is being played right now.</p>
      ) : (
        <ul className="live__list">
          {matches.map((m) => (
            <li key={m.matchId}>
              <a href={`/watch/${encodeURIComponent(m.matchId)}`} className="live__item">
                <span className="live__id">{cleanText(m.matchId, 14)}</span>
                <span className="live__meta">
                  {m.phase === "playing" ? `Round ${m.round} of ${m.roundsTotal}` : m.phase}
                  {m.seats > 0 ? ` · ${m.seats} realms` : ""}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Footer() {
  const programId = cleanText(import.meta.env.VITE_PROGRAM_ID, 64);
  const repo = cleanText(import.meta.env.VITE_REPO_URL, 200);
  const repoOk = /^https:\/\//.test(repo);
  return (
    <footer className="foot">
      {programId ? (
        <a href={EXPLORER_ADDRESS(programId)} target="_blank" rel="noreferrer noopener" className="foot__program">
          <span>Program on Solana devnet</span>
          <code>{programId}</code>
        </a>
      ) : (
        <span className="foot__program is-empty">Program address not configured</span>
      )}
      {repoOk && (
        <a href={repo} target="_blank" rel="noreferrer noopener" className="foot__link">
          Source on GitHub
        </a>
      )}
      <span className="foot__credits">Art by Kenney (CC0) · Cinzel and Alegreya Sans (OFL)</span>
    </footer>
  );
}

export function LandingPage() {
  return (
    <div className="landing">
      <div className="hero">
        <div className="hero__map" aria-hidden>
          <HeroMap />
        </div>
        <div className="hero__shade" aria-hidden />
        <div className="hero__content">
          <div className="hero__emblems" aria-hidden>
            {REALMS.map((r) => (
              <Emblem key={r.id} kind={r.emblem} color={r.color} size={30} />
            ))}
          </div>
          <h1 className="hero__title">{GAME_TITLE}</h1>
          <p className="hero__pitch">{PITCH}</p>
          <WatchButton />
          <ul className="features">
            {FEATURES.map((f) => (
              <li key={f.title} className="feature">
                <h3>{f.title}</h3>
                <p>{f.body}</p>
              </li>
            ))}
          </ul>
          <LiveMatches />
        </div>
      </div>
      <Footer />
    </div>
  );
}
