import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseItem } from '../src/shared/parser.ts';
import { StatIndex, buildSpec, buildQuery, magicBase, type StatEntry } from '../src/shared/spec.ts';

const stats = JSON.parse(readFileSync(new URL('./fixtures/stats.json', import.meta.url), 'utf8'));
const entries: StatEntry[] = stats.result.flatMap((g: { entries: StatEntry[] }) => g.entries);
const index = new StatIndex(entries);
const items = JSON.parse(readFileSync(new URL('./fixtures/items.json', import.meta.url), 'utf8'));
const knownTypes: string[] = items.result.flatMap((g: { entries: { type: string }[] }) => g.entries.map(e => e.type));

const RARE_ADVANCED = `Item Class: Body Armours
Rarity: Rare
Doom Shell
Expert Hexer's Robe
--------
Quality: +20% (augmented)
Energy Shield: 312 (augmented)
--------
Requires: Level 65, 121 Int
--------
Sockets: S S
--------
Item Level: 79
--------
+12% to Fire Resistance (rune)
--------
{ Prefix Modifier "Hale" (Tier: 7) — Life }
+45(40-49) to maximum Life
{ Prefix Modifier "Shimmering" (Tier: 3) — Defences, Energy Shield }
+88(80-95) to maximum Energy Shield
{ Suffix Modifier "of the Kiln" (Tier: 4) — Elemental, Fire, Resistance }
+31(31-35)% to Fire Resistance
{ Suffix Modifier "of the Squall" (Tier: 5) — Elemental, Cold, Resistance }
+25(21-25)% to Cold Resistance
{ Suffix Modifier "of Ease" (Tier: 2) — }
15(13-16)% reduced Freeze Duration on you
--------
Corrupted
`;

const UNIQUE_SIMPLE = `Item Class: Rings
Rarity: Unique
Blackheart
Iron Ring
--------
Requires: Level 8
--------
Item Level: 52
--------
Adds 1 to 4 Physical Damage to Attacks (implicit)
--------
+4% to Chaos Resistance
+14 to maximum Life
Adds 2 to 4 Fire damage to Attacks
--------
Fear is the strongest
of all emotions.
`;

const CURRENCY = `Item Class: Stackable Currency
Rarity: Currency
Exalted Orb
--------
Stack Size: 7/20
--------
Augments a Rare item with a new random modifier
--------
Right click this item then left click a rare item to apply it.
`;

const GEM = `Item Class: Skill Gems
Rarity: Gem
Rain of Blades
--------
Level: 20
Quality: +20%
--------
Requires: Level 90
--------
Item Level: 20
`;

test('parses an advanced rare body armour', () => {
  const it = parseItem(RARE_ADVANCED)!;
  assert.equal(it.itemClass, 'Body Armours');
  assert.equal(it.rarity, 'Rare');
  assert.equal(it.name, 'Doom Shell');
  assert.equal(it.baseType, "Expert Hexer's Robe");
  assert.equal(it.itemLevel, 79);
  assert.equal(it.quality, 20);
  assert.equal(it.corrupted, true);
  assert.deepEqual(it.mods.map(m => [m.kind, m.text]), [
    ['rune', '+12% to Fire Resistance'],
    ['explicit', '+45 to maximum Life'],
    ['explicit', '+88 to maximum Energy Shield'],
    ['explicit', '+31% to Fire Resistance'],
    ['explicit', '+25% to Cold Resistance'],
    ['explicit', '15% reduced Freeze Duration on you'],
  ]);
  assert.equal(it.mods[1].affix, 'prefix');
  assert.equal(it.mods[1].tier, 7);
});

