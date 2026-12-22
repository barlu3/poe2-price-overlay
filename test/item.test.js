import assert from 'node:assert/strict';
import test from 'node:test';
import { readItem } from '../src/trade/item.js';
import { Lexicon, distance, template } from '../src/trade/lexicon.js';
import * as items from './items.js';
import { tradeLists } from './mock-trade.js';

const lexicon = new Lexicon(tradeLists);
const read = (lines) => readItem(lines, lexicon);
const mods = (item, source) => item.mods.filter((mod) => mod.source === source).map(({ text, values }) => [text, ...values]);

test('reads a unique item, without taking its story for modifiers', () => {
  const item = read(items.uniqueHelmet);
  assert.equal(item.rarity, 'unique');
  assert.equal(item.name, "Atziri's Disdain");
  assert.equal(item.type, 'Gold Circlet');
  assert.equal(item.properties.energyShield, 58);
  assert.equal(item.corrupted, true);
  assert.equal(item.mods.length, 4);
  assert.deepEqual(item.unread, []);
});

test('tells what comes with a ring from what was rolled on it', () => {
  const item = read(items.rareRing);
  assert.equal(item.type, 'Ruby Ring');
  assert.equal(item.name, 'Cataclysm Turn');
  assert.equal(item.properties.itemLevel, 81);
  assert.deepEqual(mods(item, 'implicit'), [['#% to Fire Resistance', 27]]);
  assert.deepEqual(mods(item, 'explicit'), [
    ['Adds # to # Physical Damage to Attacks', 10, 15],
    ['# to maximum Mana', 158],
    ['Adds # to # Lightning damage to Attacks', 1, 53],
    ['# to Strength', 21],
    ['#% to Fire Resistance', 33],
    ['#% to all Elemental Resistances', 15],
  ]);
});

test('reads a rare item whose base is not on the list, and its rune', () => {
  const item = read(items.rareBoots.map((line) => (line.text === 'expert steeltoe boots' ? { ...line, text: 'some new boots' } : line)));
  assert.equal(item.type, null);
  assert.equal(item.category, 'armour.boots');
  assert.deepEqual(mods(item, 'added'), [['#% to Chaos Resistance', 7]]);
  assert.equal(mods(item, 'implicit').length, 0);
  assert.equal(mods(item, 'explicit').length, 6);
});

test('reads currency, gems, waystones, plain and magic items', () => {
  const currency = read(items.currency);
  assert.equal(currency.type, "Gemcutter's Prism");
  assert.deepEqual(currency.properties.stack, [15, 20]);

  const gem = read(items.gem);
  assert.equal(gem.rarity, 'gem');
  assert.deepEqual([gem.properties.level, gem.properties.quality], [12, 20]);

  assert.equal(read(items.waystone).type, 'Waystone (Tier 16)');

  const plain = read(items.plainRing);
  assert.deepEqual([plain.rarity, plain.type], ['normal', 'Ruby Ring']);
  assert.equal(mods(plain, 'implicit').length, 1);

  const magic = read(items.magicBelt);
  assert.deepEqual([magic.rarity, magic.type], ['magic', 'Heavy Belt']);
});

test('a name that is nothing the trade site knows is no item', () => {
  const [title, ...rest] = items.currency;
  assert.equal(read([{ ...title, text: 'something else entirely' }, ...rest]), null);
  assert.equal(read(rest), null);
});

test('an unidentified unique is known if only one has that base', () => {
  const unknown = (base) => read([{ ...items.uniqueHelmet[0], text: base }, items.uniqueHelmet[2], { ...items.uniqueHelmet[9], text: 'unidentified' }]);
  assert.equal(unknown('heavy belt').name, 'Headhunter');
  const helmet = unknown('gold circlet');
  assert.equal(helmet.name, null);
  assert.deepEqual(helmet.candidates, ["Atziri's Disdain", 'Crown of the Pale King']);
});

test('forgives misread letters', () => {
  assert.equal(lexicon.findStat('+58 to maxirnum mana').text, '# to maximum Mana');
  assert.equal(lexicon.findUnique("atzir's disdaln", 'gold circlet')[0].name, "Atziri's Disdain");
  assert.equal(lexicon.findTypeInside('superior rvby ring').type, 'Ruby Ring');
  // Hardly a letter is right, but the base has only two uniques.
  assert.equal(lexicon.findUnique('atjins oisdain', 'gold circlet')[0].name, "Atziri's Disdain");
  assert.equal(lexicon.findUnique('atjins oisdain', 'nothing known'), null);
});

test('knows a label with a misread letter in it', () => {
  const wrong = { 'boots: item level 83': 'bools: item level 83', 'quality: +20%': 'qualiyy: +20%', 'evasion rating: 254': 'evasionn ratinq: 254' };
  const boots = read(items.rareBoots.map((line) => ({ ...line, text: wrong[line.text] ?? line.text })));
  assert.equal(boots.category, 'armour.boots');
  assert.deepEqual(boots.properties, { itemLevel: 83, quality: 20, evasion: 254 });
  const helmet = read(items.uniqueHelmet.map((line) => ({ ...line, text: line.text.replace('corrupted', 'corrupten') })));
  assert.equal(helmet.corrupted, true);
  // "Mana Cost" is another label, not a misread one.
  assert.deepEqual(read([...items.gem, { ...items.gem.at(-1), text: 'mana cost: 23' }]).properties, read(items.gem).properties);
});

test('never guesses numbers', () => {
  assert.equal(lexicon.findType('waystone (tier 15)'), null);
  assert.equal(lexicon.findType('waystone (tier 16)').type, 'Waystone (Tier 16)');
  // "3 additional Arrows" is part of the text of that modifier, 2 would be another one.
  assert.ok(lexicon.findStat('bow attacks fire 3 additional arrows'));
  assert.equal(lexicon.findStat('bow attacks fire 2 additional arrows'), null);
  assert.deepEqual(template('+1o(8-l2)% to X').numbers, [10]);
});

test('turns "reduced" into a negative "increased"', () => {
  assert.deepEqual(lexicon.findStat('10% reduced light radius').values, [-10]);
});

test('counts the differences between two texts', () => {
  assert.equal(distance('ruby', 'ruby'), 0);
  assert.equal(distance('ruby', 'rby'), 1);
  assert.equal(distance('ruby', 'topaz', 2), Infinity);
});
