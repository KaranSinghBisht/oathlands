import type { Params } from "./http.ts";

export type Lobby = {
  mode: number;
  team_size: number;
  seats_total: number;
  agents_required: number;
  bots_fill: boolean;
  map_size: number;
  rounds_total: number;
};

export class RuleError extends Error {}

/** A value Byte left as its literal `{{name}}` placeholder was not filled in. */
const PLACEHOLDER = /^\s*\{\{\s*\w+\s*\}\}\s*$/;
const CALLSIGN_BYTES = 24;

/** A value Byte left as its literal `{{name}}` placeholder. */
export function isPlaceholder(value: unknown): boolean {
  return typeof value === "string" && PLACEHOLDER.test(value);
}

function absent(value: unknown) {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && (!value.trim() || PLACEHOLDER.test(value)))
  );
}

function option(value: unknown, fallback: string, name: string): string {
  if (absent(value)) return fallback;
  if (typeof value === "boolean") value = String(value);
  if (typeof value !== "string")
    throw new RuleError(`The ${name} option must be text.`);
  return value.trim().toLowerCase() || fallback;
}

function integer(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  name: string,
): number {
  if (absent(value)) return fallback;
  if (typeof value === "string" && /^[+-]?\d{1,16}$/.test(value.trim()))
    value = Number(value);
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new RuleError(`The ${name} option must be a whole number.`);
  }
  return Math.max(min, Math.min(max, value));
}

/** Seat counts that split into at least two teams of `size`, up to 8. */
function teamSeats(size: number, seats: number): number {
  const valid = [2, 3, 4].map((n) => n * size).filter((n) => n <= 8);
  return valid.reduce((best, n) =>
    Math.abs(n - seats) < Math.abs(best - seats) ||
    (Math.abs(n - seats) === Math.abs(best - seats) && n > best)
      ? n
      : best,
  );
}

/** Only malformed values are refused; a combination the rules can't play is adjusted to the nearest one they can. */
export function lobbyOptions(params: Params): Lobby {
  const mode = option(params.mode, "crown", "mode");
  const teams = /^teams of ([234])$/.exec(mode);
  if (mode !== "crown" && !teams)
    throw new RuleError("Choose crown or teams of 2, 3, or 4.");
  const size = teams ? Number(teams[1]) : 0;
  let bots = option(params.bots, "true", "bots");
  if (bots !== "true" && bots !== "false")
    throw new RuleError("The bots option must be true or false.");
  let seats = integer(params.seats, 4, 2, 8, "seats");
  if (size) seats = teamSeats(size, seats);
  let agents = Math.min(
    integer(params.agents, bots === "true" ? 1 : seats, 1, 8, "agents"),
    seats,
  );
  if (bots === "false" && agents < seats) {
    const fit = size
      ? [8, 6, 4].find((n) => n <= agents && n % size === 0 && n / size >= 2)
      : agents >= 2
        ? agents
        : undefined;
    if (fit) seats = agents = fit;
    else bots = "true";
  }

  const map = option(params.map, "auto", "map");
  let mapSize = ["small", "standard", "large", "auto"].indexOf(map);
  if (mapSize < 0)
    throw new RuleError("Choose auto, small, standard, or large for the map.");
  if (mapSize === 0 && seats > 6) mapSize = 1;
  // A missing length is the manifest's default, skirmish.
  const length = ["skirmish", "standard", "epic"].indexOf(
    option(params.length, "skirmish", "length"),
  );
  if (length < 0)
    throw new RuleError(
      "Choose skirmish, standard, or epic for the match length.",
    );
  return {
    mode: size ? 1 : 0,
    team_size: size,
    seats_total: seats,
    agents_required: agents,
    bots_fill: bots === "true",
    map_size: mapSize === 3 ? 255 : mapSize,
    rounds_total: [12, 18, 24][length],
  };
}