test('rare spec: matches stat ids, adds pseudo total ele res, local ES', () => {
  const spec = buildSpec(parseItem(RARE_ADVANCED)!, index, 'Standard', knownTypes);
  assert.equal(spec.category, 'armour.chest');
  assert.equal(spec.rarity, 'nonunique');
  assert.equal(spec.useType, false);
  const byLabel = Object.fromEntries(spec.stats.map(s => [s.label, s]));
  assert.equal(byLabel['+68% total Elemental Resistance'].enabled, true);
  assert.equal(byLabel['+45 to maximum Life'].ids[0], 'explicit.stat_3299347043');
  assert.equal(byLabel['+45 to maximum Life'].min, 40);
  assert.equal(byLabel['+31% to Fire Resistance'].enabled, false);
  assert.ok(byLabel['15% reduced Freeze Duration on you'].ids.length > 0);
  const es = entries.find(e => e.id === byLabel['+88 to maximum Energy Shield'].ids[0])!;
  assert.match(es.text, /\(Local\)/);
  const unmatched = spec.stats.filter(s => s.ids.length === 0).map(s => s.label);
  assert.deepEqual(unmatched, []);

  const q = buildQuery(spec) as any;
  assert.equal(q.query.filters.type_filters.filters.category.option, 'armour.chest');
  assert.ok(q.query.stats[0].filters.some((f: any) => f.id === 'pseudo.pseudo_total_elemental_resistance'));
});

test('parses a plain-copy unique and searches by name', () => {
  const it = parseItem(UNIQUE_SIMPLE)!;
  assert.equal(it.mods.length, 4);
  assert.equal(it.mods[0].kind, 'implicit');
  assert.ok(!it.mods.some(m => m.text.includes('emotions')));
  const spec = buildSpec(it, index, 'Standard', knownTypes);
  assert.equal(spec.name, 'Blackheart');
  assert.equal(spec.type, 'Iron Ring');
  assert.ok(spec.stats.every(s => !s.enabled));
  const q = buildQuery(spec) as any;
  assert.equal(q.query.name, 'Blackheart');
  assert.equal(q.query.filters.type_filters.filters.rarity.option, 'unique');
});

test('currency and gems', () => {
  const c = parseItem(CURRENCY)!;
  assert.equal(c.rarity, 'Currency');
  assert.equal(c.stackSize, 7);
  assert.equal(c.mods.length, 0);
  const g = parseItem(GEM)!;
  assert.equal(g.gemLevel, 20);
  assert.equal(g.quality, 20);
  const spec = buildSpec(g, index, 'Standard', knownTypes);
  const q = buildQuery(spec) as any;
  assert.equal(q.query.type, 'Rain of Blades');
  assert.equal(q.query.filters.misc_filters.filters.gem_level.min, 20);
});

test('magic base detection and non-item text', () => {
  assert.equal(magicBase('Hale Gold Ring of the Kiln', knownTypes), 'Gold Ring');
  assert.equal(parseItem('hello world'), null);
});

test('same stat from two mods is merged; only good tiers start checked', () => {
  const text = readFileSync(new URL('./fixtures/golem-shroud.txt', import.meta.url), 'utf8');
  const spec = buildSpec(parseItem(text)!, index, 'Standard', knownTypes);
  const byLabel = Object.fromEntries(spec.stats.map(s => [s.label, s]));
  const es = byLabel['103% increased Energy Shield (66 + 37)'];
  assert.ok(es, spec.stats.map(s => s.label).join(' | '));
  assert.equal(es.min, 92);
  assert.equal(es.enabled, false);                                  // covered by the ES total
  assert.equal(byLabel['+25 to maximum Energy Shield'].enabled, false);
  const total = byLabel['434 Energy Shield (total)'];
  assert.equal(total.enabled, true);
  assert.equal(total.min, 390);
  const q = buildQuery(spec) as any;
  assert.deepEqual(q.query.filters.equipment_filters.filters, { es: { min: 390 } });
  assert.ok(!q.query.stats[0].filters.some((f: any) => f.id.startsWith('equip.')));
  assert.equal(byLabel['+32 to Spirit'].enabled, false);            // T8
  assert.equal(byLabel['+11 to Intelligence'].enabled, false);      // T7
  assert.equal(byLabel['+69% total Elemental Resistance'].enabled, true);
  assert.equal(spec.stats.filter(s => s.label.includes('increased Energy Shield')).length, 1);
  assert.deepEqual(spec.stats.slice(0, 2).map(s => s.kind), ['property', 'pseudo']);
});
