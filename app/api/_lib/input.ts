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
  const length = ["skirmish", "standard", "epic"].indexOf(
    option(params.length, "standard", "length"),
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

/** Control characters go; every other character is kept, cut on a character boundary at the program's 24 bytes. */
export function cleanCallsign(value: unknown): string {
  const text =
    typeof value === "string" && !PLACEHOLDER.test(value)
      ? value.replace(/[\p{Cc}]/gu, "")
      : "";
  let used = 0;
  let result = "";
  for (const char of text) {
    used += Buffer.byteLength(char);
    if (used > CALLSIGN_BYTES) break;
    result += char;
  }
  return result.trim() ? result : "Wanderer";
}

export function trimWhy(value: unknown): string | null {
  if (typeof value !== "string" || PLACEHOLDER.test(value)) return null;
  const text = value.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "").trim();
  let used = 0;
  let result = "";
  for (const char of text) {
    used += Buffer.byteLength(char);
    if (used > 140) break;
    result += char;
  }
  return result || null;
}

export function expectedMove(value: unknown, current: number): number {
  if (absent(value)) return current;
  if (typeof value === "string" && /^\d{1,10}$/.test(value.trim()))
    value = Number(value);
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 0xffffffff
  ) {
    throw new RuleError(
      "The move number must be a whole number between 0 and 4294967295.",
    );
  }
  return value;
}

/**
 * The round an `end_turn` was meant for, when the caller says. An agent that decides to end its turn as the timer
 * turns the round would otherwise end the new round's turn before reading it.
 */
export function staleRound(value: unknown, current: number): string | null {
  if (absent(value)) return null;
  const round =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d{1,3}$/.test(value.trim())
        ? Number(value)
        : NaN;
  if (!Number.isInteger(round))
    throw new RuleError("The round must be a whole number from the state.");
  if (round === current) return null;
  return `It is round ${current}. Call GET /api/state and choose a fresh action.`;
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
