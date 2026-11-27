// Validates world-view JSON (CONTRACT.md §5, src/data/types.ts) against what the spectator page expects.
// Usage, from app/:
//   node scripts/check-world.mjs fixtures/real-*.json
//   node scripts/check-world.mjs http://localhost:3000/api/world/<matchId>
// Prints one line per input (ok, or errors and warnings) and exits with 1 if any input has an error.
import { readFileSync } from "node:fs";

const PHASES = ["lobby", "generating", "playing", "finished"];
const TERRAINS = ["plains", "forest", "hills", "wastes", "mountain", "water"];
const IMPROVEMENTS = ["none", "farm", "lumber_camp", "mine", "fort", "market", "academy", "barracks", "wonder"];
const FEATURES = ["none", "ruin", "horses", "yew", "starmetal", "salt", "amber", "runes"];
const STANCES = ["peace", "war", "truce", "alliance"];
const EMBLEMS = ["scales", "anvil", "stag", "horse", "lantern", "wave", "wheat", "crescent"];
const TEMPERAMENTS = ["warden", "reaver", "chancellor"];
const VICTORIES = ["conquest", "dominion", "renown"];
const KINDS = [
  "moved", "explored", "battle_won", "battle_lost", "city_captured", "pillaged", "recruited", "built", "city_founded",
  "city_upgraded", "researched", "age_advanced", "treaty_offered", "treaty_signed", "treaty_refused", "war_declared",
  "oath_broken", "alliance_renounced", "tribute_sent", "traded", "ruin_taken", "first_contact", "realm_eliminated",
  "round_advanced", "match_won", "abdicated",
];
const TOP_KEYS = [
  "matchId", "programId", "phase", "mode", "round", "roundsTotal", "roundEndsInSeconds", "map", "tiles", "cities",
  "armies", "realms", "stances", "offers", "events", "winner", "winnerTeam", "victory", "recentSignatures",
];
const RING = 128;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,90}$/;

class Report {
  errors = [];
  warnings = [];
  err(path, msg) {
    if (this.errors.length < 40) this.errors.push(`${path}: ${msg}`);
  }
  warn(path, msg) {
    if (this.warnings.length < 20) this.warnings.push(`${path}: ${msg}`);
  }
}

const isInt = (v) => Number.isInteger(v);
const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const tileId = (col, row) => `${String.fromCharCode(65 + col)}${row + 1}`;

function expect(r, path, ok, msg) {
  if (!ok) r.err(path, msg);
  return ok;
}

function oneOf(r, path, v, list) {
  return expect(r, path, list.includes(v), `${JSON.stringify(v)} is not one of ${list.join("|")}`);
}

function intIn(r, path, v, lo, hi) {
  return expect(r, path, isInt(v) && v >= lo && v <= hi, `${JSON.stringify(v)} is not an integer in ${lo}..${hi}`);
}

function nullOr(r, path, v, check) {
  if (v !== null) check(r, path, v);
}

function checkTop(r, w) {
  for (const k of TOP_KEYS) expect(r, k, k in w, "missing");
  for (const k of Object.keys(w)) if (!TOP_KEYS.includes(k)) r.warn(k, "unknown field (the page ignores it)");
  expect(r, "matchId", typeof w.matchId === "string", "not a string");
  expect(r, "programId", typeof w.programId === "string", "not a string");
  oneOf(r, "phase", w.phase, PHASES);
  oneOf(r, "mode", w.mode, ["crown", "banners"]);
  intIn(r, "round", w.round, 0, 255);
  intIn(r, "roundsTotal", w.roundsTotal, 1, 255);
  intIn(r, "roundEndsInSeconds", w.roundEndsInSeconds, 0, 100_000);
  if (expect(r, "map", isObj(w.map), "not an object")) {
    intIn(r, "map.cols", w.map.cols, 1, 26);
    intIn(r, "map.rows", w.map.rows, 1, 40);
  }
  for (const k of ["tiles", "cities", "armies", "realms", "stances", "offers", "events", "recentSignatures"]) {
    expect(r, k, Array.isArray(w[k]), "not an array");
  }
}

