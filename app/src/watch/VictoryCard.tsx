import type { ReactNode } from "react";
import type { Realm, WorldView } from "../data/types";
import { Emblem } from "../emblems/Emblem";
import { KIND_LABEL, LIVE_TEXT, VICTORY } from "../strings";
import { teamColor, teamStandings } from "./teams";

interface Props {
  world: WorldView;
  winner: number | null;
  /** Set when a team won (Banners mode); team 0 is a real team. */
  team: number | null;
  onClose: () => void;
  /** Extra buttons beside "See the final map", such as Replay. */
  children?: ReactNode;
}

/** A team win lists teams together, the winners first, each row with its team's place and colour. */
function podiumRows(world: WorldView, winners: Set<number>, team: number | null): { realm: Realm; place: number }[] {
  const rows =
    team !== null
      ? teamStandings(world, team)
      : world.realms
          .slice()
          .sort((a, b) => a.rank - b.rank || a.seat - b.seat)
          .map((realm) => ({ realm, place: realm.rank }));
  return rows.slice(0, Math.max(4, winners.size));
}

function Podium({ world, winners, team }: { world: WorldView; winners: Set<number>; team: number | null }) {
  return (
    <ol className="victory__podium">
      {podiumRows(world, winners, team).map(({ realm: r, place }) => (
        <li
          key={r.seat}
          className={[winners.has(r.seat) && "is-winner", r.team !== null && "has-team"].filter(Boolean).join(" ")}
          style={{ ["--team" as string]: teamColor(r.team) ?? "transparent" }}
        >
          <span className="victory__pos">{place}</span>
          <Emblem kind={r.emblem} color={r.color} size={22} dim={r.status === "eliminated"} />
          <span className="victory__pname">{r.realm}</span>
          <span className="victory__prenown">{r.renown}</span>
        </li>
      ))}
    </ol>
  );
}

/** Who played the realm. A seat a steward took over keeps the agent's callsign, but the win is not the agent's alone. */
function Who({ r }: { r: Realm }) {
  return (
    <>
      <span className="victory__callsign">{r.steward ? LIVE_TEXT.stewardOf(r.callsign) : r.callsign}</span>
      <span className={`tag tag--${r.kind}`}>{KIND_LABEL[r.kind]}</span>
    </>
  );
}

function Heading({ members, team }: { members: Realm[]; team: number | null }) {
  const lead = members[0];
  if (team === null || members.length === 1) {
    return (
      <>
        <div className="victory__emblem">
          <Emblem kind={lead.emblem} color={lead.color} size={132} />
        </div>
        <h1 className="victory__realm">{lead.realm}</h1>
        <div className="victory__epithet">{lead.epithet}</div>
        <div className="victory__who">
          <Who r={lead} />
        </div>
      </>
    );
  }
  return (
    <>
      <div className="victory__emblem victory__emblem--team">
        {members.map((r) => (
          <Emblem key={r.seat} kind={r.emblem} color={r.color} size={members.length > 2 ? 72 : 96} />
        ))}
      </div>
      <h1 className="victory__realm victory__realm--team">{LIVE_TEXT.team(team)}</h1>
      <ul className="victory__team">
        {members.map((r) => (
          <li key={r.seat}>
            <span className="victory__pname">{r.realm}</span>
            <Who r={r} />
          </li>
        ))}
      </ul>
    </>
  );
}

export function VictoryCard({ world, winner, team, onClose, children }: Props) {
  const members =
    team !== null
      ? world.realms.filter((r) => r.team === team).sort((a, b) => b.renown - a.renown || a.seat - b.seat)
      : world.realms.filter((r) => r.seat === winner);
  const lead = members[0];
  if (!lead) return null;
  const label = team !== null && members.length > 1 ? LIVE_TEXT.team(team) : lead.realm;
  return (
    <div className="victory" role="dialog" aria-modal="true" aria-label={`${label} wins`} style={{ ["--realm" as string]: lead.color }}>
      <div className="victory__rays" aria-hidden />
      <div className="victory__card">
        <div className="victory__kicker">{team !== null && members.length > 1 ? LIVE_TEXT.teamKicker : "The High Throne is claimed"}</div>
        <Heading members={members} team={team} />
        <div className="victory__kind">{VICTORY[world.victory ?? ""] ?? "Victory"}</div>
        <Podium world={world} winners={new Set(members.map((r) => r.seat))} team={team} />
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
