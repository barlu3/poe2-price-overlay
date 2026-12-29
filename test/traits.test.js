import assert from 'node:assert/strict';
import test from 'node:test';
import { readItem, readOffered } from '../src/trade/item.js';
import { Lexicon } from '../src/trade/lexicon.js';
import { compare, hasAll, isRolled, isWithin, rangesOf, rollsOf, traitOf, traitsOf } from '../src/trade/traits.js';
import * as items from './items.js';

const lexicon = new Lexicon(items.names);
const findTotal = (text) => lexicon.findTotal(text);
const read = (lines) => readItem(lines, lexicon);
/** One of the test items with other modifiers. */
const withMods = (lines, ...mods) => {
  const first = lines.findIndex(({ colour, startsSection }) => colour === 'magic' && startsSection);
  return [...lines.slice(0, first), ...mods.map((text, i) => ({ ...lines[first], text, startsSection: i === 0 }))];
};
const traits = (lines, changes) => traitsOf({ ...read(lines), ...changes }, findTotal);
const named = (list, name) => list.find((trait) => trait.name === name);
const words = (list) => list.map(({ inWords, value }) => inWords(value));

test('puts what carries the price first', () => {
  const boots = traits(items.rareBoots);
  assert.deepEqual(words(boots), [
    '20% increased Rarity of Items found',
    '+26% total to Chaos Resistance', // without the 7 from the rune, which could be put on any boots
    '30% increased Movement Speed',
    '+42% total Elemental Resistance',
    '+36 total maximum Life',
    '254 evasion',
  ]);
  assert.deepEqual(boots.map(({ weight }) => weight >= 1), [true, true, true, false, false, false]);
});

test('adds up what an item gives in total, wherever it comes from', () => {
  const [resistance] = traits(items.rareRing);
  assert.equal(resistance.value, 27 + 33 + 3 * 15);
  assert.deepEqual(resistance.ids, ['pseudo.pseudo_total_elemental_resistance']);
  const two = traits(withMods(items.rareRing, '+20% to fire and cold resistances', '+11% to fire and chaos resistances'));
  assert.deepEqual(two.map(({ name, value }) => [name, value]), [['#% total Elemental Resistance', 51], ['#% total to Chaos Resistance', 11]]);
  // For the site, a point of strength is two of life. But strength alone makes nothing a life item.
  const strong = traits(withMods(items.rareRing, '+40 to maximum life', '+20 to strength'));
  assert.equal(named(strong, '# total maximum Life').value, 80);
  assert.equal(named(strong, '# total maximum Life').weight, 40 / 60);
  assert.deepEqual(words(traits(items.magicBelt)), ['+20 to Strength']);
});

test('knows how close to the item a similar one is', () => {
  const limits = (mod) => traits(withMods(items.rareRing, mod))[0].limits;
  assert.deepEqual(limits('+50% to fire resistance'), { near: 45, close: 40, wide: 30 });
  assert.deepEqual(limits('adds 10 to 15 physical damage to attacks'), { near: 11.3, close: 10, wide: 7.5 });
  assert.deepEqual(limits('30% increased movement speed'), { near: 30, close: 30, wide: 25 }, 'comes in steps, each with its own price');
  assert.deepEqual(limits('+2 to level of all projectile skills'), { near: 2, close: 2, wide: 2 });
  assert.deepEqual(limits('+4 to level of all projectile skills'), { near: 4, close: 4, wide: 3 });
});

