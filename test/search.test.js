import assert from 'node:assert/strict';
import test from 'node:test';
import { readItem } from '../src/trade/item.js';
import { Lexicon } from '../src/trade/lexicon.js';
import { buildSearch } from '../src/trade/search.js';
import * as items from './items.js';
import { tradeLists } from './mock-trade.js';

const lexicon = new Lexicon(tradeLists);
const totals = new Map(tradeLists.stats[0].entries.map(({ id, text }) => [text.replace(/\+#/g, '#'), id]));
const search = (lines, changes) => buildSearch({ ...readItem(lines, lexicon), ...changes }, (text) => totals.get(text));
const wanted = ({ query }) => Object.fromEntries(query.stats[1].filters.map(({ id, value }) => [id, value?.min]));

test('asks for the same unique', () => {
  const { kind, query } = search(items.uniqueHelmet);
  assert.equal(kind, 'same');
  assert.equal(query.name, "Atziri's Disdain");
  assert.equal(query.type, 'Gold Circlet');
  assert.equal(query.filters.misc_filters.filters.corrupted.option, 'true');
  assert.equal(query.status.option, 'securable');
});

test('asks for any unique of the base while it is unidentified', () => {
  const { query } = search(items.uniqueHelmet, { name: null, unidentified: true });
  assert.equal(query.name, undefined);
  assert.equal(query.filters.type_filters.filters.rarity.option, 'unique');
  assert.equal(query.filters.misc_filters.filters.identified.option, 'false');
});

test('asks for a gem of at least this level and quality, corrupted or not', () => {
  const { query } = search(items.gem);
  assert.equal(query.type, 'Herald of Thunder');
  assert.deepEqual(query.filters.misc_filters.filters, { gem_level: { min: 12 } });
  assert.deepEqual(query.filters.type_filters.filters, { quality: { min: 20 } });
});

test('asks for a waystone of the same tier and rarity', () => {
  const { kind, query } = search(items.waystone);
  assert.equal(kind, 'same');
  assert.equal(query.type, 'Waystone (Tier 16)');
  assert.equal(query.filters.type_filters.filters.rarity.option, 'rare');
});

test('asks for rings that are nearly as good in most things', () => {
  const { kind, query, compared, needed } = search(items.rareRing);
  assert.equal(kind, 'similar');
  assert.equal(query.type, undefined, 'any base will do');
  assert.equal(query.filters.type_filters.filters.category.option, 'accessory.ring');
  assert.deepEqual(wanted({ query }), {
    'pseudo.pseudo_total_elemental_resistance': 84, // (27 + 33 + 3 * 15) * 0.8
    'pseudo.pseudo_total_mana': 126,
    'explicit.stat_11': 10, // "10 to 15" counts as 12.5
    'explicit.stat_12': 21,
    'explicit.stat_13': 16,
  });
  assert.equal(query.stats[1].value.min, 3);
  assert.equal(needed, 3);
  assert.equal(compared[0], '+84% total Elemental Resistance');
  assert.equal(compared[2], 'Adds 8 to 12 Physical Damage to Attacks');
});

test('compares armour by what it adds up to, and leaves runes out', () => {
  const { query, compared, needed } = search(items.rareBoots);
  assert.deepEqual(query.filters.equipment_filters.filters, { ev: { min: 203 } });
  assert.deepEqual(wanted({ query }), {
    'pseudo.pseudo_total_elemental_resistance': 33,
    'pseudo.pseudo_total_chaos_resistance': 20, // without the 7 from the rune
    'pseudo.pseudo_total_life': 28,
    'pseudo.pseudo_increased_movement_speed': 30, // exactly, see search.js
    'explicit.stat_8': 16,
  });
  assert.equal(compared.length, 6);
  assert.equal(needed, 4);
});

test('compares values at full quality, unless the item can no longer be changed', () => {
  const properties = { evasion: 100, quality: 0 };
  assert.equal(search(items.rareBoots, { properties }).query.filters.equipment_filters.filters.ev.min, 96);
  assert.equal(search(items.rareBoots, { properties, corrupted: true }).query.filters.equipment_filters.filters.ev.min, 80);
});

test('compares weapons by their damage per second', () => {
  const { query } = search(items.rareBow);
  // Physical: 80 * 1.25 = 100, and 120 with full quality. Lightning: 20 * 1.25 = 25.
  assert.deepEqual(query.filters.equipment_filters.filters, { dps: { min: 116 }, pdps: { min: 96 } });
  assert.deepEqual(wanted({ query }), { 'explicit.stat_20': 3 });
});

test('asks for plain items by base and item level', () => {
  const { kind, query } = search(items.plainRing);
  assert.equal(kind, 'same');
  assert.equal(query.type, 'Ruby Ring');
  assert.deepEqual(query.filters.type_filters.filters, { rarity: { option: 'normal' }, ilvl: { min: 82 } });
});

test('ignores what nobody pays for', () => {
  const lines = [...items.magicBelt, { ...items.magicBelt.at(-1), text: '15% increased light radius' }];
  assert.deepEqual(Object.keys(wanted(search(lines))), ['explicit.stat_13']);
});
