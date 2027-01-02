import assert from 'node:assert/strict';
import test from 'node:test';
import { readItem } from '../src/trade/item.js';
import { Lexicon } from '../src/trade/lexicon.js';
import { Tiers, roomOn } from '../src/trade/tiers.js';
import { traitsOf } from '../src/trade/traits.js';
import { around, differenceOf, directionOf, optionsFor, placeIn, withChanges } from '../src/trade/what-if.js';
import * as items from './items.js';

const lexicon = new Lexicon(items.names);
const tiers = new Tiers(items.tiers);
const known = { familyOf: (id) => tiers.family(id), statOf: (text, values) => lexicon.statOf(text, values) };
const findTotal = (text) => lexicon.findTotal(text);

const line = (colour, inFrame) => (text, startsSection = false) => ({ text, colour, inFrame, startsSection, confidence: 1 });
/** A rare item with its tiers, as the price check has it. */
function make(type, properties, mods, rest = []) {
  const [name, row, magic] = [line('rare', true), line('neutral', false), line('magic', false)];
  const item = readItem([name('doom grip', true), name(type), ...properties.map((text, i) => row(text, !i)), ...mods.map((text, i) => magic(text, !i)), ...rest], lexicon);
  const found = tiers.of(item);
  return { ...item, mods: item.mods.map((mod) => ({ ...mod, tiers: found.get(mod) })) };
}
const change = (item, ...changes) => withChanges(item, changes, known);
const choices = (item) => optionsFor(item, { possible: tiers.possible(item), room: roomOn({ ...item, rarity: 'rare' }), change: (changes) => change(item, ...changes), findTotal });
const inShort = ({ mods }) => mods.map(({ text, values }) => `${text}: ${values}`);
/** The id of a modifier that the item can get, by what its lines say. */
const familyOf = (item, ...texts) => tiers.possible(item).find((one) => String(one.texts) === String(texts)).id;
const rounded = (values) => values.map((value) => Math.round(value * 100) / 100);

const RING = make('gold ring', ['ring: item level 82'], ['+38% to fire resistance', '+84 to maximum life', '+14 to strength']);

test('the same item with another modifier, with other rolls, and without one', () => {
  const chaos = { kind: 'with', family: familyOf(RING, '#% to Chaos Resistance'), values: [[18]] };
  assert.deepEqual(inShort(change(RING, chaos)), ['#% to Fire Resistance: 38', '# to maximum Life: 84', '# to Strength: 14', '#% to Chaos Resistance: 18']);
  assert.deepEqual(inShort(change(RING, { kind: 'roll', mod: 1, values: [110] })), ['#% to Fire Resistance: 38', '# to maximum Life: 110', '# to Strength: 14']);
  assert.deepEqual(inShort(change(RING, chaos, { kind: 'without', mod: 0 })), ['# to maximum Life: 84', '# to Strength: 14', '#% to Chaos Resistance: 18']);
  assert.equal(RING.mods.length, 3, 'the item itself stays as it is');
  assert.equal(change({ ...RING, rarity: 'magic' }, chaos).rarity, 'rare', 'the offers with more modifiers are rare');
});

test('two of the same add up in one line, as in the tooltip', () => {
  const twice = change(RING, { kind: 'with', family: familyOf(RING, '# to maximum Life'), values: [[20]] });
  assert.deepEqual(inShort(twice)[1], '# to maximum Life: 104');
});

test('a modifier with two lines comes and goes as a whole', () => {
  const armour = make('trailblazer armour', ['body armour: item level 80', 'armour: 300', 'evasion rating: 300'], ['40% increased armour and evasion', '+30 to maximum life', '+20% to cold resistance', '12% increased stun threshold']);
  const hybrid = tiers.possible(armour).find(({ texts }) => texts.length === 2 && texts[1] === '# to maximum Life');
  const more = change(armour, { kind: 'with', family: hybrid.id, values: [[10], [25]] });
  assert.equal(inShort(more).filter((text) => /maximum Life: 55/.test(text)).length, 1, 'its second line adds to the one that is there');

  const trap = make('trarthan cannon', ['trap: item level 80'], ['+47 to accuracy rating', '15% increased light radius', '20% increased critical hit chance']);
  assert.equal(trap.mods[0].tiers[0].family, trap.mods[1].tiers[0].family);
  assert.deepEqual(inShort(change(trap, { kind: 'without', mod: 1 })), ['#% increased Critical Hit Chance: 20']);
  assert.match(choices(trap).own[0].whole, /^\+47 to Accuracy Rating, 15% increased Light Radius$/);
});

test('the defences change with the modifiers', () => {
  // 100 on the base, 20 more, 50% of that, and a fifth for the quality
  const boots = make('steeltoe boots', ['boots: item level 80', 'quality: +20%', 'evasion rating: 216'], ['+20 to evasion rating', '50% increased evasion rating', '30% increased movement speed']);
  const evasion = (...changes) => rounded([change(boots, ...changes).properties.evasion])[0];
  assert.equal(evasion(), 216);
  assert.equal(evasion({ kind: 'without', mod: 0 }), 180);
  assert.equal(evasion({ kind: 'without', mod: 1 }), 144);
  assert.equal(evasion({ kind: 'roll', mod: 1, values: [100] }), 288);
  assert.equal(evasion({ kind: 'roll', mod: 2, values: [10] }), 216);
});

