import assert from 'node:assert/strict';
import test from 'node:test';
import { readItem } from '../src/trade/item.js';
import { Lexicon } from '../src/trade/lexicon.js';
import { buildForOffer, buildSearch, isWanted } from '../src/trade/search.js';
import { traitsOf } from '../src/trade/traits.js';
import * as items from './items.js';
import { textOf } from './mock-trade.js';

const lexicon = new Lexicon(items.names);
const read = (lines, changes) => ({ ...readItem(lines, lexicon), ...changes });
const search = (lines, changes) => buildSearch(read(lines, changes));
/** A search for similar items, by the first so many of the item's traits. */
const similar = (lines, by, { count = Infinity, isLight } = {}) => {
  const item = read(lines);
  return buildSearch(item, { traits: traitsOf(item, (text) => lexicon.findTotal(text)).slice(0, count), by, isLight });
};
const withMods = (lines, ...mods) => [...lines.slice(0, 3), ...mods.map((text, i) => ({ ...items.rareRing[5], text, startsSection: i === 0 }))];
/** Modifiers in the search, by their text, and the least it asks for. */
const wanted = ({ filters }) => Object.fromEntries(filters.map(({ id, value }) => [textOf.get(id), value?.min]));

test('asks for the same unique', () => {
  const query = search(items.uniqueHelmet);
  assert.equal(query.name, "Atziri's Disdain");
  assert.equal(query.type, 'Gold Circlet');
  assert.equal(query.filters.misc_filters.filters.corrupted.option, 'true');
  assert.equal(query.status.option, 'securable');
  assert.deepEqual(query.stats, [{ type: 'and', filters: [] }]);
});

test('asks for any unique of the base while it is unidentified', () => {
  const query = search(items.uniqueHelmet, { name: null, unidentified: true });
  assert.equal(query.name, undefined);
  assert.equal(query.filters.type_filters.filters.rarity.option, 'unique');
  assert.equal(query.filters.misc_filters.filters.identified.option, 'false');
});

test('asks for a gem of at least this level and quality, corrupted or not', () => {
  const query = search(items.gem);
  assert.equal(query.type, 'Herald of Thunder');
  assert.deepEqual(query.filters.misc_filters.filters, { gem_level: { min: 12 } });
  assert.deepEqual(query.filters.type_filters.filters, { quality: { min: 20 } });
});

test('asks for hardly more than its name if the site refuses more, and checks the rest itself', () => {
  const gem = read(items.gem);
  const query = buildSearch(gem, { isBare: true });
  assert.deepEqual([query.type, query.filters], ['Herald of Thunder', { misc_filters: { filters: { gem_level: { min: 12 } } } }]);
  const fits = isWanted(gem);
  const offers = [{ quality: 20, account: 'A' }, { quality: 23, account: 'A' }, { quality: null, account: 'B' }, { quality: 20, account: 'B' }, { quality: 20 }, { quality: 20 }];
  assert.deepEqual(offers.map(fits), [true, false, false, true, true, true], 'one of each seller, as far as they have a name');
});

test('asks for a waystone of the same tier and rarity', () => {
  const query = search(items.waystone);
  assert.equal(query.type, 'Waystone (Tier 16)');
  assert.equal(query.filters.type_filters.filters.rarity.option, 'rare');
});

test('asks for plain items by base and item level', () => {
  const query = search(items.plainRing);
  assert.equal(query.type, 'Ruby Ring');
  assert.deepEqual(query.filters.type_filters.filters, { rarity: { option: 'normal' }, ilvl: { min: 82 } });
});

test('asks for items of the same kind that have all of the traits, at least this good', () => {
  const query = similar(items.rareRing, 'close');
  assert.equal(query.type, undefined, 'any base will do');
  assert.equal(query.filters.type_filters.filters.category.option, 'accessory.ring');
  assert.equal(query.stats.length, 1);
  assert.equal(query.stats[0].type, 'and');
  assert.deepEqual(wanted(query.stats[0]), {
    '#% total Elemental Resistance': 84, // of 105
    'Adds # to # Lightning damage to Attacks': 22, // "1 to 53" counts as 27
    '+# total maximum Mana': 126,
    'Adds # to # Physical Damage to Attacks': 10,
    '# to Strength': 17,
  });
  assert.deepEqual(Object.values(wanted(similar(items.rareRing, 'near', { count: 2 }).stats[0])), [95, 24]);
});

test('asks for damage and defences with the site’s own filters', () => {
  assert.deepEqual(similar(items.rareBoots, 'wide').filters.equipment_filters.filters, { ev: { min: 152 } });
  const bow = similar(items.rareBow, 'near');
  assert.deepEqual(bow.filters.equipment_filters.filters, { pdps: { min: 108 } });
  assert.deepEqual(wanted(bow.stats[0]), { '# to Level of all Projectile Skills': 3 });
});

