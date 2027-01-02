import assert from 'node:assert/strict';
import test from 'node:test';
import { Lexicon } from '../src/trade/lexicon.js';
import { Tiers } from '../src/trade/tiers.js';
import * as items from './items.js';

const lexicon = new Lexicon(items.names);
const tiers = new Tiers(items.tiers);

const RING = { type: 'Gold Ring', category: 'accessory.ring' };
const AMULET = { type: 'Gold Amulet', category: 'accessory.amulet' };
const STAFF = { type: 'Dreaming Quarterstaff', category: 'weapon.warstaff', properties: { requiredLevel: 78 } };
const TRAP = { type: 'Trarthan Cannon', category: 'weapon.trap' };

/** The tiers in each of some lines of an item, as [{ best, worst, of, … }]. */
function find(item, lines) {
  const mods = lines.map((line) => {
    const ranges = lexicon.findRanges(line);
    return { ...lexicon.findStat(line), source: 'explicit', ...(ranges && { ranges }) };
  });
  const found = tiers.of({ rarity: 'rare', properties: {}, unread: [], mods, ...item });
  return mods.map((mod) => found.get(mod) ?? []);
}

/** The same in short: ["T2/12"] for the second best of twelve, "T5-6/9" for one of two, "T4?/6" for a guess. */
const inShort = (found) => found.map(({ best, worst, of, isSure }) => `T${best}${worst > best ? `-${worst}` : ''}${isSure ? '' : '?'}/${of}`).join(' + ');
const tiersOf = (item, lines) => find(item, lines).map(inShort);

test('the kind of item and the value tell the tier', () => {
  const lines = ['Adds 1 to 47 Lightning damage to Attacks', '+167 to Accuracy Rating', '+156 to maximum Mana', '+45% to Fire Resistance', '+31% to Lightning Resistance', '+14 to Strength'];
  assert.deepEqual(tiersOf(RING, lines), ['T3/9', 'T4/8', 'T2/12', 'T1/8', 'T3/8', 'T6/8']);
  const [{ family, ...mana }] = find(RING, lines)[2];
  assert.deepEqual(tiers.family(family), { affix: 'prefix', texts: ['# to maximum Mana'], isLess: [false] });
  assert.deepEqual(mana, { best: 2, worst: 2, of: 12, isSure: true, isPart: false, affix: 'prefix', range: [[150, 164]], top: [[165, 179]] });
  assert.deepEqual(tiersOf({ type: 'Twig Focus', category: 'armour.focus' }, ['+156 to maximum Mana']), ['T1/11'], 'the same is the best on a focus');
});

test('a sum has the tiers of both modifiers in it', () => {
  const lines = ['199% increased Physical Damage', '+77 to Accuracy Rating', 'Adds 14 to 26 Physical Damage', '18% increased Attack Speed'];
  const [physical, accuracy, , speed] = find(STAFF, lines);
  assert.equal(inShort(physical), 'T2/8 + T5/8', '155 to 169% and 35 to 44%, as none gives more than 179%');
  assert.deepEqual(physical.map(({ range, isPart }) => [range, isPart]), [[[[155, 169]], true], [[[35, 44]], true]]);
  assert.deepEqual([inShort(accuracy), inShort(speed), speed[0].isPart], ['T5/8', 'T4/8', false], 'the 35 to 44% come with 73 to 97 accuracy');
  assert.equal(tiersOf(STAFF, lines.toSpliced(2, 1))[0], 'T1-2/8 + T5-7/8', 'with room for another prefix, that could have some of the accuracy');
});