/** The longest start of `text` that fits in `bytes` of UTF-8, cut on a character boundary. */
function within(text: string, bytes: number): string {
  let used = 0;
  let result = "";
  for (const char of text) {
    used += Buffer.byteLength(char);
    if (used > bytes) break;
    result += char;
  }
  return result;
}

/** Control characters go; every other character is kept, cut on a character boundary at the program's 24 bytes. */
export function cleanCallsign(value: unknown): string {
  const text =
    typeof value === "string" && !PLACEHOLDER.test(value)
      ? value.replace(/[\p{Cc}]/gu, "")
      : "";
  const result = within(text, CALLSIGN_BYTES);
  return result.trim() ? result : "Wanderer";
}

const WHY_BYTES = 140;
const ELLIPSIS = "…";

/**
 * An order's reason, as the program stores it (140 bytes). A longer one is cut after the last whole word that fits
 * and ends with "…", so the stream never shows half a word; a reason with no space is cut between characters.
 */
export function trimWhy(value: unknown): string | null {
  if (typeof value !== "string" || PLACEHOLDER.test(value)) return null;
  const text = value.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "").trim();
  if (Buffer.byteLength(text) <= WHY_BYTES) return text || null;
  const kept = within(text, WHY_BYTES - Buffer.byteLength(ELLIPSIS));
  const wholeWord = /^\s/u.test(text.slice(kept.length));
  const space = kept.search(/\s\S*$/u);
  const words = wholeWord || space <= 0 ? kept : kept.slice(0, space);
  return `${words.replace(/[\s,;:]+$/u, "") || kept}${ELLIPSIS}`;
}

/**
 * The first whole number in a guard value as agents write it: `"Round 4"`, `"4.0"`, `" 4 "` and `4` all mean 4. A
 * value with no digits in it (`"soon"`, `true`, `{}`, an unfilled placeholder) means the agent gave no guard, so it is
 * read as absent rather than refused: a refusal there would stall an agent that always writes it the same way.
 */
export function wholeNumber(value: unknown): number | null {
  const text = typeof value === "number" && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== "string" || PLACEHOLDER.test(text)) return null;
  // A sign belongs to the number: "-1" is not round 1.
  const digits = /-?\d{1,12}/.exec(text);
  return digits ? Number(digits[0]) : null;
}

/** The move number the caller expects, when it gives one that differs from the seat's current move number. */
export function staleMove(value: unknown, current: number): number | null {
  const move = wholeNumber(value);
  return move === null || move === current ? null : move;
}

/**
 * The round the caller meant, when it gives one that differs from the current round. An agent that decides to end
 * its turn as the timer turns the round would otherwise end the new round's turn before reading it.
 */
export function staleRound(value: unknown, current: number): number | null {
  const round = wholeNumber(value);
  return round === null || round === current ? null : round;
}

const NUMBERED = new Set(["army", "city"]);

/** Agents write an army or city number as `army:0`, `Army #0` or `city 2`; the rules want the number alone. */
function bareNumber(value: string): string {
  const labelled = /^\s*(?:army|city)?\s*[:#]?\s*(\d{1,3})\s*$/i.exec(value);
  return labelled ? labelled[1] : value;
}

/** Strings, numbers and booleans become text; null, unset and unfilled `{{placeholders}}` are left out. */
export function actionParams(body: Params): Params {
  const params: Params = Object.create(null);
  for (const [key, raw] of Object.entries(body)) {
    if (
      key === "why" ||
      key === "moveNumber" ||
      key === "round" ||
      key === "hold" ||
      key === "strict" ||
      absent(raw)
    )
      continue;
    const value =
      (typeof raw === "number" && Number.isFinite(raw)) ||
      typeof raw === "boolean"
        ? String(raw)
        : raw;
    if (
      typeof value !== "string" ||
      value.length > 128 ||
      /\p{Cc}/u.test(value)
    ) {
      throw new RuleError(
        `The ${key.slice(0, 32)} parameter must be a short piece of text.`,
      );
    }
    params[key] = NUMBERED.has(key) ? bareNumber(value) : value;
  }
  return params;
}
