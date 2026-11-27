import type { ReactNode } from "react";
import type { WorldView } from "../data/types";
import { Emblem } from "../emblems/Emblem";
import { KIND_LABEL, VICTORY } from "../strings";

interface Props {
  world: WorldView;
  winner: number;
  onClose: () => void;
  /** Extra buttons beside "See the final map", such as Replay. */
  children?: ReactNode;
}

export function VictoryCard({ world, winner, onClose, children }: Props) {
  const realm = world.realms.find((r) => r.seat === winner);
  if (!realm) return null;
  const podium = world.realms.slice().sort((a, b) => a.rank - b.rank).slice(0, 4);
  return (
    <div className="victory" role="dialog" aria-modal="true" aria-label={`${realm.realm} wins`} style={{ ["--realm" as string]: realm.color }}>
      <div className="victory__rays" aria-hidden />
      <div className="victory__card">
        <div className="victory__kicker">The High Throne is claimed</div>
        <div className="victory__emblem">
          <Emblem kind={realm.emblem} color={realm.color} size={132} />
        </div>
        <h1 className="victory__realm">{realm.realm}</h1>
        <div className="victory__epithet">{realm.epithet}</div>
        <div className="victory__who">
          <span className="victory__callsign">{realm.callsign}</span>
          <span className={`tag tag--${realm.kind}`}>{KIND_LABEL[realm.kind]}</span>
        </div>
        <div className="victory__kind">{VICTORY[world.victory ?? ""] ?? "Victory"}</div>
        <ol className="victory__podium">
          {podium.map((r) => (
            <li key={r.seat} className={r.seat === winner ? "is-winner" : ""}>
              <span className="victory__pos">{r.rank}</span>
              <Emblem kind={r.emblem} color={r.color} size={22} dim={r.status === "eliminated"} />
              <span className="victory__pname">{r.realm}</span>
              <span className="victory__prenown">{r.renown}</span>
            </li>
          ))}
        </ol>
        <div className="victory__actions">
          {children}
          <button className="btn btn--ghost" onClick={onClose}>
            See the final map
          </button>
        </div>
      </div>
    </div>
  );
}