test('a modifier can have two lines', () => {
  const lines = ['+47 to Accuracy Rating', '15% increased Light Radius'];
  assert.deepEqual(find(TRAP, lines).map(([tier]) => [inShort([tier]), tier.affix]), [['T1/3', 'suffix'], ['T1/3', 'suffix']]);
  assert.deepEqual(find(TRAP, lines.slice(0, 1)).map(([tier]) => [inShort([tier]), tier.affix]), [['T9/10', 'prefix']], 'without the light it is another one');
  assert.deepEqual(tiersOf({ ...TRAP, unread: ['i5% incrased liqht radus'] }, lines.slice(0, 1)), ['T1?/3'], 'or that couldn’t be read');
});

test('says so if several tiers are possible, or if it is a guess', () => {
  const damage = ['Adds 14 to 26 Physical Damage'];
  assert.deepEqual(tiersOf(STAFF, damage), ['T5-6/9'], '10 to 18 and 14 to 26, or 14 to 20 and 21 to 34');
  assert.deepEqual(tiersOf({ ...STAFF, properties: { requiredLevel: 26 } }, damage), ['T6/9'], 'the better one would require more');
  assert.deepEqual(tiersOf({ ...STAFF, properties: { requiredLevel: 2 } }, damage), ['T5-6/9'], 'that level can’t be right');
  const armour = find({ type: 'Trailblazer Armour', category: 'armour.chest' }, ['63% increased Armour and Evasion', '+17 to Armour', '+20 to Evasion Rating', '+38 to Spirit']);
  assert.deepEqual(armour.map((found) => found.map(({ isSure }) => isSure)), [[false, false], [true], [true], [false]], 'there are many ways to get to 63%');
});

test('counts what raises the rolls of a modifier', () => {
  const life = ['+144 to maximum Life', '+31% to Fire Resistance'];
  assert.deepEqual(tiersOf(AMULET, life), ['T1/9', 'T3/8']);
  assert.deepEqual(tiersOf({ ...AMULET, properties: { quality: 20, qualityOf: 'life' } }, life), ['T2/9', 'T3/8'], '120 and a fifth of that');
  assert.deepEqual(tiersOf({ ...AMULET, properties: { quality: 20, qualityOf: 'fire' } }, life), ['T1/9', 'T4/8']);
  assert.deepEqual(tiersOf({ ...AMULET, properties: { quality: 20 } }, life), ['T1/9', 'T3/8']);
  const regeneration = (value) => find({ ...AMULET, properties: { quality: 20, qualityOf: 'life' } }, [`${value} Life Regeneration per second`])[0];
  assert.deepEqual(regeneration(24.2).map(({ best, range, top }) => [best, range, top]), [[3, [[21.7, 27.6]], [[34.9, 39.6]]]], '18.1 to 23 and a fifth of that');
  assert.equal(inShort(regeneration(2.4)), 'T10/10', '1 to 2 can be 1.9 as well');
});

test('goes by what can be rolled if the tooltip says so', () => {
  const lines = ['173(170-179)% increased Physical Damage', '78(75-79)% increased Physical Damage', '+175(175-200) to Accuracy Rating', '+5 to Level of all Melee Skills'];
  assert.deepEqual(find(STAFF, lines).map(([tier]) => [inShort([tier]), tier.isPart]), [['T1/8', false], ['T1/8', false], ['T1/8', false], ['T1/4', false]], 'the second is the best that comes with accuracy');
  const quality = { quality: 20, qualityOf: 'life' };
  assert.deepEqual(tiersOf({ ...AMULET, properties: quality }, ['+144(140-159) to maximum Life']), ['T1/9'], 'the value is without the quality then');
  assert.deepEqual(tiersOf(AMULET, ['+144(130-150) to maximum Life']), ['T1/9'], 'by the value if there is no such tier');
});

