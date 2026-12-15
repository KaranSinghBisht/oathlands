import type { Realm } from "../data/types";
import { Emblem } from "../emblems/Emblem";
import { AGE_NUMERALS, AGES, KIND_LABEL, LIVE_TEXT } from "../strings";
import { Icon } from "../ui/icons";

interface Props {
  realms: Realm[];
  highlight: number | null;
  winner: number | null;
}

function Row({ r, leader, highlight }: { r: Realm; leader: boolean; highlight: boolean }) {
  const out = r.status === "eliminated";
  const cls = ["standing", out && "is-out", leader && "is-leader", highlight && "is-you"].filter(Boolean).join(" ");
  return (
    <li className={cls} style={{ ["--realm" as string]: r.color }}>
      <span className="standing__rank">{leader ? <Icon name="crownA" title="Leader" className="standing__crown" /> : r.rank}</span>
      <Emblem kind={r.emblem} color={r.color} size={30} dim={out} />
      <span className="standing__who">
        <span className="standing__realm">{r.realm}</span>
        <span className="standing__callsign">
          {r.steward ? LIVE_TEXT.stewardOf(r.callsign) : r.callsign}
          <span className={`tag tag--${r.kind}`}>{KIND_LABEL[r.kind]}</span>
        </span>
      </span>
      <span className="standing__renown" title="Renown">
        {r.renown}
      </span>
      <span className="standing__stat" title={AGES[r.age]}>
        {AGE_NUMERALS[r.age]}
      </span>
      <span className="standing__stat" title="Cities">
        {r.cities}
      </span>
      <span className={r.oathsBroken > 0 ? "standing__stat is-oathbreaker" : "standing__stat is-zero"} title="Oaths broken">
        {r.oathsBroken > 0 ? (
          <>
            <Icon name="brokenHeart" />
            {r.oathsBroken}
          </>
        ) : (
          "–"
        )}
      </span>
    </li>
  );
}

export function Standings({ realms, highlight, winner }: Props) {
  const sorted = realms.slice().sort((a, b) => a.rank - b.rank || a.seat - b.seat);
  const leaderSeat = winner ?? sorted.find((r) => r.status === "alive")?.seat ?? null;
  return (
    <div className="standings">
      <div className="standings__head" aria-hidden>
        <span />
        <span />
        <span>Realm</span>
        <span title="Renown">
          <Icon name="award" />
        </span>
        <span title="Age">
          <Icon name="hourglass" />
        </span>
        <span title="Cities">
          <Icon name="shield" />
        </span>
        <span title="Oaths broken">
          <Icon name="brokenHeart" />
        </span>
      </div>
      <ol className="standings__list">
        {sorted.map((r) => (
          <Row key={r.seat} r={r} leader={r.seat === leaderSeat} highlight={r.seat === highlight} />
        ))}
      </ol>
    </div>
  );
}
