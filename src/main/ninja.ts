// poe.ninja PoE2 exchange prices: quick price for currency-like items and currency → exalted conversion.
import { USER_AGENT } from './trade.ts';
import type { QuickPrice } from '../shared/types.ts';

const BASE = 'https://poe.ninja/poe2/api/economy';
const TYPES = ['Currency', 'Runes', 'Fragments', 'Essences', 'Expedition', 'Verisium', 'Breach', 'Ritual',
  'Delirium', 'UncutGems', 'Abyss', 'SoulCores', 'LineageSupportGems', 'Idols'];
const TTL_MS = 15 * 60 * 1000;

interface Row { id: string; name: string; exalted: number }

export class Ninja {
  private byName = new Map<string, Row>();
  private byId = new Map<string, Row>();
  private exPerDivine = 0;
  private exPerChaos = 0;
  private loadedFor = '';
  private loadedAt = 0;
  private loading: Promise<void> | null = null;

  /** poe.ninja league ids match the trade ones ("Standard", "HC <league>", ...). */
  async ensure(league: string): Promise<void> {
    if (this.loadedFor === league && Date.now() - this.loadedAt < TTL_MS) return;
    if (this.loading) return this.loading;
    this.loading = this.load(league).finally(() => { this.loading = null; });
    return this.loading;
  }

  private async load(league: string): Promise<void> {
    const byName = new Map<string, Row>();
    const byId = new Map<string, Row>();
    let exPerDivine = 0, exPerChaos = 0;
    const results = await Promise.allSettled(TYPES.map(t => getJson(
      `${BASE}/exchange/current/overview?league=${encodeURIComponent(league)}&type=${t}`)));
    for (const r of results) {
      if (r.status !== 'fulfilled' || !r.value?.lines) continue;
      const d = r.value;
      const rates = d.core?.rates ?? {};
      // primaryValue is expressed in the "primary" currency (divine); rates = units per primary.
      const exPerPrimary: number = rates.exalted ?? (d.core?.primary === 'exalted' ? 1 : 0);
      if (!exPerPrimary) continue;
      if (d.core?.primary === 'divine') exPerDivine = exPerPrimary;
      if (rates.chaos) exPerChaos = exPerPrimary / rates.chaos;
      const names = new Map<string, string>();
      for (const it of [...(d.items ?? []), ...(d.core?.items ?? [])]) names.set(it.id, it.name);
      for (const line of d.lines) {
        const name = names.get(line.id);
        if (!name || typeof line.primaryValue !== 'number') continue;
        const row = { id: line.id, name, exalted: line.primaryValue * exPerPrimary };
        byName.set(name.toLowerCase(), row);
        byId.set(line.id, row);
      }
    }
    if (exPerDivine) {
      const div = { id: 'divine', name: 'Divine Orb', exalted: exPerDivine };
      byId.set('divine', div); byName.set('divine orb', div);
    }
    byId.set('exalted', { id: 'exalted', name: 'Exalted Orb', exalted: 1 });
    if (byName.size === 0) throw new Error('poe.ninja não retornou preços para essa liga');
    Object.assign(this, { byName, byId, exPerDivine, exPerChaos, loadedFor: league, loadedAt: Date.now() });
  }

  quick(name: string, league: string, stack?: number): QuickPrice | null {
    const row = this.byName.get(name.toLowerCase());
    if (!row) return null;
    return {
      name: row.name, exalted: row.exalted,
      divine: this.exPerDivine ? row.exalted / this.exPerDivine : 0,
      chaos: this.exPerChaos ? row.exalted / this.exPerChaos : 0,
      stack, league, source: 'poe.ninja',
    };
  }

  /** Trade listing currency id ("exalted", "divine", "chaos", "aug"...) → value in exalted. */
  toExalted = (amount: number, currency: string): number | null => {
    const row = this.byId.get(currency);
    return row ? amount * row.exalted : null;
  };

  get divineInExalted(): number { return this.exPerDivine; }
}

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`poe.ninja ${res.status}`);
  return res.json();
}