test('leaves out what it can’t tell, and only that', () => {
  assert.deepEqual(tiersOf(RING, ['+1567 to maximum Mana', '+31% to Lightning Resistance']), ['', 'T3/8'], 'misread');
  assert.deepEqual(tiersOf(RING, ['30% increased Movement Speed', '+31% to Lightning Resistance']), ['', 'T3/8'], 'rings don’t have that');
  assert.deepEqual(tiersOf(RING, ['+31% to Lightning Resistance', '+41% to Lightning Resistance', '+14 to Strength']), ['', '', 'T6/8'], 'which of the two is which?');
  for (const item of [{ rarity: 'unique' }, { rarity: 'normal' }, { sanctified: true }, { type: null, category: 'map.waystone' }, { type: null, category: null }]) {
    assert.deepEqual(tiersOf({ ...RING, ...item }, ['+156 to maximum Mana']), [''], JSON.stringify(item));
  }
  assert.deepEqual(tiersOf({ ...RING, type: null }, ['+156 to maximum Mana']), ['T2/12'], 'a base that isn’t in the table is like the others of its kind');
});

test('knows how many tiers there are', () => {
  assert.equal(tiers.count('# to maximum Mana', RING), 12);
  assert.equal(tiers.count('# to maximum Mana', { type: 'Some New Ring', category: 'accessory.ring' }), 12);
  assert.equal(tiers.count('#% increased Movement Speed', RING), 0);
  assert.equal(tiers.count('#% increased Fire Damage', { type: 'Ruby', category: 'jewel' }), 1);
});

test('the table fits the list of names, and better tiers are better', () => {
  const { kinds, bases, combinations, families } = items.tiers;
  const types = new Set(items.names.types);
  const known = Object.keys(bases).filter((base) => types.has(base));
  assert.ok(known.length > Object.keys(bases).length * 0.9, 'a few are only in one of them');
  assert.ok([...Object.values(bases), ...combinations.flat()].every((kind) => kinds[kind]));
  for (const { affix, texts, tiers: all } of families) {
    assert.ok(['prefix', 'suffix'].includes(affix));
    for (const text of texts) assert.equal(lexicon.findStat(text.replaceAll('#', '5'))?.text, text);
    for (const [, ranges, combination] of all) {
      assert.ok(combinations[combination] && ranges.length === texts.length, texts[0]);
      assert.ok(ranges.flat().every(([low, high]) => low <= high), texts[0]);
    }
    assert.deepEqual(all.map(([level]) => level), all.map(([level]) => level).toSorted((a, b) => b - a), texts[0]);
  }
});

test('lists what an item can get, with the tiers that its level allows', () => {
  const possible = (item) => tiers.possible({ rarity: 'rare', properties: {}, unread: [], mods: [], ...item });
  const ring = possible(RING);
  const mana = ring.find(({ texts }) => String(texts) === '# to maximum Mana');
  assert.deepEqual([mana.affix, mana.isDesecrated, mana.tiers.length, mana.tiers[0]], ['prefix', false, 12, { number: 1, ranges: [[[165, 179]]] }]);
  assert.deepEqual(tiers.family(mana.id).texts, mana.texts);
  const low = possible({ ...RING, properties: { itemLevel: 20 } }).find(({ id }) => id === mana.id);
  assert.deepEqual(low.tiers, mana.tiers.slice(-low.tiers.length));
  assert.ok(low.tiers[0].number > 1);
  assert.ok(ring.some(({ isDesecrated }) => isDesecrated));
  assert.ok(!ring.some(({ texts }) => /increased Physical Damage/.test(texts)), 'that is for weapons');

  // The name of a base may be new, but what is on the item says which ones it can be.
  const unknown = (...lines) => possible({ type: 'Brand New Boots', category: 'armour.boots', properties: { evasion: 200 }, mods: lines.map((line) => ({ ...lexicon.findStat(line), source: 'explicit' })) });
  const increases = unknown('50% increased Evasion Rating').flatMap(({ texts }) => texts).filter((text) => /^#% increased .*(Armour|Evasion|Energy Shield)/.test(text));
  assert.deepEqual([...new Set(increases)], ['#% increased Evasion Rating']);
  assert.deepEqual(possible({ type: 'Something', category: 'no such thing' }), []);
});
