// Official PoE2 trade API client with rate limiting that follows the X-Rate-Limit-* headers.
import { buildQuery } from '../shared/spec.ts';
import type { Listing, ListingMod, SearchResult, SearchSpec } from '../shared/types.ts';

const BASE = 'https://www.pathofexile.com';
export const USER_AGENT = 'poe2-pricecheck/0.1 (personal price checker)';

interface Rule { max: number; period: number }

/** One limiter per policy (search / fetch / data), fed by the response headers. */
class Limiter {
  private rules: Rule[] = [{ max: 4, period: 10 }];   // conservative until the first response
  private hits: number[] = [];
  private blockedUntil = 0;
  /** Hits the server last reported per rule (includes requests made from the browser on the same IP). */
  private server: { hits: number; at: number }[] = [];

  update(headers: Headers): void {
    const rules = headers.get('x-rate-limit-ip');
    if (rules) {
      this.rules = rules.split(',').map(r => {
        const [max, period] = r.split(':').map(Number);
        return { max, period };
      });
    }
    // Server-side state. Keep a margin of one request below every limit: the trade site open in a
    // browser counts against the same limits and we only learn about it from these headers.
    const state = headers.get('x-rate-limit-ip-state');
    if (state) {
      const now = Date.now();
      this.server = state.split(',').map((s, i) => {
        const [hits, period, restricted] = s.split(':').map(Number);
        if (restricted > 0) this.block(restricted);
        else if (this.rules[i] && hits >= this.rules[i].max - 1) this.block(period);
        return { hits, at: now };
      });
    }
  }

  block(seconds: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, Date.now() + seconds * 1000);
  }

  /** Milliseconds to wait before the next request is safe (0 = go). */
  waitMs(): number {
    const now = Date.now();
    let wait = Math.max(0, this.blockedUntil - now);
    for (const r of this.rules) {
      const windowStart = now - r.period * 1000;
      const recent = this.hits.filter(t => t > windowStart);
      // Keep one request of headroom in every window.
      if (recent.length >= Math.max(1, r.max - 1)) wait = Math.max(wait, recent[0] + r.period * 1000 - now + 50);
    }
    return wait;
  }

  /** Highest fraction of any window already used (0..1), by our count or the server's. */
  usage(): number {
    const now = Date.now();
    let worst = 0;
    this.rules.forEach((r, i) => {
      const local = this.hits.filter(t => t > now - r.period * 1000).length;
      const s = this.server[i];
      const remote = s && now - s.at < r.period * 1000 ? s.hits : 0;
      worst = Math.max(worst, Math.max(local, remote) / r.max);
    });
    return worst;
  }

  record(): void {
    const now = Date.now();
    this.hits.push(now);
    const longest = Math.max(...this.rules.map(r => r.period)) * 1000;
    this.hits = this.hits.filter(t => t > now - longest);
  }
}

export class RateLimitedError extends Error {
  readonly seconds: number;
  constructor(seconds: number) {
    super(`Limite de consultas do trade atingido. Tente de novo em ${seconds}s.`);
    this.seconds = seconds;
  }
}

const limiters = { search: new Limiter(), fetch: new Limiter(), data: new Limiter() };
/** If waiting would take longer than this, fail fast instead of freezing the popup. */
const MAX_WAIT_MS = 8000;

async function request(policy: keyof typeof limiters, url: string, init: RequestInit = {}, maxWaitMs = MAX_WAIT_MS): Promise<any> {
  const lim = limiters[policy];
  const wait = lim.waitMs();
  if (wait > maxWaitMs) throw new RateLimitedError(Math.ceil(wait / 1000));
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lim.record();

  const res = await fetch(url, {
    ...init,
    headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  lim.update(res.headers);
  if (res.status === 429) {
    const retry = Number(res.headers.get('retry-after') ?? '60');
    lim.block(retry);
    throw new RateLimitedError(retry);
  }
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.error?.message ?? ''; } catch { /* ignore */ }
    throw new Error(`Trade respondeu ${res.status}${detail ? ': ' + detail : ''}`);
  }
  return res.json();
}

export async function getJsonData(path: string): Promise<any> {
  // Runs in the background, so it can sit out a short limit window instead of giving up.
  return request('data', `${BASE}/api/trade2/data/${path}`, {}, 60_000);
}

/** True when a search + fetch can go out right now without waiting on the rate limit. */
export function hasHeadroom(): boolean {
  return limiters.search.waitMs() === 0 && limiters.fetch.waitMs() === 0
    && limiters.search.usage() < 0.5 && limiters.fetch.usage() < 0.5;
}

