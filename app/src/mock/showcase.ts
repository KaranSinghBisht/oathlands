// A short script so the stream can be shown with no backend: research, a market, a 2-for-1 trade, then tribute.
// It runs after every other event in the tick, so the follow camera treats it as the newest thing that happened.

import { adjacent, emit, idOf, realmName, type MState } from "./state";

const SEAT = 0;

/** Every realm sits out these ticks, so the scripted trade is the shot on screen. */
export function showcaseHolds(s: MState, _seat: number): boolean {
  return s.tick >= 10 && s.tick <= 17;
}

export function scriptShowcase(s: MState): void {
  if (s.realms[SEAT]?.status !== "alive") return;
  if (s.tick === 10) learnMarkets(s);
  else if (s.tick === 13) raiseMarket(s);
  else if (s.tick === 16) buyIron(s);
  else if (s.tick === 17) sendTribute(s);
}

function learnMarkets(s: MState): void {
  const r = s.realms[SEAT];
  r.techs.coin = Math.max(r.techs.coin, 1);
  emit(s, {
    seat: SEAT,
    kind: "researched",
    text: `${r.info.name} learned Markets.`,
    why: "A market turns spare gold into the iron the host needs.",
  });
}

function raiseMarket(s: MState): void {
  const spot = marketSpot(s);
  if (spot < 0) return;
  s.tiles[spot].improvement = "market";
  s.realms[SEAT].stock.gold = 10;
  s.realms[SEAT].stock.iron = 2;
  emit(s, {
    seat: SEAT,
    kind: "built",
    tile: spot,
    text: `${realmName(s, SEAT)} built a market at ${idOf(s, spot)}.`,
    why: "The stall goes up before the caravans do.",
  });
}

function buyIron(s: MState): void {
  s.realms[SEAT].stock.gold = 6;
  s.realms[SEAT].stock.iron = 4;
  emit(s, {
    seat: SEAT,
    kind: "traded",
    text: `${realmName(s, SEAT)} bought 2 iron at market.`,
    why: "Four gold for two iron. The spears can wait a round.",
  });
}

function sendTribute(s: MState): void {
  const other = s.realms.find((r) => r.seat !== SEAT && r.status === "alive");
  if (!other) return;
  s.realms[SEAT].stock.gold = Math.max(0, s.realms[SEAT].stock.gold - 3);
  other.stock.gold += 3;
  emit(s, {
    seat: SEAT,
    kind: "tribute_sent",
    other: other.seat,
    text: `${realmName(s, SEAT)} sent 3 gold to ${other.info.name} as tribute.`,
    why: "Gold now buys a quiet border.",
  });
}

function marketSpot(s: MState): number {
  const cap = s.cities.find((c) => c.owner === SEAT && c.capital);
  if (!cap) return -1;
  for (const j of adjacent(s, cap.tile)) {
    const t = s.tiles[j];
    if (t.owner !== SEAT || t.city !== null) continue;
    if (t.terrain === "water" || t.terrain === "mountain") continue;
    return j;
  }
  return -1;
}
