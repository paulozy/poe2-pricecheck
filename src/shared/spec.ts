// Turns a parsed item into an editable search spec (stat filters matched to trade stat ids),
// and a spec into a trade2 search query body. Pure: the trade data is passed in.
import type { ModKind, ParsedItem, ParsedMod, SearchSpec, StatFilter } from './types.ts';

export interface StatEntry { id: string; text: string; type: string }

const CATEGORY: Record<string, string> = {
  'Body Armours': 'armour.chest', 'Helmets': 'armour.helmet', 'Gloves': 'armour.gloves',
  'Boots': 'armour.boots', 'Quivers': 'armour.quiver', 'Shields': 'armour.shield',
  'Bucklers': 'armour.buckler', 'Foci': 'armour.focus',
  'Amulets': 'accessory.amulet', 'Rings': 'accessory.ring', 'Belts': 'accessory.belt',
  'Jewels': 'jewel',
  'Claws': 'weapon.claw', 'Daggers': 'weapon.dagger', 'One Hand Swords': 'weapon.onesword',
  'One Hand Axes': 'weapon.oneaxe', 'One Hand Maces': 'weapon.onemace', 'Spears': 'weapon.spear',
  'Flails': 'weapon.flail', 'Two Hand Swords': 'weapon.twosword', 'Two Hand Axes': 'weapon.twoaxe',
  'Two Hand Maces': 'weapon.twomace', 'Quarterstaves': 'weapon.warstaff', 'Talismans': 'weapon.talisman',
  'Bows': 'weapon.bow', 'Crossbows': 'weapon.crossbow', 'Wands': 'weapon.wand',
  'Sceptres': 'weapon.sceptre', 'Staves': 'weapon.staff', 'Fishing Rods': 'weapon.rod', 'Traps': 'weapon.trap',
  'Life Flasks': 'flask.life', 'Mana Flasks': 'flask.mana', 'Charms': 'flask.charm',
  'Skill Gems': 'gem.activegem', 'Support Gems': 'gem.supportgem', 'Meta Gems': 'gem.metagem',
  'Waystones': 'map.waystone', 'Tablet': 'map.tablet', 'Relics': 'sanctum.relic',
  'Omen': 'currency.omen', 'Omens': 'currency.omen',
};

const ELEMENTAL_RES = /^[+-]?\d+(?:\.\d+)?% to (Fire|Cold|Lightning) Resistance$/;
const ALL_ELE_RES = /^[+-]?\d+(?:\.\d+)?% to all Elemental Resistances$/;
const PSEUDO_TOTAL_ELE = 'pseudo.pseudo_total_elemental_resistance';
// Mods that only feed the item's own defence numbers: searched through the total instead (equipment filter).
const LOCAL_DEFENCE = /(to (maximum Energy Shield|Armour|Evasion Rating)|increased (Armour|Evasion Rating|Energy Shield)( and (Evasion|Energy Shield))?|increased Armour, Evasion and Energy Shield)( \(\d+ \+ \d+\))?$/;
const DEFENCES: [keyof ParsedItem, string, string][] = [
  ['energyShield', 'es', 'Energy Shield'], ['armour', 'ar', 'Armour'], ['evasion', 'ev', 'Evasion Rating']];

export class StatIndex {
  private byKey = new Map<string, StatEntry[]>();

  constructor(entries: StatEntry[]) {
    for (const e of entries) {
      const key = e.type + '|' + normTemplate(e.text);
      const list = this.byKey.get(key);
      if (list) list.push(e); else this.byKey.set(key, [e]);
    }
  }

  /** Stat ids for a mod line (already value-stripped template), preferring "(Local)" on weapons/armour. */
  lookup(kind: ModKind, template: string, local: boolean): string[] {
    const types = kind === 'explicit' ? ['explicit'] : [kind, 'explicit'];
    for (const t of types) {
      const localHit = this.byKey.get(t + '|' + template + ' (Local)');
      if (local && localHit) return localHit.map(e => e.id);
      const hit = this.byKey.get(t + '|' + template);
      if (hit) return hit.map(e => e.id);
      if (localHit) return localHit.map(e => e.id);
    }
    return [];
  }
}

