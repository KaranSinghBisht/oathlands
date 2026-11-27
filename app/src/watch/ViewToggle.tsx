import type { Realm } from "../data/types";
import { Emblem, emblemFor } from "../emblems/Emblem";

interface Props {
  realms: Realm[];
  seat: number | null;
  onChange: (seat: number | null) => void;
}

/** See the map as the world (every explored tile) or as one realm (its explored tiles only). */
export function ViewToggle({ realms, seat, onChange }: Props) {
  return (
    <div className="viewtoggle" role="group" aria-label="View the map as">
      <span className="viewtoggle__label">View</span>
      <button className={seat === null ? "viewtoggle__btn is-on" : "viewtoggle__btn"} aria-pressed={seat === null} onClick={() => onChange(null)}>
        World
      </button>
      {realms
        .slice()
        .sort((a, b) => a.seat - b.seat)
        .map((r) => (
          <button
            key={r.seat}
            className={seat === r.seat ? "viewtoggle__realm is-on" : "viewtoggle__realm"}
            aria-pressed={seat === r.seat}
            title={`See as ${r.realm}`}
            onClick={() => onChange(seat === r.seat ? null : r.seat)}
          >
            <Emblem kind={emblemFor(r.realm, r.seat)} color={r.color} size={24} dim={r.status === "eliminated"} />
          </button>
        ))}
    </div>
  );
}
