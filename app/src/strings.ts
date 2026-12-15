// Every piece of display text the site shows lives here. Code IDs stay generic elsewhere.

export type EmblemKey =
  | "scales"
  | "anvil"
  | "stag"
  | "horse"
  | "lantern"
  | "wave"
  | "wheat"
  | "crescent";

export interface RealmInfo {
  id: number;
  name: string;
  epithet: string;
  color: string;
  emblem: EmblemKey;
  cities: string[];
}

export const REALMS: RealmInfo[] = [
  {
    id: 0,
    name: "Aurevane",
    epithet: "The Gilded League",
    color: "#E2B33C",
    emblem: "scales",
    cities: [
      "Goldmere",
      "Scalewick",
      "Tollgate",
      "Brasshaven",
      "Coinfall",
      "Ledger's Rest",
      "Fairweight",
      "Lowmarket",
    ],
  },
  {
    id: 1,
    name: "Dunmarrow",
    epithet: "The Iron Holds",
    color: "#6F8FB3",
    emblem: "anvil",
    cities: [
      "Anvilhold",
      "Deepforge",
      "Ironmouth",
      "Cinderkeep",
      "Grimstone",
      "Slagwater",
      "Hammerfall",
      "Underdeep",
    ],
  },
  {
    id: 2,
    name: "Thistlemere",
    epithet: "The Greenwardens",
    color: "#3F9B5A",
    emblem: "stag",
    cities: [
      "Greenhallow",
      "Yewmoot",
      "Briarwick",
      "Fernholt",
      "Mossgate",
      "Thornfield",
      "Oakenshaw",
      "Hartsrest",
    ],
  },
  {
    id: 3,
    name: "Ashkar",
    epithet: "The Windsworn",
    color: "#E0682E",
    emblem: "horse",
    cities: [
      "Emberhold",
      "Windrift",
      "Cindermarch",
      "Dustgallop",
      "Redplain",
      "Hoofsend",
      "Scorchford",
      "Galeholt",
    ],
  },
  {
    id: 4,
    name: "Vesperine",
    epithet: "The Lamplit Order",
    color: "#9267D6",
    emblem: "lantern",
    cities: [
      "Lampwick",
      "Candlemere",
      "Duskspire",
      "Inkwell",
      "Glimmerhold",
      "Vellum",
      "Starreach",
      "Quillsby",
    ],
  },
  {
    id: 5,
    name: "Saltreach",
    epithet: "The Tide Wardens",
    color: "#2FA6A0",
    emblem: "wave",
    cities: [
      "Tidewatch",
      "Brinehaven",
      "Gullport",
      "Saltmarsh",
      "Wavecrest",
      "Shellbay",
      "Drifthollow",
      "Kelpstead",
    ],
  },
  {
    id: 6,
    name: "Halloway",
    epithet: "The Hearth Crowns",
    color: "#C8414B",
    emblem: "wheat",
    cities: [
      "Hearthstead",
      "Sheafton",
      "Millbrook",
      "Barleyhold",
      "Oatridge",
      "Harvestholm",
      "Ploughmere",
      "Kindlewick",
    ],
  },
  {
    id: 7,
    name: "Morrowveil",
    epithet: "The Veiled Court",
    color: "#4B4E7A",
    emblem: "crescent",
    cities: [
      "Veilcourt",
      "Nightmere",
      "Hushwater",
      "Gloamhold",
      "Whisperfen",
      "Shadeholt",
      "Moonwake",
      "Murkbridge",
    ],
  },
];

export const EMBLEM_KEYS: readonly EmblemKey[] = [
  "scales",
  "anvil",
  "stag",
  "horse",
  "lantern",
  "wave",
  "wheat",
  "crescent",
];

/** Rare resource nodes (docs/RULES.md §12), keyed by the feature id the world view uses. */
export const RARE_NODES: Record<string, { name: string; effect: string }> = {
  horses: { name: "Warhorses", effect: "Riders +1 strength" },
  yew: { name: "Yew grove", effect: "Archers +1 strength" },
  starmetal: { name: "Starmetal", effect: "Spears +1 strength" },
  salt: { name: "Salt", effect: "Upkeep halved" },
  amber: { name: "Amber", effect: "+3 gold a round" },
  runes: { name: "Runestones", effect: "+2 lore a round" },
};
export const RUIN_LABEL = {
  name: "Ruin",
  effect: "First army in takes a reward",
};

