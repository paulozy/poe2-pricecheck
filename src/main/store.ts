// Config, history and trade-data cache, kept as JSON files in Electron's userData folder.
import { app } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getJsonData } from './trade.ts';
import { DEFAULT_HOTKEYS, hotkeyProblem } from '../shared/hotkey.ts';
import type { CurrencyInfo, HistoryEntry } from '../shared/types.ts';
import type { StatEntry } from '../shared/spec.ts';

const dir = () => app.getPath('userData');
const HISTORY_MAX = 30;
const DATA_TTL_MS = 24 * 60 * 60 * 1000;

function readJson<T>(name: string, fallback: T): T {
  try { return JSON.parse(readFileSync(join(dir(), name), 'utf8')) as T; } catch { return fallback; }
}
function writeJson(name: string, value: unknown): void {
  mkdirSync(dir(), { recursive: true });
  writeFileSync(join(dir(), name), JSON.stringify(value, null, 2));
}

export interface Config { league: string | null; hotkey: string; radarHotkey: string; radarExe: string | null; radarAutoStart: boolean }
export const config: Config = { league: null, hotkey: DEFAULT_HOTKEYS.price, radarHotkey: DEFAULT_HOTKEYS.radar, radarExe: null, radarAutoStart: false };
export function loadConfig(): void {
  Object.assign(config, readJson<Partial<Config>>('config.json', {}));
  if (hotkeyProblem(config.hotkey)) config.hotkey = DEFAULT_HOTKEYS.price;
  if (hotkeyProblem(config.radarHotkey)) config.radarHotkey = DEFAULT_HOTKEYS.radar;
  // The price check may already sit on the radar's default (saved before the radar had a hotkey).
  if (config.radarHotkey === config.hotkey) {
    config.radarHotkey = config.hotkey === DEFAULT_HOTKEYS.radar ? DEFAULT_HOTKEYS.price : DEFAULT_HOTKEYS.radar;
  }
}
export function saveConfig(): void { writeJson('config.json', config); }

let history: HistoryEntry[] = [];
export function loadHistory(): void { history = readJson<HistoryEntry[]>('history.json', []); }
export function getHistory(): HistoryEntry[] { return history; }
export function addHistory(e: HistoryEntry): void {
  history = [e, ...history].slice(0, HISTORY_MAX);
  writeJson('history.json', history);
}
export function clearHistory(): void { history = []; writeJson('history.json', history); }

// Item art by "u:<unique name>" / "b:<base type>", learned from trade listings (no API lists base art).
let icons: Record<string, string> | null = null;
export function iconKey(rarity: string, name: string, baseType: string): string {
  return rarity === 'Unique' ? 'u:' + name : 'b:' + baseType;
}
export function getIcon(key: string): string | undefined {
  icons ??= readJson<Record<string, string>>('icons.json', {});
  return icons[key];
}
export function rememberIcons(entries: [string, string][]): void {
  icons ??= readJson<Record<string, string>>('icons.json', {});
  let changed = false;
  for (const [k, v] of entries) if (v && icons[k] !== v) { icons[k] = v; changed = true; }
  if (changed) writeJson('icons.json', icons);
}

export interface TradeData { stats: StatEntry[]; types: string[]; leagues: string[]; currency: CurrencyInfo; currencyAt?: number }

/** Stat list, base types and leagues from the trade API (currency icons come from loadCurrency), cached for a day (stale cache used if offline). */
export async function loadTradeData(): Promise<TradeData> {
  const cached = readJson<{ at: number; data: TradeData } | null>('trade-data.json', null);
  const fresh = cached && Date.now() - cached.at < DATA_TTL_MS;
  if (fresh) return { ...cached.data, currency: cached.data.currency ?? {} };
  try {
    // One at a time: these share a small rate limit.
    const stats = await getJsonData('stats');
    const items = await getJsonData('items');
    const leagues = await getJsonData('leagues');
    const data: TradeData = {
      stats: stats.result.flatMap((g: any) => g.entries.map((e: any) => ({ id: e.id, text: e.text, type: e.type }))),
      types: [...new Set<string>(items.result.flatMap((g: any) => g.entries.map((e: any) => e.type)))],
      leagues: leagues.result.filter((l: any) => l.realm === 'poe2').map((l: any) => l.id),
      currency: cached?.data.currency ?? {}, currencyAt: cached?.data.currencyAt,
    };
    writeJson('trade-data.json', { at: Date.now(), data });
    return data;
  } catch (err) {
    console.log('[data] usando dados do trade em cache:', (err as Error).message);
    if (cached) return { ...cached.data, currency: cached.data.currency ?? {} };
    throw err;
  }
}

export const currencyIsFresh = (data: TradeData) => Date.now() - (data.currencyAt ?? 0) < DATA_TTL_MS;

/** Currency names and icons. Separate from loadTradeData so price checks don't wait for them. */
export async function loadCurrency(data: TradeData): Promise<void> {
  const statics = await getJsonData('static');
  const currency: CurrencyInfo = {};
  for (const g of statics.result) for (const e of g.entries) {
    if (e.image) currency[e.id] = { name: e.text, image: 'https://www.pathofexile.com' + e.image };
  }
  data.currency = currency;
  data.currencyAt = Date.now();
  const cached = readJson<{ at: number; data: TradeData } | null>('trade-data.json', null);
  writeJson('trade-data.json', { at: cached?.at ?? Date.now(), data });
}

/** Current challenge league (softcore) when the user hasn't picked one. */
export function defaultLeague(leagues: string[]): string {
  return leagues.find(l => !/^(Standard|Hardcore)$/.test(l) && !l.startsWith('HC ') && !/Early Access/.test(l))
    ?? leagues[0] ?? 'Standard';
}
