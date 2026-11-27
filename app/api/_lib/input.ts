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

function option(value: unknown, fallback: string, name: string): string {
  if (value === undefined || value === "") return fallback;
  if (typeof value !== "string") throw new RuleError(`The ${name} option must be text.`);
  return value.trim().toLowerCase() || fallback;
}

function integer(value: unknown, fallback: number, min: number, max: number, name: string): number {
  if (value === undefined || (typeof value === "string" && !value.trim())) return fallback;
  if (typeof value === "string" && /^[+-]?\d{1,16}$/.test(value.trim())) value = Number(value);
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new RuleError(`The ${name} option must be a whole number.`);
  }
  return Math.max(min, Math.min(max, value));
}

export function lobbyOptions(params: Params): Lobby {
  const seats = integer(params.seats, 4, 2, 8, "seats");
  const bots = option(typeof params.bots === "boolean" ? String(params.bots) : params.bots, "true", "bots");
  if (bots !== "true" && bots !== "false") throw new RuleError("The bots option must be true or false.");
  const agents = integer(params.agents, bots === "true" ? 1 : seats, 1, 8, "agents");
  if (agents > seats) throw new RuleError("The number of agents cannot exceed the number of seats.");
  if (bots === "false" && seats !== agents) throw new RuleError("With bots disabled, every seat needs an agent.");

  const mode = option(params.mode, "crown", "mode");
  const teams = /^teams of ([234])$/.exec(mode);
  if (mode !== "crown" && !teams) throw new RuleError("Choose crown or teams of 2, 3, or 4.");
  const size = teams ? Number(teams[1]) : 0;
  if (size && (seats % size || seats / size < 2)) {
    throw new RuleError(`Teams of ${size} need at least two equally sized teams.`);
  }

  const map = option(params.map, "auto", "map");
  const mapSize = ["small", "standard", "large", "auto"].indexOf(map);
  if (mapSize < 0) throw new RuleError("Choose auto, small, standard, or large for the map.");
  if (mapSize === 0 && seats > 6) throw new RuleError("The small map holds up to six seats.");
  const length = ["skirmish", "standard", "epic"].indexOf(option(params.length, "standard", "length"));
  if (length < 0) throw new RuleError("Choose skirmish, standard, or epic for the match length.");
  return {
    mode: size ? 1 : 0, team_size: size, seats_total: seats, agents_required: agents,
    bots_fill: bots === "true", map_size: mapSize === 3 ? 255 : mapSize, rounds_total: [12, 18, 24][length],
  };
}

export function cleanCallsign(value: unknown): string {
  const text = typeof value === "string" ? value.replace(/[^ -~]/gu, "").slice(0, 24) : "";
  return text || "Wanderer";
}

export function trimWhy(value: unknown): string | null {
  if (typeof value !== "string") return null;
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
  if (value === undefined || value === "") return current;
  if (typeof value === "string" && /^\d{1,10}$/.test(value.trim())) value = Number(value);
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new RuleError("The move number must be a whole number between 0 and 4294967295.");
  }
  return value;
}

export function actionParams(body: Params): Params {
  const params: Params = Object.create(null);
  for (const [key, value] of Object.entries(body)) {
    if (key === "why" || key === "moveNumber") continue;
    if (typeof value !== "string" || value.length > 128 || /\p{Cc}/u.test(value)) {
      throw new RuleError("Action parameters must be short strings.");
    }
    params[key] = value;
  }
  return params;
}