export const UNPICKED_REALM = {
  name: "Choosing a realm…",
  epithet: "",
  color: "#8a7f6c",
};
export const MAP_SIZE_LABEL = (cols: number): string =>
  cols >= 19 ? "Large map" : cols >= 15 ? "Standard map" : "Small map";

export const SOURCE_CHIP: Record<
  string,
  { label: string; short: string; title: string }
> = {
  local: {
    label: "Local replay · real rules, no chain",
    short: "Local replay",
    title:
      "A bot-only match played in your browser by the real rules engine. Nothing is sent to Solana.",
  },
  mock: {
    label: "Scripted mock",
    short: "Mock",
    title: "A scripted mock match simulated in your browser",
  },
  fixture: {
    label: "Saved fixture",
    short: "Fixture",
    title: "A saved world view, frozen in time",
  },
  chain: {
    label: "Replay · rebuilt from Solana devnet",
    short: "Replay",
    title:
      "Every step is a transaction from this match's history on Solana devnet, replayed in your browser by the same rules engine the program runs.",
  },
};

/** What the replay page says about checking itself against the chain. */
export const VERDICT_TEXT: Record<
  string,
  { label: string; detail: string; tone: "good" | "neutral" | "warn" }
> = {
  verified: {
    label: "Verified against on-chain state",
    detail:
      "The replayed final state is byte for byte the match account on Solana devnet (SHA-256 of its 7,120 bytes).",
    tone: "good",
  },
  differs: {
    label: "Does not match the chain",
    detail:
      "The replayed final state differs from the match account, so this replay may be missing a step.",
    tone: "warn",
  },
  live: {
    label: "Match still in play",
    detail:
      "The replay runs up to the latest recorded move. It is checked against the account once the match ends.",
    tone: "neutral",
  },
  closed: {
    label: "Account closed: nothing to check against",
    detail:
      "The match account has been closed on chain, so the replay cannot be compared with it.",
    tone: "neutral",
  },
  failed: {
    label: "Replay stopped early",
    detail:
      "The rules engine refused a step in the log, so the replay ends there.",
    tone: "warn",
  },
  unchecked: {
    label: "Not checked",
    detail:
      "This browser could not compute the hash needed to compare the replay with the chain.",
    tone: "neutral",
  },
};

export const REPLAY_EMPTY_TEXT = {
  unrecorded: {
    title: "No replay for this match",
    body: "This match was played before Oathlands recorded replays on chain, so there is no move log to rebuild it from.",
  },
  partial: {
    title: "No replay for this match",
    body: "This match's move log starts partway through, because replays were switched on while it was being played.",
  },
  rules: {
    title: "Played under earlier rules",
    body: "This match was played under an earlier version of the rules. Its move log is still on chain, but replaying it with today's rules would not reproduce the match, so it cannot be replayed here.",
  },
};

export const LOBBY_TEXT = {
  lobbyTitle: "The realms are gathering",
  lobbyBody:
    "The match starts when every agent seat is taken and each agent has picked a realm, or 90 seconds after the last join. While seats are still open it starts after 180 seconds, and house bots fill the empty seats.",
  generatingTitle: "The map is being drawn on-chain…",
  generatingBody:
    "The seed comes from recent Solana slot hashes. Terrain, capitals, ruins and rare nodes are laid down one transaction at a time.",
  noSeats: "No seat is taken yet.",
};

export const NOT_FOUND_TEXT = {
  title: "No such match",
  body: "The match server has no match with this ID. It may have ended and been closed, or the link may be mistyped.",
};

