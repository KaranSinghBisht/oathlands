// The right rail. Wide screens stack all three panels; small screens (the 960 x 540 iframe) show one at a time.

import { useState } from "react";
import type { WorldView } from "../data/types";
import type { Feed } from "../effects/useFeed";
import { Chronicle, ChronicleSwitch, type ChronicleFilter } from "./Chronicle";
import { Panel } from "./Panel";
import { Standings } from "./Standings";
import { TreatyWeb } from "./TreatyWeb";

type Tab = "standings" | "treaties" | "chronicle";
const TABS: { id: Tab; label: string }[] = [
  { id: "standings", label: "Standings" },
  { id: "treaties", label: "Treaties" },
  { id: "chronicle", label: "Chronicle" },
];

interface Props {
  world: WorldView;
  feed: Feed;
  highlight: number | null;
  winner: number | null;
  compact: boolean;
}

export function Rail({ world, feed, highlight, winner, compact }: Props) {
  const [tab, setTab] = useState<Tab>("standings");
  const [filter, setFilter] = useState<ChronicleFilter>("key");
  const standings = <Standings realms={world.realms} highlight={highlight} winner={winner} />;
  const treaties = <TreatyWeb realms={world.realms} stances={world.stances} offers={world.offers} cracks={feed.cracks} />;
  const chronicle = <Chronicle events={feed.chronicle} realms={world.realms} filter={filter} />;
  const chronicleSwitch = <ChronicleSwitch value={filter} onChange={setFilter} />;

  if (!compact) {
    return (
      <aside className="rail">
        <Panel title="Standings" className="panel--standings">{standings}</Panel>
        <Panel title="Treaty web" className="panel--treaties">{treaties}</Panel>
        <Panel title="Chronicle" className="panel--chronicle" aside={chronicleSwitch}>{chronicle}</Panel>
      </aside>
    );
  }
  return (
    <aside className="rail rail--compact">
      <div className="rail__tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "rail__tab is-on" : "rail__tab"} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className={`panel panel--tabbed panel--${tab}`} role="tabpanel">
        {tab === "chronicle" && <div className="panel__tabbar">{chronicleSwitch}</div>}
        <div className="panel__body">{tab === "standings" ? standings : tab === "treaties" ? treaties : chronicle}</div>
      </div>
    </aside>
  );
}