test('can do without the site’s totals, with the modifier that adds the most to each', () => {
  const light = (lines, ...mods) => similar(withMods(lines, ...mods), 'close', { isLight: true }).stats.map(wanted);
  assert.deepEqual(light(items.rareRing, '+20% to cold resistance', '+30% to fire resistance', '+50 to maximum life', '+20 to strength'), [
    { '#% to Fire Resistance': 18, '# to maximum Life': 30, '# to Strength': 16 },
  ]);
  assert.deepEqual(light(items.rareRing, '+30% to fire resistance', '+12% to all elemental resistances'), [{ '#% to all Elemental Resistances': 7 }], 'it adds three times 12');
  assert.deepEqual(light(items.rareBoots, '30% increased movement speed'), [{ '#% increased Movement Speed': 30 }], 'less of it is another matter');
  const [{ filters }] = similar(withMods(items.rareRing, '+15% to fire and chaos resistances'), 'close', { isLight: true }).stats;
  assert.deepEqual(filters.map(({ value }) => value), [{ min: 9 }], 'only once, although it is the strongest of two totals');
  const [unset] = light(items.rareRing, 'grants 1 additional skill slot', '+20% to cold resistance', '+30% to fire resistance');
  assert.equal(unset['#% to Fire Resistance'], 18, 'whatever comes before it');
  assert.ok(!('#% to Cold Resistance' in unset));
});

test('then it asks for less of that one, as others can add to it', () => {
  const lines = withMods(items.rareRing, '+20% to cold resistance', '+30% to fire resistance');
  assert.deepEqual(wanted(similar(lines, 'near').stats[0]), { '#% total Elemental Resistance': 45 });
  assert.deepEqual(['near', 'close', 'wide'].map((by) => wanted(similar(lines, by, { isLight: true }).stats[0])['#% to Fire Resistance']), [24, 18, 18]);
});

test('leaves out copies and sanctified items, which have prices of their own', () => {
  const misc = (changes) => {
    const { mirrored, sanctified } = search(items.rareRing, changes).filters.misc_filters?.filters ?? {};
    return [mirrored?.option, sanctified?.option];
  };
  assert.deepEqual(misc(), ['false', 'false']);
  assert.deepEqual(misc({ mirrored: true }), [undefined, 'false']);
  assert.deepEqual(misc({ sanctified: true }), ['false', undefined]);
  assert.deepEqual(misc({ corrupted: true }), ['false', undefined]);
  for (const lines of [items.uniqueHelmet, items.gem]) assert.ok(!('mirrored' in search(lines).filters.misc_filters.filters));
});

test('either id of a modifier that has several will do', () => {
  const [all, either, ...others] = similar(withMods(items.magicBelt, '10% increased attack speed', '+30 to spirit'), 'close').stats;
  assert.deepEqual(all.filters, []);
  assert.deepEqual([either.type, either.value, either.filters.length], ['count', { min: 2 }, 4], 'an item has only one of the two');
  assert.deepEqual(wanted(either), { '#% increased Attack Speed': 8, '# to Spirit': 24 });
  assert.deepEqual(others, [], 'the site refuses searches with many such groups');
});

test('of what is better when lower, asks for no more', () => {
  const trait = { ids: ['explicit.stat_1'], limits: { close: 19 }, isWorse: true };
  assert.deepEqual(buildSearch(read(items.uniqueHelmet), { traits: [trait], by: 'close' }).stats[0].filters, [{ id: 'explicit.stat_1', value: { max: 19 } }]);
});

test('finds a single offer again, by everything but its price', () => {
  const offer = { account: 'Mira#1234', name: 'Doom Loop', base: 'Ruby Ring', itemLevel: 82, gemLevel: null, isCorrupted: false, stats: ['explicit.stat_1', 'desecrated.stat_2'] };
  assert.deepEqual(buildForOffer(offer, read(items.rareRing)), {
    status: { option: 'securable' },
    type: 'Ruby Ring',
    stats: [{ type: 'and', filters: [{ id: 'explicit.stat_1' }, { id: 'desecrated.stat_2' }] }],
    filters: {
      trade_filters: { filters: { account: { input: 'Mira#1234' } } },
      type_filters: { filters: { ilvl: { min: 82, max: 82 }, rarity: { option: 'nonunique' } } },
      misc_filters: { filters: { corrupted: { option: 'false' } } },
    },
  });
  // The player's helmet is corrupted, and this one isn't.
  const unique = buildForOffer({ ...offer, name: "Atziri's Disdain", base: 'Gold Circlet' }, read(items.uniqueHelmet));
  assert.deepEqual([unique.name, unique.type, unique.filters.misc_filters.filters.corrupted.option], ["Atziri's Disdain", 'Gold Circlet', 'false']);
  const gem = buildForOffer({ ...offer, name: null, base: 'Herald of Thunder', itemLevel: null, gemLevel: 19, stats: [] }, read(items.gem));
  assert.deepEqual([gem.name, gem.type, gem.stats[0].filters], [undefined, 'Herald of Thunder', []]);
  assert.deepEqual([gem.filters.misc_filters.filters, gem.filters.type_filters], [{ gem_level: { min: 19, max: 19 } }, undefined]);
});

test('can ask for offers of the last day only', () => {
  const { filters } = buildSearch(read(items.uniqueHelmet), { isToday: true });
  assert.equal(filters.trade_filters.filters.indexed.option, '1day');
  assert.equal(search(items.uniqueHelmet).filters.trade_filters.filters.indexed, undefined);
});