function checkTiles(r, w, ctx) {
  const waiting = w.phase === "lobby" || w.phase === "generating";
  if (waiting) return void expect(r, "tiles", w.tiles.length === 0, "should be empty before the map exists");
  expect(r, "tiles", w.tiles.length === w.map.cols * w.map.rows, `has ${w.tiles.length}, expected cols × rows`);
  w.tiles.forEach((t, i) => {
    const p = `tiles[${i}]`;
    if (!expect(r, p, isObj(t), "not an object")) return;
    intIn(r, `${p}.col`, t.col, 0, w.map.cols - 1);
    intIn(r, `${p}.row`, t.row, 0, w.map.rows - 1);
    expect(r, `${p}.id`, t.id === tileId(t.col, t.row), `${t.id} does not match col ${t.col}, row ${t.row}`);
    expect(r, p, i === t.row * w.map.cols + t.col, "tiles are not in row-major order");
    oneOf(r, `${p}.terrain`, t.terrain, TERRAINS);
    oneOf(r, `${p}.improvement`, t.improvement, IMPROVEMENTS);
    oneOf(r, `${p}.feature`, t.feature, FEATURES);
    nullOr(r, `${p}.owner`, t.owner, (r2, q, v) => expect(r2, q, ctx.seats.has(v), `seat ${v} is not in realms`));
    nullOr(r, `${p}.city`, t.city, (r2, q, v) => expect(r2, q, ctx.cityTiles.get(v) === t.id, `city ${v} is not on this tile`));
    const ex = t.exploredBy;
    if (expect(r, `${p}.exploredBy`, Array.isArray(ex), "not an array")) {
      ex.forEach((s) => expect(r, `${p}.exploredBy`, ctx.seats.has(s), `seat ${s} is not in realms`));
    }
    ctx.tileIds.add(t.id);
  });
}

function checkUnits(r, p, u) {
  if (!expect(r, p, isObj(u), "not an object")) return;
  for (const k of ["spears", "archers", "riders"]) intIn(r, `${p}.${k}`, u[k], 0, 255);
  expect(r, p, u.spears + u.archers + u.riders > 0, "an army with no units");
}

function checkCitiesArmies(r, w, ctx) {
  const ids = new Set();
  w.cities.forEach((c, i) => {
    const p = `cities[${i}]`;
    expect(r, `${p}.id`, isInt(c.id) && !ids.has(c.id), "missing or duplicate id");
    ids.add(c.id);
    expect(r, `${p}.name`, typeof c.name === "string" && c.name.length > 0, "empty name");
    if (ctx.tileIds.size) expect(r, `${p}.tile`, ctx.tileIds.has(c.tile), `unknown tile ${c.tile}`);
    expect(r, `${p}.owner`, ctx.seats.has(c.owner), `seat ${c.owner} is not in realms`);
    intIn(r, `${p}.level`, c.level, 1, 3);
    expect(r, `${p}.capital`, typeof c.capital === "boolean", "not a boolean");
    expect(r, `${p}.walls`, typeof c.walls === "boolean", "not a boolean");
  });
  const armyIds = new Set();
  w.armies.forEach((a, i) => {
    const p = `armies[${i}]`;
    expect(r, `${p}.id`, isInt(a.id) && !armyIds.has(a.id), "missing or duplicate id");
    armyIds.add(a.id);
    if (ctx.tileIds.size) expect(r, `${p}.tile`, ctx.tileIds.has(a.tile), `unknown tile ${a.tile}`);
    expect(r, `${p}.owner`, ctx.seats.has(a.owner), `seat ${a.owner} is not in realms`);
    checkUnits(r, `${p}.units`, a.units);
  });
}