/** "+45 to maximum Life" / "+#% to Fire Resistance" → "# to maximum Life" / "#% to Fire Resistance". */
export function normTemplate(text: string): string {
  return text
    .replace(/[+-]?\d+(?:\.\d+)?/g, '#')
    .replace(/[+-]#/g, '#')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function categoryFor(itemClass: string): string | null {
  return CATEGORY[itemClass] ?? null;
}

interface Matched { ids: string[]; value: number | null; label: string; kind: ModKind; tier?: number }

function matchMods(mods: ParsedMod[], index: StatIndex, local: boolean): Matched[] {
  const out: Matched[] = [];
  for (let i = 0; i < mods.length; i++) {
    const m = mods[i];
    let ids = index.lookup(m.kind, normTemplate(m.text), local);
    let value = modValue(m);
    let label = m.text;

    // increased ↔ reduced, more ↔ less: trade lists one direction, with negative values for the other.
    if (ids.length === 0 && /\b(reduced|less)\b/.test(m.text)) {
      const flipped = m.text.replace(/\breduced\b/, 'increased').replace(/\bless\b/, 'more');
      ids = index.lookup(m.kind, normTemplate(flipped), local);
      if (ids.length && value !== null) value = -value;
    }
    // Stats that the game prints on two lines.
    if (ids.length === 0 && i + 1 < mods.length && mods[i + 1].kind === m.kind) {
      const joined = m.text + '\n' + mods[i + 1].text;
      const joinedIds = index.lookup(m.kind, normTemplate(joined), local);
      if (joinedIds.length) {
        ids = joinedIds;
        label = m.text + ' / ' + mods[i + 1].text;
        value = modValue({ ...m, values: [...m.values, ...mods[i + 1].values] });
        i++;
      }
    }
    out.push({ ids, value, label, kind: m.kind, tier: m.tier });
  }
  return out;
}

const GOOD_TIER = 3;

/**
 * Two mods that roll the same stat (e.g. "66% increased Energy Shield" from one prefix and "37%" from a
 * hybrid one) are summed on the trade site, so they become a single filter with the total.
 */
function mergeSameStat(list: Matched[]): Matched[] {
  const out: Matched[] = [];
  const byKey = new Map<string, { m: Matched; parts: number[] }>();
  for (const m of list) {
    const key = m.ids.length && m.value !== null ? m.kind + '|' + m.ids.join(',') : null;
    const prev = key ? byKey.get(key) : undefined;
    if (!prev || prev.m.value === null || m.value === null) {
      const copy = { ...m };
      out.push(copy);
      if (key) byKey.set(key, { m: copy, parts: [m.value!] });
      continue;
    }
    prev.parts.push(m.value);
    const total = prev.parts.reduce((a, b) => a + b, 0);
    prev.m.value = total;
    prev.m.tier = Math.min(prev.m.tier ?? Infinity, m.tier ?? Infinity);
    if (!Number.isFinite(prev.m.tier)) prev.m.tier = undefined;
    prev.m.label = m.label.replace(/\d+(?:\.\d+)?/, String(total)) + ` (${prev.parts.join(' + ')})`;
  }
  return out;
}

function modValue(m: ParsedMod): number | null {
  if (m.values.length === 0) return null;
  // "Adds 10 to 20 X Damage": trade filters on the average.
  if (/^Adds /.test(m.text) && m.values.length >= 2) return (m.values[0] + m.values[1]) / 2;
  return m.values[0];
}

/** Default min: 90% of the rolled value, rounded down (keeps decimals for small values). */
export function defaultMin(value: number | null): number | null {
  if (value === null || value <= 0) return null;
  const v = value * 0.9;
  return v >= 10 ? Math.floor(v) : Math.floor(v * 10) / 10;
}

export function buildSpec(item: ParsedItem, index: StatIndex, league: string, knownTypes: string[]): SearchSpec {
  const category = categoryFor(item.itemClass);
  const local = category !== null && (category.startsWith('weapon') || category.startsWith('armour'));
  const unique = item.rarity === 'Unique';
  const gem = item.rarity === 'Gem';
  const matched = mergeSameStat(matchMods(item.mods, index, local));
  // Advanced copy tells each mod's tier (1 = best). When we have it, only good tiers start checked,
  // so the first search isn't so strict that nothing matches.
  const hasTiers = matched.some(m => m.tier !== undefined);

  const stats: StatFilter[] = [];
  const isArmour = category?.startsWith('armour') ?? false;
  if (isArmour && !unique) {
    for (const [field, id, name] of DEFENCES) {
      const v = item[field] as number | undefined;
      if (v) stats.push({ ids: ['equip.' + id], label: `${v} ${name} (total)`, kind: 'property', value: v, min: defaultMin(v), enabled: true });
    }
  }
  let eleTotal = 0;
  for (const m of matched) {
    const isEleRes = ELEMENTAL_RES.test(m.label) || ALL_ELE_RES.test(m.label);
    if (isEleRes && m.value !== null) eleTotal += ALL_ELE_RES.test(m.label) ? m.value * 3 : m.value;
    const goodTier = !hasTiers || (m.tier !== undefined && m.tier <= GOOD_TIER);
    const coveredByTotal = isArmour && LOCAL_DEFENCE.test(m.label);
    const enabledByDefault = !unique && !isEleRes && !coveredByTotal && goodTier && m.ids.length > 0 && m.value !== null && m.value > 0
      && (m.kind === 'explicit' || m.kind === 'fractured' || m.kind === 'desecrated');
    stats.push({
      ids: m.ids, label: m.label, kind: m.kind, value: m.value,
      min: defaultMin(m.value), enabled: enabledByDefault,
    });
  }
  if (eleTotal > 0) {
    stats.splice(stats.filter(st => st.kind === 'property').length, 0, {
      ids: [PSEUDO_TOTAL_ELE], label: `+${eleTotal}% total Elemental Resistance`, kind: 'pseudo',
      value: eleTotal, min: defaultMin(eleTotal), enabled: !unique,
    });
  }

  let type: string | null = item.baseType || null;
  if (item.rarity === 'Magic') type = magicBase(item.name, knownTypes) ?? type;
  const useType = !(item.rarity === 'Rare' || (item.rarity === 'Magic' && category !== null)) || unique || gem;

  return {
    league,
    itemClass: item.itemClass,
    category,
    rarity: unique ? 'unique' : (gem || !category ? null : 'nonunique'),
    name: unique && !item.unidentified ? item.name : null,
    type,
    useType,
    itemLevelMin: item.rarity === 'Normal' && item.itemLevel ? item.itemLevel : null,
    gemLevelMin: gem ? item.gemLevel ?? null : null,
    qualityMin: gem && item.quality ? item.quality : null,
    waystoneTier: item.waystoneTier ?? null,
    corrupted: null,
    stats,
  };
}

/** Magic item names wrap the base in affixes ("Hale Sapphire Ring of the Kiln"): find the longest known base in it. */
export function magicBase(name: string, knownTypes: string[]): string | null {
  let best: string | null = null;
  for (const t of knownTypes) {
    if (name.includes(t) && (!best || t.length > best.length)) best = t;
  }
  return best;
}

/** Trade2 search body for a spec. */
export function buildQuery(spec: SearchSpec): unknown {
  const and: { id: string; value?: { min: number } }[] = [];
  const groups: unknown[] = [];
  const equipment: Record<string, { min: number }> = {};
  for (const s of spec.stats) {
    if (!s.enabled || s.ids.length === 0) continue;
    if (s.ids[0].startsWith('equip.')) {
      if (s.min !== null) equipment[s.ids[0].slice(6)] = { min: s.min };
      continue;
    }
    const value = s.min !== null ? { min: s.min } : undefined;
    if (s.ids.length === 1) and.push({ id: s.ids[0], ...(value ? { value } : {}) });
    else groups.push({ type: 'count', value: { min: 1 }, filters: s.ids.map(id => ({ id, ...(value ? { value } : {}) })) });
  }

  const typeFilters: Record<string, unknown> = {};
  if (spec.category && !spec.useType) typeFilters.category = { option: spec.category };
  if (spec.rarity) typeFilters.rarity = { option: spec.rarity };
  if (spec.itemLevelMin) typeFilters.ilvl = { min: spec.itemLevelMin };
  if (spec.qualityMin) typeFilters.quality = { min: spec.qualityMin };

  const misc: Record<string, unknown> = {};
  if (spec.gemLevelMin) misc.gem_level = { min: spec.gemLevelMin };
  if (spec.corrupted !== null) misc.corrupted = { option: spec.corrupted ? 'true' : 'false' };

  const filters: Record<string, unknown> = {};
  if (Object.keys(typeFilters).length) filters.type_filters = { filters: typeFilters };
  if (Object.keys(misc).length) filters.misc_filters = { filters: misc };
  if (Object.keys(equipment).length) filters.equipment_filters = { filters: equipment };
  if (spec.waystoneTier) filters.map_filters = { filters: { map_tier: { min: spec.waystoneTier, max: spec.waystoneTier } } };

  const query: Record<string, unknown> = {
    status: { option: 'online' },
    stats: [{ type: 'and', filters: and }, ...groups],
    filters,
  };
  if (spec.name) query.name = spec.name;
  if (spec.type && (spec.useType || spec.name)) query.type = spec.type;
  return { query, sort: { price: 'asc' } };
}
