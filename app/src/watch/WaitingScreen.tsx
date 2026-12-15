// Shown instead of the map while a match is in its lobby or its map is being generated. The world view lists only
// the seats taken so far (it carries no seat total), each with its picked realm or none yet.

import type { Realm, WorldView } from "../data/types";
import { Emblem } from "../emblems/Emblem";
import { KIND_LABEL, LIVE_TEXT, LOBBY_TEXT, MAP_SIZE_LABEL, MODES } from "../strings";
import { teamColor } from "./teams";

function Seat({ r }: { r: Realm }) {
  const cls = ["seat", r.picked && "is-picked", r.team !== null && "has-team"].filter(Boolean).join(" ");
  return (
    <li className={cls} style={{ ["--realm" as string]: r.color, ["--team" as string]: teamColor(r.team) ?? "transparent" }}>
      <Emblem kind={r.emblem} color={r.color} size={34} dim={!r.picked} />
      <span className="seat__who">
        <span className="seat__callsign">
          {r.callsign}
          <span className={`tag tag--${r.kind}`}>{KIND_LABEL[r.kind]}</span>
          {r.team !== null && <span className="tag seat__team">{LIVE_TEXT.team(r.team)}</span>}
        </span>
        <span className="seat__realm">{r.picked ? `${r.realm} · ${r.epithet}` : r.realm}</span>
      </span>
    </li>
  );
}

export function WaitingScreen({ world }: { world: WorldView }) {
  const generating = world.phase === "generating";
  const seats = world.realms.slice().sort((a, b) => a.seat - b.seat);
  const picked = seats.filter((r) => r.picked).length;
  return (
    <div className={generating ? "waiting is-generating" : "waiting"}>
      <div className="waiting__card">
        <div className="waiting__kicker">
          {MODES[world.mode] ?? world.mode} · {MAP_SIZE_LABEL(world.map.cols)} · {world.roundsTotal} rounds
        </div>
        <h1 className="waiting__title">{generating ? LOBBY_TEXT.generatingTitle : LOBBY_TEXT.lobbyTitle}</h1>
        <p className="waiting__body">{generating ? LOBBY_TEXT.generatingBody : LOBBY_TEXT.lobbyBody}</p>
        <div className="waiting__count">
          <strong>{seats.length}</strong> {seats.length === 1 ? "seat taken" : "seats taken"}
          {seats.length > 0 && (
            <>
              {" · "}
              <strong>{picked}</strong> {picked === 1 ? "realm picked" : "realms picked"}
            </>
          )}
        </div>
        {seats.length === 0 ? (
          <p className="waiting__empty">{LOBBY_TEXT.noSeats}</p>
        ) : (
          <ul className="waiting__seats">
            {seats.map((r) => (
              <Seat key={r.seat} r={r} />
            ))}
          </ul>
        )}
        <div className="waiting__quill" aria-hidden />
      </div>
    </div>
  );
}