test('so does the damage of a weapon', () => {
  const bow = make('warmonger bow', ['bow: item level 80', 'physical damage: 66-132', 'attacks per second: 1.2'], ['adds 10 to 20 physical damage', '20% increased physical damage', '+20 to dexterity']);
  const of = (name, ...changes) => rounded([change(bow, ...changes).properties[name]].flat());
  assert.deepEqual(of('physicalDamage', { kind: 'roll', mod: 1, values: [100] }), [110, 220], '55 to 110 twice');
  assert.deepEqual(of('physicalDamage', { kind: 'without', mod: 0 }), [54, 108]);
  assert.deepEqual(of('elementalDamage', { kind: 'with', family: familyOf(bow, 'Adds # to # Fire Damage'), values: [[30, 50]] }), [30, 50]);
  assert.deepEqual(of('attacksPerSecond', { kind: 'with', family: familyOf(bow, '#% increased Attack Speed'), values: [[10]] }), [1.32]);
});

test('the player sees “reduced”, and the site gets a negative number', () => {
  const helmet = make('gold circlet', ['helmet: item level 80', 'energy shield: 58'], ['+58 to maximum mana']);
  const reduced = choices(helmet).more.find(({ words }) => /Attribute Requirements/.test(words));
  assert.match(reduced.words, /^\(\d+–\d+\)% reduced Attribute Requirements$/);
  assert.deepEqual(reduced.lines, ['#% reduced Attribute Requirements']);
  assert.ok(reduced.tiers[0].values[0][0] > reduced.tiers.at(-1).values[0][0], 'the best first');
  const now = change(helmet, { kind: 'with', family: reduced.family, values: [[20]] });
  assert.deepEqual(inShort(now).at(-1), '#% increased Attribute Requirements: -20');
  const [, own] = choices(now).own;
  assert.deepEqual([own.words, own.lines, own.values], ['20% reduced Attribute Requirements', ['#% reduced Attribute Requirements'], [[20]]]);
  assert.deepEqual(inShort(change(now, { kind: 'roll', mod: 1, values: [30] })).at(-1), '#% increased Attribute Requirements: -30');
});

test('lists what fits on the item, and how good it can get', () => {
  const { own, more, room, taken } = choices(RING);
  assert.deepEqual(own.map(({ words, affixes }) => [words, ...affixes]), [['+38% to Fire Resistance', 'suffix'], ['+84 to maximum Life', 'prefix'], ['+14 to Strength', 'suffix']]);
  assert.deepEqual([room, taken], [{ prefix: 3, suffix: 3 }, { prefix: 1, suffix: 2 }]);

  const chaos = more.find(({ words }) => words === '+(4–27)% to Chaos Resistance');
  assert.deepEqual([chaos.affixes, chaos.isDesecrated, chaos.lines], [['suffix'], false, ['#% to Chaos Resistance']]);
  assert.deepEqual(chaos.tiers[0], { number: 1, values: [[26]], ranges: [[[24, 27]]] });
  assert.ok(chaos.tiers.some(({ values }) => String(values) === String(chaos.values)), 'starts with one of the tiers');
  assert.ok(more.some(({ words, isDesecrated }) => isDesecrated && /Fire and Chaos Resistances/.test(words)));
  assert.ok(more.every(({ lines }) => String(lines) !== '# to maximum Life'), 'it has that already');
  assert.equal(new Set(more.map(({ words, affixes }) => words + affixes)).size, more.length, 'nothing is there twice');
  const place = (words) => more.findIndex((option) => option.words.includes(words));
  assert.ok(place('Chaos Resistance') < place('Light Radius') || place('Light Radius') < 0, 'what buyers look for comes first');
});

test('goes only as high as the level of the item allows', () => {
  const best = (level) => choices(make('gold ring', [`ring: item level ${level}`], ['+14 to strength'])).more.find(({ lines }) => String(lines) === '# to maximum Life').tiers[0].number;
  assert.equal(best(82), 1);
  assert.ok(best(20) > 1);
});

test('knows whether a change can only be for the better or the worse', () => {
  const chaos = { kind: 'with', family: familyOf(RING, '#% to Chaos Resistance'), values: [[18]] };
  const direction = (...changes) => directionOf(RING, changes, known);
  assert.equal(direction(chaos), 1);
  assert.equal(direction({ kind: 'roll', mod: 0, values: [45] }), 1);
  assert.equal(direction({ kind: 'roll', mod: 0, values: [20] }), -1);
  assert.equal(direction({ kind: 'without', mod: 0 }), -1);
  assert.equal(direction(chaos, { kind: 'without', mod: 0 }), 0, 'could be either');
});

test('only what differs is what a comparison is about', () => {
  const wanted = (item) => traitsOf(item, findTotal).filter(({ weight }) => weight > 0);
  const now = change(RING, { kind: 'with', family: familyOf(RING, '#% to Cold Resistance'), values: [[30]] });
  const { names, before, after } = differenceOf(wanted(RING), wanted(now));
  assert.deepEqual([...names], ['#% total Elemental Resistance']);
  assert.deepEqual([before, after].map(({ all }) => all.map(({ value }) => value)), [[38], [68]]);
  // Without the totals, the fire resistance that both have says nothing.
  assert.deepEqual([before, after].map(({ single }) => single.map(({ name, value }) => `${name}: ${value}`)), [[], ['#% to Cold Resistance: 30']]);
  for (const { limits } of after.all) assert.deepEqual([limits.close, limits.wide], [limits.near, limits.near]);
});

test('compares the same place in lists of any length', () => {
  assert.equal(placeIn(30, 15), 1 / 4, 'a quarter of the way up');
  assert.equal(placeIn(30, 1), 1 / 2, 'with a single offer, it’s the middle of both');
  assert.ok(placeIn(900, 50) * 901 <= 100, 'the site lists no more than a hundred');

  const prices = [1, 2, 4, 8, 16];
  assert.equal(Math.round(around(2, prices) * 1000) / 1000, 4);
  assert.equal(around(0, prices), 1, 'there is nothing below the first one');
  assert.equal(around(9, [5]), 5);
  assert.equal(around(0, []), null);
});