test('compares weapons by their damage, at full quality', () => {
  // Physical: 80 * 1.25 = 100, and 120 with full quality. Lightning: 20 * 1.25 = 25.
  const [damage, skills] = traits(items.rareBow);
  assert.deepEqual([damage.filter, damage.value, skills.name], ['pdps', 120, '# to Level of all Projectile Skills']);
  const [mixed] = traits(items.rareBow, { properties: { physicalDamage: [40, 60], lightningDamage: [2, 98], attacksPerSecond: 1, critical: 5 } });
  assert.deepEqual([mixed.filter, mixed.value], ['dps', 60 + 50]);
  const [elemental] = traits(items.rareBow, { properties: { physicalDamage: [10, 20], elementalDamage: [2, 98], attacksPerSecond: 1 } });
  assert.equal(elemental.filter, 'edps');
  // The damage says it all, so its sources aren't listed again. A better critical hit chance is.
  assert.equal(traits(items.rareBow).length, 2);
  const critical = [...items.rareBow, { ...items.rareBow.at(-1), text: '+3.5% to critical hit chance' }];
  assert.equal(named(traits(critical), 'crit').value, 5);
});

test('compares armour by what it adds up to, unless it can no longer be changed', () => {
  const properties = { evasion: 100, quality: 0 };
  assert.equal(named(traits(items.rareBoots, { properties }), 'ev').value, 120);
  assert.equal(named(traits(items.rareBoots, { properties, corrupted: true }), 'ev').value, 100);
});

test('a defence matters by how far it is above that of the plain base', () => {
  const evasion = (properties, ...mods) => named(traits(withMods(items.rareBoots, ...mods), { properties }), 'ev').weight;
  assert.equal(evasion({ evasion: 200 }, '+40 to maximum life'), 0);
  assert.equal(evasion({ evasion: 300 }, '50% increased evasion rating'), 1); // from 200
  assert.equal(evasion({ evasion: 300 }, '50% increased evasion rating', '+50 to evasion rating'), 2); // from 150
});

test('on a jewel every modifier counts, as each is small', () => {
  const jewel = [{ ...items.rareRing[0] }, { ...items.rareRing[1], text: 'ruby' }, { ...items.rareRing[2], text: 'jewel' }];
  const list = traits(withMods([...jewel, items.rareRing[5]], '9% increased fire damage', '12% increased armour'));
  assert.equal(list.length, 2);
  assert.ok(list.every(({ weight }) => weight >= 1));
});

test('leaves out what nobody pays for, and never asks for a drawback', () => {
  const list = traits(withMods(items.rareRing, '+50% to fire resistance', '15% increased light radius', '10% reduced attack speed'));
  assert.deepEqual(words(list), ['+50% total Elemental Resistance', '-10% increased Attack Speed']);
  assert.equal(list[1].weight, 0);
});

test('takes every id of a modifier that has several', () => {
  // Attack speed is one thing on a weapon, and another on gloves.
  const [speed] = traits(withMods(items.rareRing, '10% increased attack speed'));
  assert.equal(speed.ids.length, 2);
  assert.ok(speed.ids.every((id) => id.startsWith('explicit.')));
});

test('only items with modifiers of their own need a comparison', () => {
  const rolled = (lines, changes) => isRolled({ ...read(lines), ...changes });
  assert.deepEqual([items.rareRing, items.rareBow, items.magicBelt].map((lines) => rolled(lines)), [true, true, true]);
  assert.deepEqual([items.uniqueHelmet, items.plainRing, items.gem, items.waystone].map((lines) => rolled(lines)), [false, false, false, false]);
  assert.equal(rolled(items.rareRing, { unidentified: true, mods: [] }), false);
});

/** An offer as the trade site has it. */
const offer = (mods, properties = [], extra = {}) => ({ properties, isCorrupted: false, mods: mods.map((text) => ({ text, source: 'explicit' })), ...extra });

test('says how much of what counts on the item an offer has', () => {
  const ring = read(withMods(items.rareRing, '+50% to fire resistance', '+60 to maximum life'));
  const mine = traitsOf(ring, findTotal);
  const against = (...mods) => Math.round(compare(mine, readOffered(offer(mods), ring, lexicon), findTotal) * 100);
  assert.equal(against('+50% to Cold Resistance', '+60 to maximum Life'), 100, 'which of the three resistances doesn’t matter');
  assert.equal(against('+45% to Fire Resistance', '+54 to maximum Life'), 90);
  assert.equal(against('+50% to Fire Resistance', '+48 to maximum Life'), 80, 'and not 90, although nothing else is missing');
  assert.equal(against('+100% to Fire Resistance', '+48 to maximum Life'), 80, 'more of one thing doesn’t make up for another');
  assert.equal(against('+100% to Fire Resistance', '+72 to maximum Life'), 120, 'this one is better in everything');
  assert.equal(against('+200% to Fire Resistance', '+300 to maximum Life'), 200);
  assert.equal(against('+60 to maximum Life'), 0);
  assert.equal(against('+50% to Fire Resistance', '+60 to maximum Life', '20% increased Rarity of Items found'), 100, 'whoever needs the resistances has no use for rarity');
});