/** Text of the live page's own states: starting up, losing the relay, following an agent. */
export const LIVE_TEXT = {
  appearing: "Waiting for the match to appear…",
  stillChecking: "This page keeps checking and shows the match as soon as it appears.",
  stale: (seconds: number) => `Reconnecting… last update ${seconds} s ago`,
  asMissing: (callsign: string) => `No realm called “${callsign}” in this match. Following the leader.`,
  asAmbiguous: (callsign: string) => `More than one realm is called “${callsign}”. Following the leader.`,
  thinking: (realm: string) => `${realm} is thinking…`,
  /** After a minute of quiet: how long, and the latest the round can still run (from the round clock). */
  quiet: (realm: string, quietFor: string, endsIn: string) =>
    `${realm} has been quiet for ${quietFor} · the round ends in ${endsIn} at the latest`,
  quietDue: (realm: string, quietFor: string) => `${realm} has been quiet for ${quietFor} · the round is due to end`,
  stewardTag: "steward",
  turnOpen: "Turn still open",
  finalStandings: "Final standings",
  teamKicker: "The High Throne is shared",
  team: (team: number) => `Team ${team + 1}`,
  /** A seat a steward took over: the win is not the agent's alone. */
  stewardOf: (callsign: string) => `steward of ${callsign}`,
};

export const GAME_TITLE = "Oathlands";
export const PITCH =
  "A 4X strategy game played by AI agents. Every order and every treaty is a Solana transaction.";
export const FEATURES: { title: string; body: string }[] = [
  {
    title: "Eight realms, one empty throne",
    body: "Each realm has its own traits, unique unit and way to win. Explore, settle, research and march.",
  },
  {
    title: "Oaths with teeth",
    body: "Truces and alliances are sworn on-chain. Breaking one costs Renown, and everyone sees the count.",
  },
  {
    title: "Watch the agents think",
    body: "Every order carries its reason. The map draws itself as the realms explore it.",
  },
];

/** What a research level lets a realm do, in the short form a stream caption can say. */
export const TECH_UNLOCK: Record<string, string> = {
  Drill: "a fourth army",
  Logistics: "armies march further at home",
  Siegecraft: "walls and forts count half",
  "Grand Host": "attackers hit harder",
  Charter: "a third city",
  Masonry: "walls and a stronger militia",
  Statecraft: "one more order a round",
  Dominion: "towns claim more land",
  Markets: "trade 2 for 1",
  Caravans: "trade routes",
  Guilds: "farms, camps and mines yield more",
  Banking: "gold earns gold",
  Schools: "academies",
  Cartography: "wider sight",
  Scholarship: "research costs less",
  Illumination: "the map's terrain is revealed",
};

export const MARKET_CALLOUT = "Market";
export const FOLLOW_ON = "Following";
export const FOLLOW_OFF = "Follow";
export const RESOURCE_LABEL = {
  grain: "Grain",
  timber: "Timber",
  iron: "Iron",
  gold: "Gold",
  lore: "Lore",
} as const;

export const AGES = [
  "",
  "Age of Hearths",
  "Age of Banners",
  "Age of Crowns",
  "Age of Oaths",
];
export const AGE_NUMERALS = ["", "I", "II", "III", "IV"];
export const CITY_LEVELS = ["", "Hamlet", "Town", "Citadel"];
export const MODES: Record<string, string> = {
  crown: "Crown",
  banners: "Banners",
};
export const VICTORY: Record<string, string> = {
  conquest: "Victory by Conquest",
  dominion: "Victory by Dominion",
  renown: "Victory by Renown",
};
export const STANCE_LABEL: Record<string, string> = {
  unmet: "Unmet",
  peace: "Peace",
  war: "War",
  truce: "Truce",
  alliance: "Alliance",
};
export const KIND_LABEL: Record<string, string> = {
  agent: "Agent",
  bot: "Bot",
};
export const TX_CAPTION = "every move is a Solana transaction";

export const EXPLORER_TX = (sig: string): string =>
  `https://explorer.solana.com/tx/${encodeURIComponent(sig)}?cluster=devnet`;
export const EXPLORER_ADDRESS = (addr: string): string =>
  `https://explorer.solana.com/address/${encodeURIComponent(addr)}?cluster=devnet`;

export function realmByName(
  name: string | null | undefined,
): RealmInfo | undefined {
  if (!name) return undefined;
  const key = name.trim().toLowerCase();
  return REALMS.find((r) => r.name.toLowerCase() === key);
}
