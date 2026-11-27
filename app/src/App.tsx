import { LandingPage } from "./landing/LandingPage";
import { useLocation } from "./router";
import { useInkFrames } from "./ui/hooks";
import { ReplayPage, WatchPage } from "./watch/WatchPage";

export function App() {
  const { route, search } = useLocation();
  useInkFrames();
  if (route.name === "home") return <LandingPage />;
  if (route.name === "watch") return <WatchPage key={route.matchId} matchId={route.matchId} search={search} />;
  if (route.name === "replay") return <ReplayPage key={route.matchId} matchId={route.matchId} search={search} />;
  return (
    <div className="watch watch--empty">
      <div className="loading-card">
        <div className="loading-card__title">Lost in the fog</div>
        <p>There is nothing at this address.</p>
        <a className="btn" href="/">Back to Oathlands</a>
      </div>
    </div>
  );
}