test('nothing else makes up for the resistances that an offer lacks', () => {
  // A player saw the second ring called 36% better than the first, though it cost a twelfth.
  const ring = read(items.craftedRing);
  const mine = traitsOf(ring, findTotal);
  assert.deepEqual(mine.map(({ name, value }) => [name, value]), [['#% total Elemental Resistance', 96], ['# total maximum Mana', 170], ['Adds # to # Lightning damage to Attacks', 16]]);
  const { implicits, mods } = items.goldRing;
  const gold = readOffered({ properties: [], mods: [...implicits.map((text) => ({ text, source: 'implicit' })), ...mods.map((text) => ({ text, source: 'explicit' }))] }, ring, lexicon);
  const match = compare(mine, gold, findTotal);
  assert.equal(Math.round(match * 100), 38);
  assert.equal(hasAll(mine, 'near', gold, findTotal), false);
});

test('an offer matches only if it has enough of everything', () => {
  const ring = read(withMods(items.rareRing, '+50% to fire resistance', '+60 to maximum life', '30% increased movement speed'));
  const mine = traitsOf(ring, findTotal);
  const has = (by, ...mods) => hasAll(mine, by, readOffered(offer(mods), ring, lexicon), findTotal);
  assert.equal(has('near', '+45% to Cold Resistance', '+54 to maximum Life', '30% increased Movement Speed'), true);
  assert.equal(has('near', '+90% to Cold Resistance', '+53 to maximum Life', '35% increased Movement Speed'), false, 'more of one doesn’t make up for another');
  assert.equal(has('close', '+90% to Cold Resistance', '+48 to maximum Life', '30% increased Movement Speed'), true);
  assert.equal(has('close', '+90% to Cold Resistance', '+48 to maximum Life', '25% increased Movement Speed'), false);
  assert.equal(has('wide', '+90% to Cold Resistance', '+48 to maximum Life'), false);
  assert.equal(hasAll([], 'near', { ...ring, mods: [] }, findTotal), true);
  assert.equal(compare([], ring, findTotal), null, 'there is nothing to compare');
});

test('if the item has a modifier twice, both together count', () => {
  const ring = read([...withMods(items.rareRing, '+12 to strength', '+20 to strength'), ...withMods(items.rareRing, '+8 to dexterity').slice(-1)]);
  const mine = traitsOf(ring, findTotal).filter(({ name }) => name === '# to Strength');
  assert.equal(mine.length, 2);
  const has = (...mods) => hasAll(mine, 'near', readOffered(offer(mods), ring, lexicon), findTotal);
  assert.deepEqual([has('+20 to Strength'), has('+30 to Strength'), has('+20 to Strength', '+10 to Strength')], [false, true, true]);
});

test('also finds a single modifier that is part of a total', () => {
  // The player can tick these as well.
  const ring = read(withMods(items.rareRing, '+50% to fire resistance', '+20 to strength'));
  const single = ring.mods.map(traitOf);
  const read2 = (...mods) => readOffered(offer(mods), ring, lexicon);
  assert.equal(compare(single, read2('+50% to Fire Resistance', '+20 to Strength'), findTotal), 1);
  assert.equal(hasAll(single, 'near', read2('+50% to Cold Resistance', '+20 to Strength'), findTotal), false);
});

