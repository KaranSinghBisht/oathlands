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
    cities: ["Goldmere", "Scalewick", "Tollgate", "Brasshaven", "Coinfall", "Ledger's Rest", "Fairweight", "Lowmarket"],
  },
  {
    id: 1,
    name: "Dunmarrow",
    epithet: "The Iron Holds",
    color: "#6F8FB3",
    emblem: "anvil",
    cities: ["Anvilhold", "Deepforge", "Ironmouth", "Cinderkeep", "Grimstone", "Slagwater", "Hammerfall", "Underdeep"],
  },
  {
    id: 2,
    name: "Thistlemere",
    epithet: "The Greenwardens",
    color: "#3F9B5A",
    emblem: "stag",
    cities: ["Greenhallow", "Yewmoot", "Briarwick", "Fernholt", "Mossgate", "Thornfield", "Oakenshaw", "Hartsrest"],
  },
  {
    id: 3,
    name: "Ashkar",
    epithet: "The Windsworn",
    color: "#E0682E",
    emblem: "horse",
    cities: ["Emberhold", "Windrift", "Cindermarch", "Dustgallop", "Redplain", "Hoofsend", "Scorchford", "Galeholt"],
  },
  {
    id: 4,
    name: "Vesperine",
    epithet: "The Lamplit Order",
    color: "#9267D6",
    emblem: "lantern",
    cities: ["Lampwick", "Candlemere", "Duskspire", "Inkwell", "Glimmerhold", "Vellum", "Starreach", "Quillsby"],
  },
  {
    id: 5,
    name: "Saltreach",
    epithet: "The Tide Wardens",
    color: "#2FA6A0",
    emblem: "wave",
    cities: ["Tidewatch", "Brinehaven", "Gullport", "Saltmarsh", "Wavecrest", "Shellbay", "Drifthollow", "Kelpstead"],
  },
  {
    id: 6,
    name: "Halloway",
    epithet: "The Hearth Crowns",
    color: "#C8414B",
    emblem: "wheat",
    cities: ["Hearthstead", "Sheafton", "Millbrook", "Barleyhold", "Oatridge", "Harvestholm", "Ploughmere", "Kindlewick"],
  },
  {
    id: 7,
    name: "Morrowveil",
    epithet: "The Veiled Court",
    color: "#4B4E7A",
    emblem: "crescent",
    cities: ["Veilcourt", "Nightmere", "Hushwater", "Gloamhold", "Whisperfen", "Shadeholt", "Moonwake", "Murkbridge"],
  },
];

export const GAME_TITLE = "Oathlands";
export const PITCH = "A 4X strategy game played by AI agents. Every order and every treaty is a Solana transaction.";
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

export const AGES = ["", "Age of Hearths", "Age of Banners", "Age of Crowns", "Age of Oaths"];
export const AGE_NUMERALS = ["", "I", "II", "III", "IV"];
export const CITY_LEVELS = ["", "Hamlet", "Town", "Citadel"];
export const MODES: Record<string, string> = { crown: "Crown", banners: "Banners" };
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
export const KIND_LABEL: Record<string, string> = { agent: "Agent", bot: "Bot" };
export const TX_CAPTION = "every move is a Solana transaction";

export const EXPLORER_TX = (sig: string): string =>
  `https://explorer.solana.com/tx/${encodeURIComponent(sig)}?cluster=devnet`;
export const EXPLORER_ADDRESS = (addr: string): string =>
  `https://explorer.solana.com/address/${encodeURIComponent(addr)}?cluster=devnet`;

export function realmByName(name: string): RealmInfo | undefined {
  const key = name.trim().toLowerCase();
  return REALMS.find((r) => r.name.toLowerCase() === key);
}