function checkRealmIdentity(r, p, x, waiting) {
  const picked = x.realm !== null;
  expect(r, `${p}.realm`, picked ? typeof x.realm === "string" : waiting, picked ? "not a string" : "null outside the lobby");
  for (const k of ["epithet", "color", "emblem"]) expect(r, `${p}.${k}`, (x[k] === null) === !picked, `null-ness differs from realm`);
  if (picked) expect(r, `${p}.color`, /^#[0-9a-fA-F]{6}$/.test(x.color), `${x.color} is not #RRGGBB`);
  if (picked) oneOf(r, `${p}.emblem`, x.emblem, EMBLEMS);
}

function checkRealms(r, w) {
  const waiting = w.phase === "lobby" || w.phase === "generating";
  w.realms.forEach((x, i) => {
    const p = `realms[${i}]`;
    intIn(r, `${p}.seat`, x.seat, 0, 7);
    expect(r, `${p}.callsign`, typeof x.callsign === "string" && x.callsign.length > 0, "empty callsign");
    checkRealmIdentity(r, p, x, waiting);
    oneOf(r, `${p}.kind`, x.kind, ["agent", "bot"]);
    if (x.temperament !== undefined) oneOf(r, `${p}.temperament`, x.temperament, TEMPERAMENTS);
    oneOf(r, `${p}.status`, x.status, ["alive", "eliminated"]);
    intIn(r, `${p}.age`, x.age, waiting ? 0 : 1, 4);
    intIn(r, `${p}.rank`, x.rank, 1, 8);
    for (const k of ["renown"]) expect(r, `${p}.${k}`, isInt(x[k]), "not an integer");
    for (const k of ["cities", "tiles", "oathsBroken"]) intIn(r, `${p}.${k}`, x[k], 0, 1000);
    if (expect(r, `${p}.stock`, isObj(x.stock), "not an object")) {
      for (const k of ["grain", "timber", "iron", "gold", "lore"]) intIn(r, `${p}.stock.${k}`, x.stock[k], 0, 1_000_000);
    }
    if (expect(r, `${p}.techs`, isObj(x.techs), "not an object")) {
      for (const k of ["war", "crown", "coin", "lore"]) intIn(r, `${p}.techs.${k}`, x.techs[k], 0, 4);
    }
    const owned = w.cities.filter((c) => c.owner === x.seat).length;
    expect(r, `${p}.cities`, x.cities === owned, `says ${x.cities}, cities[] has ${owned}`);
    if (w.tiles.length) {
      const land = w.tiles.filter((t) => t.owner === x.seat).length;
      expect(r, `${p}.tiles`, x.tiles === land, `says ${x.tiles}, tiles[] has ${land}`);
    }
  });
  const seats = w.realms.map((x) => x.seat);
  expect(r, "realms", new Set(seats).size === seats.length, "duplicate seats");
}

function checkDiplomacy(r, w, ctx) {
  w.stances.forEach((s, i) => {
    const p = `stances[${i}]`;
    expect(r, p, ctx.seats.has(s.a) && ctx.seats.has(s.b) && s.a < s.b, `bad pair ${s.a}, ${s.b}`);
    oneOf(r, `${p}.stance`, s.stance, STANCES);
    nullOr(r, `${p}.endsRound`, s.endsRound, (r2, q, v) => intIn(r2, q, v, 0, 255));
  });
  w.offers.forEach((o, i) => {
    const p = `offers[${i}]`;
    expect(r, p, ctx.seats.has(o.from) && ctx.seats.has(o.to) && o.from !== o.to, `bad pair ${o.from} → ${o.to}`);
    oneOf(r, `${p}.kind`, o.kind, ["truce", "alliance"]);
  });
}

function checkEvent(r, e, i, ctx) {
  const p = `events[${i}]`;
  intIn(r, `${p}.seq`, e.seq, 1, 2 ** 32 - 1);
  intIn(r, `${p}.round`, e.round, 0, 255);
  nullOr(r, `${p}.seat`, e.seat, (r2, q, v) => expect(r2, q, ctx.seats.has(v), `seat ${v} is not in realms`));
  if (!KINDS.includes(e.kind)) r.warn(`${p}.kind`, `unknown kind "${e.kind}" (shown as a plain chronicle line)`);
  nullOr(r, `${p}.tile`, e.tile, (r2, q, v) => expect(r2, q, !ctx.tileIds.size || ctx.tileIds.has(v), `unknown tile ${v}`));
  nullOr(r, `${p}.other`, e.other, (r2, q, v) => expect(r2, q, ctx.seats.has(v), `seat ${v} is not in realms`));
  expect(r, `${p}.text`, typeof e.text === "string" && e.text.length > 0, "empty text");
  nullOr(r, `${p}.why`, e.why, (r2, q, v) => expect(r2, q, typeof v === "string", "not a string"));
  nullOr(r, `${p}.signature`, e.signature, (r2, q, v) => expect(r2, q, BASE58.test(v), "not a base58 signature"));
}

function checkEvents(r, w, ctx) {
  expect(r, "events", w.events.length <= RING, `${w.events.length} events; the ring holds ${RING}`);
  w.events.forEach((e, i) => {
    checkEvent(r, e, i, ctx);
    if (i > 0) expect(r, `events[${i}].seq`, e.seq > w.events[i - 1].seq, "seq is not strictly increasing");
  });
  w.recentSignatures.forEach((s, i) => expect(r, `recentSignatures[${i}]`, BASE58.test(s), "not a base58 signature"));
}

function checkOutcome(r, w, ctx) {
  nullOr(r, "winner", w.winner, (r2, q, v) => expect(r2, q, ctx.seats.has(v), `seat ${v} is not in realms`));
  if (w.phase !== "finished") expect(r, "winner", w.winner === null, "set before the match finished");
  nullOr(r, "victory", w.victory, (r2, q, v) => oneOf(r2, q, v, VICTORIES));
  if (w.phase === "finished" && w.winner === null && w.winnerTeam === null) r.warn("winner", "finished without a winner");
}

export function checkWorld(w) {
  const r = new Report();
  if (!isObj(w)) {
    r.err("(root)", "not a JSON object");
    return r;
  }
  checkTop(r, w);
  if (r.errors.length) return r;
  const seats = new Set(w.realms.map((x) => x.seat));
  const ctx = { seats, tileIds: new Set(), cityTiles: new Map(w.cities.map((c) => [c.id, c.tile])) };
  checkTiles(r, w, ctx);
  checkCitiesArmies(r, w, ctx);
  checkRealms(r, w);
  checkDiplomacy(r, w, ctx);
  checkEvents(r, w, ctx);
  checkOutcome(r, w, ctx);
  return r;
}

async function load(source) {
  if (/^https?:\/\//.test(source)) {
    const res = await fetch(source, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { text: await res.text() };
  }
  return { text: readFileSync(source, "utf8") };
}

async function main(sources) {
  if (sources.length === 0) {
    process.stderr.write("usage: node scripts/check-world.mjs <file-or-url> [...]\n");
    process.exit(2);
  }
  let failed = 0;
  for (const source of sources) {
    try {
      const { text } = await load(source);
      const r = checkWorld(JSON.parse(text));
      const size = `${(text.length / 1024).toFixed(1)} KB`;
      const status = r.errors.length ? `FAIL (${r.errors.length} errors)` : "ok";
      process.stdout.write(`${status} ${source} ${size}${r.warnings.length ? `, ${r.warnings.length} warnings` : ""}\n`);
      for (const e of r.errors) process.stdout.write(`  error   ${e}\n`);
      for (const e of r.warnings) process.stdout.write(`  warning ${e}\n`);
      if (r.errors.length) failed += 1;
    } catch (err) {
      failed += 1;
      process.stdout.write(`FAIL ${source}: ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }
  process.exit(failed ? 1 : 0);
}

await main(process.argv.slice(2));