test('for what is better when lower, the limit is the most it may be', () => {
  const [charges] = traits(withMods(items.rareRing, '10% increased charges per use'));
  assert.equal(charges.isWorse, true);
  assert.deepEqual([9, 9.1, 0, undefined].map((value) => isWithin({ isWorse: true, limits: { near: 9 } }, 'near', value)), [true, false, false, false]);
  assert.deepEqual([9, 8.9].map((value) => isWithin({ limits: { near: 9 } }, 'near', value)), [true, false]);
  assert.equal(isWithin({ limits: {} }, 'near', true), true, 'without a number, having it is enough');
});

test('without the site’s total, less of the modifier behind it will do if others can add to it', () => {
  const [first, second] = traits(withMods(items.rareRing, '+50% to fire resistance', '+10% to cold resistance', '30% increased movement speed'));
  assert.deepEqual([first.name, first.limits, first.strongest.limits], ['#% increased Movement Speed', { near: 30, close: 30, wide: 25 }, { near: 30, close: 30, wide: 25 }]);
  assert.deepEqual([second.limits, second.strongest.limits], [{ near: 54, close: 48, wide: 36 }, { near: 40, close: 30, wide: 30 }]);
});

test('an item compares with itself as just as good', () => {
  const same = (lines, properties) => {
    const item = read(lines);
    const mods = item.mods.map(({ text, values, source }) => ({ text: values.reduce((line, value) => line.replace('#', value), text), source }));
    return compare(traitsOf(item, findTotal), readOffered({ properties, mods, isCorrupted: Boolean(item.corrupted) }, item, lexicon), findTotal);
  };
  assert.equal(same(items.rareRing, []), 1);
  assert.equal(same(items.rareBoots, ['Quality: +20%', 'Evasion Rating: 254']), 1);
  assert.equal(same(items.rareBow, ['Physical Damage: 60-100', 'Elemental Damage: 2-38', 'Critical Hit Chance: 5.00%', 'Attacks per Second: 1.25']), 1);
});

const ROLLS = ['+(50-90) to maximum Mana', '(10-20)% increased Rarity of Items found', '(10-20)% of Damage taken bypasses Energy Shield'];

test('knows between which values the rolls of a unique are', () => {
  assert.deepEqual([...rangesOf(ROLLS, lexicon)], [
    ['# to maximum Mana', [50, 90]],
    ['#% increased Rarity of Items found', [10, 20]],
    ['#% of Damage taken bypasses Energy Shield', [10, 20]],
  ]);
  assert.deepEqual([...rangesOf(['Adds (1-3) to (9-11) Physical Damage to Attacks'], lexicon).values()], [[5, 7]]);
  assert.deepEqual([...rangesOf(['(15-10)% reduced Charges per use', '(-15--10)% reduced Charges per use'], lexicon).values()], [[-15, -10]]);
  assert.equal(rangesOf(['Something (1-2) nobody knows'], lexicon).size, 0);
});

test('places each roll of a unique between the worst and the best', () => {
  const ranges = rangesOf(ROLLS, lexicon);
  const [mana, rarity, bypass, ...others] = rollsOf(read(items.uniqueHelmet), ranges); // 58, 16 and 18
  assert.deepEqual([mana.place, rarity.place, bypass.place].map((place) => Math.round(place * 100)), [20, 60, 20], 'less damage past the shield is better');
  assert.equal(others.length, 0);
  assert.deepEqual(rarity.limits, { near: 16, close: 15, wide: 13 });
  assert.deepEqual([bypass.isWorse, bypass.limits], [true, { near: 18, close: 19, wide: 21 }]);
  assert.equal(rarity.inWords(), '16% increased Rarity of Items found');
});

test('a roll outside of what is possible isn’t compared', () => {
  // A misread digit, or a corruption has changed it.
  const ranges = rangesOf(['+(60-100) to maximum Mana', ROLLS[1]], lexicon);
  assert.deepEqual(rollsOf(read(items.uniqueHelmet), ranges).map(({ name }) => name), ['#% increased Rarity of Items found']);
});
