// Shared types between main process and renderer.

export type ModKind = 'implicit' | 'explicit' | 'enchant' | 'rune' | 'crafted' | 'fractured' | 'desecrated';

export interface ParsedMod {
  /** Line as shown in game, without range annotations or "(implicit)"-style suffixes. */
  text: string;
  kind: ModKind;
  /** Numbers rolled on the line (in order). */
  values: number[];
  /** Advanced (Ctrl+Alt+C) header info, when available. */
  affix?: 'prefix' | 'suffix';
  tier?: number;
}

export interface ParsedItem {
  itemClass: string;
  rarity: string;           // Normal | Magic | Rare | Unique | Currency | Gem | ...
  name: string;             // first name line
  baseType: string;         // second name line (rare/unique) or same as name
  itemLevel?: number;
  quality?: number;
  gemLevel?: number;
  waystoneTier?: number;
  stackSize?: number;
  armour?: number;
  evasion?: number;
  energyShield?: number;
  corrupted: boolean;
  unidentified: boolean;
  mods: ParsedMod[];
  raw: string;
}

/** A stat row in the popup: one item mod matched (or not) to a trade stat id. */
export interface StatFilter {
  ids: string[];            // trade stat ids (several = same text, any of them); empty when no match
  label: string;            // text shown in the popup
  kind: ModKind | 'pseudo' | 'property';
  value: number | null;     // the item's value (for display / default min)
  min: number | null;       // editable min used in the search
  enabled: boolean;
}

export interface SearchSpec {
  league: string;
  itemClass: string;
  category: string | null;
  rarity: string | null;    // trade rarity option
  name: string | null;      // unique name
  type: string | null;      // base type
  useType: boolean;
  itemLevelMin: number | null;
  gemLevelMin: number | null;
  qualityMin: number | null;
  waystoneTier: number | null;
  corrupted: boolean | null;
  stats: StatFilter[];
}

/** One mod line of an item listed on the trade site. */
export interface ListingMod {
  text: string;
  kind: string;             // explicit | implicit | rune | enchant | crafted | fractured | desecrated
  statIds: string[];        // trade stat ids this line counts for (to highlight the searched ones)
  tier?: string;            // "P6" / "S5" when the listing exposes it
  range?: string;           // roll range, e.g. "120-139"
}

/** Currency id ("exalted", "divine"...) → display name + icon URL, from the trade static data. */
export type CurrencyInfo = Record<string, { name: string; image: string }>;

export interface Listing {
  icon: string;             // item art URL
  name: string;
  baseType: string;
  rarity: string;
  ilvl?: number;
  corrupted: boolean;
  properties: string[];     // e.g. "Armour: 178"
  mods: ListingMod[];
  amount: number;
  currency: string;
  exalted: number | null;   // normalized via poe.ninja rates (null if unknown currency)
  account: string;
  indexed: string;
}

export interface SearchResult {
  queryId: string;
  total: number;
  listings: Listing[];
  tradeUrl: string;
}

export interface QuickPrice {
  name: string;
  icon?: string;
  exalted: number;
  divine: number;
  chaos: number;
  stack?: number;
  league: string;
  source: 'poe.ninja';
}

export interface HistoryEntry {
  at: string;
  itemName: string;
  icon?: string;
  rarity: string;
  summary: string;          // e.g. "min 3 ex · mediana 5 ex · 120 resultados"
  tradeUrl?: string;
  spec?: SearchSpec;
}

export interface RadarStatus {
  running: boolean;
  inGame: boolean;
  gameRunning: boolean;
  exe: string | null;
  autoStart: boolean;
  message?: string;
}

/** What the main process sends to the popup when the hotkey fires. */
export type PopupPayload =
  | { kind: 'item'; item: ParsedItem; spec: SearchSpec; quick: QuickPrice | null; leagues: string[]; currency: CurrencyInfo; icon?: string }
  | { kind: 'error'; message: string }
  | { kind: 'history' }
  | { kind: 'radar' }
  | { kind: 'settings' };
