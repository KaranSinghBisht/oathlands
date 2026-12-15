import type { Seen } from "./refusals.ts";

/**
 * Refusals the engine words by the first rule it trips on, which can name something the agent never chose (a
 * realm's closed borders behind a tile that was never reachable). These read the request and the view to say what
 * the agent can act on instead. Both return null when they have nothing better than the engine's sentence.
 */

/** Engine reasons about where an army was sent: the move list already answers those. */
const DESTINATION = [/ has closed borders$/, /^the army cannot reach the destination/, /^the destination terrain is impassable/,
  /^the destination already has an army$/, /^an army may not stop in another realm's city/];

const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
const armyId = (value: unknown) => /^\s*(?:army)?\s*[:#]?\s*(\d{1,3})\s*$/i.exec(text(value))?.[1];

/**
 * A move the engine refused for its destination, to a tile that is not among that army's listed moves: say that
 * instead of the first rule the engine tripped on (a realm's closed borders behind an unreachable tile). A refusal for
 * anything else (no Orders left, the round's time, a split) keeps the engine's reason alone: then the move list is
 * empty or short for that same reason, and "not among the moves" would point the wrong way. The list can also be
 * shortened under the view's size budget, so this only rewords a refusal the engine already made.
 */
export function destinationRefusal(action: string, reason: string, seen: Seen): string | null {
  if (action !== "move" || !DESTINATION.some(pattern => pattern.test(reason))) return null;
  const id = armyId(seen.params?.army);
  const to = text(seen.params?.to).toUpperCase();
  const army = (seen.armies ?? []).find(row => String(row.id) === id);
  if (!army || !to || (army.moves ?? []).some(move => String(move.to).toUpperCase() === to)) return null;
  return `${to} is not among army ${id}'s moves (armies[].moves)`;
}

type Row = NonNullable<Seen["realms"]>[number];

function counterpart(seen: Seen): Row | undefined {
  const named = text(seen.params?.realm).toLowerCase();
  if (!named) return undefined;
  return (seen.realms ?? []).find(row => !row.isYou && (String(row.seat) === named ||
    row.realm?.toLowerCase() === named || row.callsign?.toLowerCase() === named));
}

/** "this treaty is invalid for the current stance or duration", said as the stance that forbids it. */
export function treatyRefusal(action: string, reason: string, seen: Seen): string | null {
  if (!/^this treaty is invalid for the current stance or duration$/.test(reason)) return null;
  const row = counterpart(seen);
  const name = row?.realm ?? "that realm";
  const stance = row?.stance;
  if (action === "renounce_alliance" && stance !== "alliance") {
    return `you have no alliance with ${name} to renounce (treaties[] lists yours)`;
  }
  if (action !== "propose_treaty") return null;
  const kind = text(seen.params?.kind).toLowerCase();
  if (kind === "alliance" && stance === "war") return `you are at war with ${name}; a truce must come first`;
  if (kind === "alliance" && stance === "alliance") return `you are already allied with ${name}`;
  if (kind === "truce" && stance === "alliance") {
    return `you are allied with ${name}; renounce_alliance turns an alliance into a 2-round truce`;
  }
  return kind === "truce" ? "a truce lasts 3, 5 or 8 rounds; send rounds 3, 5 or 8" : null;
}
