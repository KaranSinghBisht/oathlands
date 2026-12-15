import { codeSentence, programCode } from "./program.ts";
import { destinationRefusal, treatyRefusal } from "./refusal-context.ts";
import { TxFailure } from "./solana.ts";

export function errorSentence(logs: readonly string[]): string | undefined {
  // The program logs the engine sentence immediately before its Anchor error.
  for (let i = logs.length - 1; i >= 0; i--) {
    const anchor = /^Program log: AnchorError .*Error Code: (\w+)\. Error Number: (\d+)\./.exec(logs[i]);
    if (!anchor) continue;
    const [, code, number] = anchor;
    if (Number(number) >= 6000 && Number(number) < programCode("InvalidMatchData")!) {
      const sentence = /^Program log: (.{1,512})$/.exec(logs[i - 1] ?? "")?.[1];
      if (sentence && !/^(?:Instruction: |AnchorError |Left:|Right:)/.test(sentence)) return sentence;
    }
    return codeSentence(code);
  }
  return undefined;
}

export function transactionRefusal(error: unknown): string | undefined {
  if (!(error instanceof TxFailure)) return undefined;
  const sentence = errorSentence(error.logs);
  if (sentence) return sentence;
  const detail = JSON.stringify(error.code) ?? "";
  for (const name of ["StaleMove", "SeatSignerRequired"]) {
    const code = programCode(name)!;
    const match = new RegExp(`\\b${name}\\b|"Custom":${code}\\b|custom program error: 0x${code.toString(16)}\\b`, "i");
    if (match.test(detail)) return codeSentence(name);
  }
  return undefined;
}

/** Resolve rule indices against this match's public standings, including seats with no realm pick yet. */
export function readableReason(reason: string, realms: { seat: number; realm: string | null }[] = []) {
  const tracks = ["war", "crown", "coin", "lore"];
  return reason.replace(/\btrack (\d+)\b/g, (_, id: string) => tracks[Number(id)] ?? "that track")
    .replace(/\bseat (\d+)\b/g, (_, id: string) => realms.find(row => row.seat === Number(id))?.realm ?? "that realm");
}

/**
 * What a rewrite may consult in the agent's view, to point at the field that already shows the fix, and the
 * request's own parameters (`params`), to say which army, tile or realm the refusal is about.
 */
export type Seen = {
  realms?: { seat: number; realm: string | null; callsign?: string; isYou?: boolean; stance?: string | null }[];
  cities?: { canBuild?: { what?: string }[] }[];
  armies?: { id?: unknown; moves?: { to?: unknown }[] }[];
  params?: Record<string, unknown>;
};
type Rewrite = { match: RegExp; actions?: readonly string[]; text: string | ((seen: Seen) => string) };

const marketBuildable = (seen: Seen) => (seen.cities ?? []).some(city => city.canBuild?.some(b => b.what === "market"));

/**
 * The engine's sentences name the rule; these say what was wrong in the terms the state uses and where the state
 * shows the fix. `$&` keeps the engine's own wording where it is already clear. The first matching entry wins.
 */
const REWRITES: Rewrite[] = [
  { match: /^this realm does not own the target$/, actions: ["found_city"],
    text: "that army is not yours, or it stands on land another realm owns; a city can be founded only where " +
      "armies[].canFoundCity is true" },
  { match: /^this realm does not own the target$/, actions: ["build"],
    text: "that tile is not your land; build only on a tile listed in cities[].canBuild" },
  { match: /^this realm does not own the target$/, actions: ["move"], text: "that army is not yours; use an id from armies[]" },
  { match: /^this realm does not own the target$/, actions: ["recruit", "upgrade_city"],
    text: "that city is not yours; use an id from cities[]" },
  { match: /^this realm has used its Council action this round$/,
    text: "$& (you.councilLeft is 0); research and advance_age are possible again next round" },
  { match: /^this realm has no Orders left this round$/,
    text: "$& (you.ordersLeft is 0); move, recruit, build, found_city and upgrade_city are possible again next round" },
  { match: /^this realm has no diplomatic actions left this round$/, text: "$& (you.diplomacyLeft is 0)" },
  { match: /^this realm has ended its turn$/, text: "your turn has ended this round; orders are possible again next round" },
  { match: /^the army cannot reach the destination this Order$/, text: "$&; use a tile from that army's armies[].moves" },
  { match: /^the terrain does not support this improvement$/, text: "$&; cities[].canBuild lists what each tile can hold" },
  { match: /^this tile or city already has that improvement$/, text: "$&; cities[].canBuild lists what can still be built" },
  { match: /^a new city must be at least \d+ tiles from every city$/,
    text: "$&; move the army first, and found where armies[].canFoundCity is true" },
  { match: /^requires (?:war|crown|coin|lore) level \d+$/, text: "$& (council.research shows each track's next level)" },
  { match: /^requires \d+ total tech levels$/, text: "$& (council.nextAge.needsTechs shows how many you have)" },
  { match: /^requires Age \d+$/, text: "$& (advance_age when council.nextAge.ready is true)" },
  { match: /^this realm needs a market$/, actions: ["trade"],
    text: seen => marketBuildable(seen) ? "trading needs a market: build one from cities[].canBuild"
      : "trading needs a market, and none can be built now: cities[].cannotBuild and council.research (coin) say why" },
  // The reply's view is already cranked into the next round when the clock ran out, so no call is named here.
  { match: /^this round's \d+ seconds are up; end_turn or wait for the next round$/,
    text: "this round's time ran out before this order arrived" },
  { match: /^the amount is invalid$/, actions: ["trade"],
    text: "give and get must be two different resources, and amount a whole number from 1" },
  { match: /^there is no live treaty offer from that (?:realm|seat)$/,
    text: "that realm has no open offer to you; answer only an offer listed in offers[]" },
  { match: /^this realm has yet to meet .+$/, text: "$&; deal only with realms whose realms[].met is true" },
  { match: /^treaties and war declarations are fixed in Banners mode$/,
    text: "$&: teammates are allies for good and the other teams are at war" },
  { match: /^you have no army \S+$/, text: "$&; armies[] lists your army ids" },
  { match: /^you have no city \S+$/, text: "$&; cities[] lists your city ids" },
  { match: /^'\S*' is not a valid count$/, text: "$&; recruit from 1 up to the max in cities[].canRecruit" },
  { match: /^no realm '.*' in this match$/, text: "$&; use a realm name, seat number or callsign from realms[]" },
  { match: /^unknown tile '.*'$/, text: "$&; tiles are written as a column letter and a row number, like J9" },
];

/** The refusal sentence for an agent: indices resolved to names, then reworded for the action that was refused. */
export function refusalText(action: string, reason: string, seen: Seen = {}) {
  const readable = readableReason(reason, seen.realms).trim().replace(/[.!]$/, "");
  const rewrite = REWRITES.find(entry => entry.match.test(readable) && (!entry.actions || entry.actions.includes(action)));
  const replacement = typeof rewrite?.text === "function" ? rewrite.text(seen) : rewrite?.text;
  const rewritten = rewrite && replacement !== undefined ? readable.replace(rewrite.match, replacement) : readable;
  const text = treatyRefusal(action, readable, seen) ?? destinationRefusal(action, readable, seen) ?? rewritten;
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}