/** Art for a base type (or unique) taken from any listing of it, online or not. Costs one search + one fetch. */
export async function lookupIcon(league: string, type: string, name: string | null): Promise<string | null> {
  const query: Record<string, unknown> = { status: { option: 'any' }, type };
  if (name) query.name = name;
  const res = await request('search', `${BASE}/api/trade2/search/poe2/${encodeURIComponent(league)}`,
    { method: 'POST', body: JSON.stringify({ query }) });
  const first = res.result?.[0];
  if (!first) return null;
  const data = await request('fetch', `${BASE}/api/trade2/fetch/${first}?query=${res.id}`);
  return data.result?.[0]?.item?.icon ?? null;
}

export function tradeUrl(league: string, queryId: string): string {
  return `${BASE}/trade2/search/poe2/${encodeURIComponent(league)}/${queryId}`;
}

type ToExalted = (amount: number, currency: string) => number | null;

/** Runs a search and fetches the first 10 listings (cheapest first): one search + one fetch request. */
export async function search(spec: SearchSpec, toExalted: ToExalted): Promise<SearchResult & { hashes: string[] }> {
  const body = buildQuery(spec);
  const res = await request('search', `${BASE}/api/trade2/search/poe2/${encodeURIComponent(spec.league)}`,
    { method: 'POST', body: JSON.stringify(body) });
  const hashes: string[] = res.result ?? [];
  const listings = await fetchListings(res.id, hashes.slice(0, 10), toExalted);
  return { queryId: res.id, total: res.total ?? 0, listings, tradeUrl: tradeUrl(spec.league, res.id), hashes };
}

/** Fetches up to 10 listings of an earlier search (one fetch request). */
export async function fetchListings(queryId: string, hashes: string[], toExalted: ToExalted): Promise<Listing[]> {
  const listings: Listing[] = [];
  for (let i = 0; i < hashes.length; i += 10) {
    const batch = hashes.slice(i, i + 10).join(',');
    const data = await request('fetch', `${BASE}/api/trade2/fetch/${batch}?query=${queryId}`);
    for (const r of data.result ?? []) {
      const p = r?.listing?.price;
      if (!p) continue;
      listings.push({
        ...describeItem(r.item ?? {}),
        amount: p.amount, currency: p.currency, exalted: toExalted(p.amount, p.currency),
        account: r.listing.account?.lastCharacterName ?? r.listing.account?.name ?? '?',
        indexed: r.listing.indexed,
      });
    }
  }
  return listings;
}

const MOD_FIELDS: [string, string][] = [
  ['enchantMods', 'enchant'], ['implicitMods', 'implicit'], ['runeMods', 'rune'], ['fracturedMods', 'fractured'],
  ['explicitMods', 'explicit'], ['desecratedMods', 'desecrated'], ['craftedMods', 'crafted'],
];

/** "[Resistances|Lightning Resistance]" → "Lightning Resistance", "[Armour]" → "Armour". */
function stripMarkup(s: string): string {
  return s.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1');
}

/** Pulls what the popup shows about a listed item out of the fetch response. */
function describeItem(item: any): Omit<Listing, 'amount' | 'currency' | 'exalted' | 'account' | 'indexed'> {
  const mods: ListingMod[] = [];
  for (const [field, kind] of MOD_FIELDS) {
    const lines: any[] = item[field] ?? [];
    const hashes: [string, number[] | null][] = item.extended?.hashes?.[kind] ?? [];
    lines.forEach((line, i) => {
      // Two shapes: plain strings (ids via extended.hashes) or objects carrying their own hash/tier/range.
      if (typeof line === 'string') {
        const statIds = hashes.filter(([, idx]) => idx?.includes(i)).map(([id]) => id);
        mods.push({ text: stripMarkup(line), kind, statIds });
        return;
      }
      const statIds = line.hash ? [String(line.hash).replace(/^stat\./, '')] : [];
      const m = line.mods?.[0];
      const mag = m?.magnitudes?.[0];
      mods.push({
        text: stripMarkup(line.description ?? ''), kind, statIds,
        tier: m?.tier, range: mag && mag.min !== mag.max ? `${mag.min}-${mag.max}` : undefined,
      });
    });
  }
  const properties = (item.properties ?? [])
    .filter((p: any) => p.values?.length)
    .map((p: any) => `${stripMarkup(p.name)}: ${p.values.map((v: any) => v[0]).join(', ')}`);
  return {
    icon: item.icon ?? '',
    name: item.name || item.typeLine || '', baseType: item.baseType ?? item.typeLine ?? '',
    rarity: item.rarity ?? item.frameTypeId ?? '', ilvl: item.ilvl, corrupted: !!item.corrupted, properties, mods,
  };
}
