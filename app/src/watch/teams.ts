// Teams (Banners mode with teams): a colour per team for the standings chips, lobby rows and victory card, and the
// order teams finish in. Every realm row carries `team` (null in Crown).

import type { Realm, WorldView } from "../data/types";

/** Distinct from the realm colours, which all realms already wear. */
const TEAM_COLORS = ["#f2c14e", "#4ec3f2", "#f2557a", "#8ee05a"];

export function teamColor(team: number | null): string | null {
  return team === null ? null : TEAM_COLORS[team % TEAM_COLORS.length];
}

const byRenown = (a: Realm, b: Realm) => b.renown - a.renown || a.rank - b.rank || a.seat - b.seat;

/**
 * Realms grouped by team, the winning team first, then the others by pooled Renown; members strongest first.
 * `place` is the team's finishing position, shared by its members.
 */
export function teamStandings(world: WorldView, winnerTeam: number): { realm: Realm; place: number }[] {
  const teams = new Map<number, Realm[]>();
  for (const r of world.realms) {
    if (r.team === null) continue;
    teams.set(r.team, [...(teams.get(r.team) ?? []), r]);
  }
  const pooled = (t: number) => (teams.get(t) ?? []).reduce((n, r) => n + r.renown, 0);
  const order = [...teams.keys()].sort((a, b) => (a === winnerTeam ? -1 : b === winnerTeam ? 1 : pooled(b) - pooled(a)));
  return order.flatMap((t, i) => (teams.get(t) ?? []).slice().sort(byRenown).map((realm) => ({ realm, place: i + 1 })));
}
