// Parses the text PoE2 puts on the clipboard for Ctrl+C / Ctrl+Alt+C (advanced) on an item.
import type { ModKind, ParsedItem, ParsedMod } from './types.ts';

const SEPARATOR = /^-{8,}$/;
const SUFFIX_KIND = /\s*\((implicit|enchant|rune|crafted|fractured|desecrated)\)\s*$/i;
// Advanced-copy roll ranges right after a value: "+45(40-49)", "12(10-15)%", "(-10--5)".
const RANGE = /\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g;
const NUMBER = /[+-]?\d+(?:\.\d+)?/g;

export function isItemText(text: string): boolean {
  return /^Item Class: /m.test(text) && /^Rarity: /m.test(text);
}

export function parseItem(raw: string): ParsedItem | null {
  const text = raw.replace(/\r\n/g, '\n').trim();
  if (!isItemText(text)) return null;

  const sections: string[][] = [[]];
  for (const line of text.split('\n')) {
    if (SEPARATOR.test(line.trim())) sections.push([]);
    else sections[sections.length - 1].push(line.trim());
  }

  const head = sections[0];
  const itemClass = valueOf(head, 'Item Class') ?? '';
  const rarity = valueOf(head, 'Rarity') ?? '';
  const nameLines = head.filter(l => !/^(Item Class|Rarity):/.test(l) && l.length > 0);
  const name = nameLines[0] ?? '';
  const baseType = nameLines[1] ?? stripSuperior(name);

  const item: ParsedItem = {
    itemClass, rarity, name, baseType,
    corrupted: false, unidentified: false, mods: [], raw: text,
  };

  const advanced = sections.some(s => s.some(l => /^\{ .* \}$/.test(l)));
  let pastItemLevel = false;

  for (let i = 1; i < sections.length; i++) {
    const sec = sections[i];
    if (sec.length === 0) continue;

    // Single-flag sections.
    if (sec.some(l => l === 'Corrupted')) item.corrupted = true;
    if (sec.some(l => l === 'Unidentified')) item.unidentified = true;
    if (sec[0].startsWith('Requires') || sec[0].startsWith('Requirements')) continue;
    if (sec[0].startsWith('Note:')) continue;

    let consumedAsProps = false;
    for (const line of sec) {
      const kv = /^([A-Za-z][A-Za-z ']+): (.+)$/.exec(line);
      if (!kv) continue;
      const [, key, val] = kv;
      const n = firstNumber(val);
      switch (key) {
        case 'Item Level': item.itemLevel = n ?? undefined; pastItemLevel = true; consumedAsProps = true; break;
        case 'Quality': item.quality = n ?? undefined; consumedAsProps = true; break;
        case 'Level': if (item.rarity === 'Gem') item.gemLevel = n ?? undefined; consumedAsProps = true; break;
        case 'Waystone Tier': item.waystoneTier = n ?? undefined; consumedAsProps = true; break;
        case 'Stack Size': item.stackSize = n ?? undefined; consumedAsProps = true; break;
        case 'Armour': item.armour = n ?? undefined; consumedAsProps = true; break;
        case 'Evasion Rating': item.evasion = n ?? undefined; consumedAsProps = true; break;
        case 'Energy Shield': item.energyShield = n ?? undefined; consumedAsProps = true; break;
      }
    }
    if (consumedAsProps) continue;
    if (isPropertySection(sec)) continue;

    const mods = advanced ? parseAdvancedSection(sec) : parseSimpleSection(sec, pastItemLevel);
    item.mods.push(...mods);
  }
  return item;
}

function parseAdvancedSection(sec: string[]): ParsedMod[] {
  const out: ParsedMod[] = [];
  let header: { kind: ModKind; affix?: 'prefix' | 'suffix'; tier?: number } | null = null;
  for (const line of sec) {
    const h = /^\{ (.*) \}$/.exec(line);
    if (h) { header = parseHeader(h[1]); continue; }
    const suffix = SUFFIX_KIND.exec(line);
    // Lines that belong to a header, or carry an explicit "(rune)"-style suffix, are mods.
    if (!header && !suffix) continue;
    const mod = makeMod(line, header?.kind ?? 'explicit');
    if (header?.affix) mod.affix = header.affix;
    if (header?.tier !== undefined) mod.tier = header.tier;
    out.push(mod);
  }
  return out;
}

function parseSimpleSection(sec: string[], pastItemLevel: boolean): ParsedMod[] {
  const out: ParsedMod[] = [];
  for (const line of sec) {
    if (SUFFIX_KIND.test(line)) out.push(makeMod(line, 'explicit'));
    else if (pastItemLevel && looksLikeMod(line)) out.push(makeMod(line, 'explicit'));
  }
  return out;
}

function parseHeader(inner: string): { kind: ModKind; affix?: 'prefix' | 'suffix'; tier?: number } {
  const tier = /\((?:Tier|Rank): (\d+)\)/.exec(inner);
  const res: { kind: ModKind; affix?: 'prefix' | 'suffix'; tier?: number } = { kind: 'explicit' };
  if (/^Implicit|Corrupted Implicit/i.test(inner)) res.kind = 'implicit';
  else if (/^Enchant/i.test(inner)) res.kind = 'enchant';
  else if (/^Rune/i.test(inner)) res.kind = 'rune';
  else if (/^(Crafted|Master Crafted)/i.test(inner)) res.kind = 'crafted';
  else if (/^Fractured/i.test(inner)) res.kind = 'fractured';
  else if (/^Desecrated/i.test(inner)) res.kind = 'desecrated';
  if (/Prefix Modifier/i.test(inner)) res.affix = 'prefix';
  if (/Suffix Modifier/i.test(inner)) res.affix = 'suffix';
  if (tier) res.tier = Number(tier[1]);
  return res;
}

function makeMod(line: string, fallbackKind: ModKind): ParsedMod {
  const suffix = SUFFIX_KIND.exec(line);
  const kind = (suffix ? suffix[1].toLowerCase() : fallbackKind) as ModKind;
  const text = line.replace(SUFFIX_KIND, '').replace(RANGE, '').replace(/\s+/g, ' ').trim();
  const values = (text.match(NUMBER) ?? []).map(Number);
  return { text, kind, values };
}

// Flavour text and help text rarely start like a stat line; this only matters for plain Ctrl+C.
function looksLikeMod(line: string): boolean {
  if (line.length === 0 || line.length > 140) return false;
  if (/^(Place into|Right click|Can be used|Shift click|Travel to)/i.test(line)) return false;
  if (/^["“]/.test(line)) return false;
  return /\d/.test(line) || /^(Cannot|Has no|Grants|Gain|Your|You|Allies|Enemies|Minions)/.test(line);
}

function isPropertySection(sec: string[]): boolean {
  return sec.every(l => /^[A-Za-z][A-Za-z ']+: .+$/.test(l) || l.endsWith(':'));
}

function valueOf(lines: string[], key: string): string | undefined {
  const p = key + ': ';
  return lines.find(l => l.startsWith(p))?.slice(p.length).trim();
}

function firstNumber(s: string): number | null {
  const m = /-?\d[\d,]*(?:\.\d+)?/.exec(s);
  return m ? Number(m[0].replace(/,/g, '')) : null;
}

function stripSuperior(name: string): string {
  return name.replace(/^Superior /, '');
}
