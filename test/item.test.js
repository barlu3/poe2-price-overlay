import assert from 'node:assert/strict';
import test from 'node:test';
import { kindOf, readItem, readOffered } from '../src/trade/item.js';
import { Lexicon, distance, namesIn, template } from '../src/trade/lexicon.js';
import * as items from './items.js';

const lexicon = new Lexicon(items.names);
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

test('reads what is said about the rolls while Alt is held', () => {
  const { mods: found, properties } = read(items.rareRing);
  assert.deepEqual(properties, { itemLevel: 81, quality: 20, qualityOf: 'fire', requiredLevel: 55 });
  assert.deepEqual(found.map(({ ranges }) => ranges), [[[20, 30]], [[6, 10], [12, 17]], [[150, 164]], [[1, 3], [40, 59]], [[21, 24]], [[31, 35]], [[15, 16]]]);
  assert.ok(read(items.craftedRing).mods.every((mod) => !('ranges' in mod)));
  assert.deepEqual(lexicon.findRanges('25(30-20)% reduced Attribute Requirements'), [[-30, -20]]);
  assert.deepEqual(lexicon.findRanges('+l4(l3-l6) to Strength'), [[13, 16]], 'with misread digits');
  assert.equal(lexicon.findRanges('Waystone (Tier 16)'), null);
});

test('knows the kinds of shields, and traps', () => {
  const kinds = { 'tower shield': 'armour.towershield', targe: 'armour.targe', 'crest shield': 'armour.crestshield', buckler: 'armour.buckler', trap: 'weapon.trap' };
  const rows = Object.keys(kinds).map((kind) => read(items.craftedRing.map((line) => ({ ...line, text: { 'sapphire ring': 'some new base', ring: kind }[line.text] ?? line.text }))));
  assert.deepEqual(rows.map(({ category }) => category), Object.values(kinds));
});

test('reads a rare item whose base is not on the list, and its rune', () => {
  const item = read(items.rareBoots.map((line) => (line.text === 'expert steeltoe boots' ? { ...line, text: 'some new boots' } : line)));
  assert.equal(item.type, null);
  assert.equal(item.category, 'armour.boots');
  assert.deepEqual(mods(item, 'added'), [['#% to Chaos Resistance', 7]]);
  assert.equal(mods(item, 'implicit').length, 0);
  assert.equal(mods(item, 'explicit').length, 6);
});

test('a crafted modifier belongs to the item, though it is as pale as a rune', () => {
  const ring = read(items.craftedRing);
  assert.deepEqual(mods(ring, 'implicit'), [['#% to Cold Resistance', 30]]);
  assert.deepEqual(mods(ring, 'explicit').at(-1), ['#% to Cold Resistance', 32]);
  assert.deepEqual([mods(ring, 'explicit').length, mods(ring, 'added').length], [6, 0]);

  const [last, ...others] = items.craftedRing.toReversed();
  const only = read([...others.toReversed().slice(0, 5), { ...last, startsSection: true }]);
  assert.deepEqual([mods(only, 'implicit').length, mods(only, 'explicit').length], [1, 1], 'also if nothing else was rolled');
  const above = others.toReversed().toSpliced(4, 0, { ...last, startsSection: true });
  assert.deepEqual(mods(read(above), 'added'), [['#% to Cold Resistance', 32]], 'runes stand above the rest');
});

test('reads currency, gems, waystones, plain and magic items', () => {
  const currency = read(items.currency);
  assert.equal(currency.type, "Gemcutter's Prism");
  assert.deepEqual(currency.properties.stack, [15, 20]);

  const gem = read(items.gem);
  assert.equal(gem.rarity, 'gem');
  // Whatever the colour of its name is, or seems to be in front of its icon
  for (const colour of ['neutral', 'magic', 'rare', 'unique', 'currency']) assert.equal(read([{ ...items.gem[0], colour }, ...items.gem.slice(1)]).rarity, 'gem', colour);
  assert.deepEqual([gem.properties.level, gem.properties.quality], [12, 20]);

  assert.equal(read(items.waystone).type, 'Waystone (Tier 16)');

  const plain = read(items.plainRing);
  assert.deepEqual([plain.rarity, plain.type], ['normal', 'Ruby Ring']);
  assert.equal(mods(plain, 'implicit').length, 1);

  const magic = read(items.magicBelt);
  assert.deepEqual([magic.rarity, magic.type], ['magic', 'Heavy Belt']);
});

test('keeps the modifiers it doesn’t know, but not instructions or specks', () => {
  const like = (colour, text) => ({ ...items.rareRing.at(-1), colour, text });
  const above = items.rareRing.findIndex(({ text }) => text.endsWith('to fire resistance'));
  const item = read([
    ...items.rareRing.slice(0, above),
    { ...like('pale', '20% increased gizmo speed from a rune'), startsSection: true }, // could be put on any other ring as well
    ...items.rareRing.slice(above),
    like('magic', '20% increased gizmo speed of the next league'),
    like('magic', 'y'),
    like('neutral', 'right click to do something with this ring'),
    like('pale', '20% increased gizmo speed that somebody crafted'),
  ]);
  assert.deepEqual(item.unread, ['20% increased gizmo speed of the next league', '20% increased gizmo speed that somebody crafted']);
  assert.equal(item.mods.length, read(items.rareRing).mods.length);
});

test('something with an unknown name is no item', () => {
  const [title, ...rest] = items.currency;
  assert.equal(read([{ ...title, text: 'something else entirely' }, ...rest]), null);
  assert.equal(read(rest), null);
});

test('tells what names an item from other text on the screen', () => {
  const kinds = (...lines) => lines.map((text) => kindOf(text, lexicon));
  assert.deepEqual(kinds('scouring flame', 'Herald of Thunder'), ['gem', 'gem']);
  assert.deepEqual(kinds('ruby ring', "gemcutter's prism", 'waystone (tier 16)', "atziri's disdain"), ['item', 'item', 'item', 'item']);
  // There is an item called "Ring" too, but on the screen that is mostly the line below a name.
  assert.deepEqual(kinds('Boots: Item Level 83', 'ring', 'bow', 'body armour', 'stack size: 3/20'), ['class', 'class', 'class', 'class', 'class']);
  assert.deepEqual(kinds('flask', 'area level: 75', 'expedition logbook'), ['class', 'class', 'class']);
  assert.deepEqual(kinds('stash', 'inventory', 'level: 12', 'quality: +20%', 'corrupted', ''), [null, null, null, null, null, null]);
  // One letter away from a unique, but it isn't written in the colour of one.
  assert.equal(read([{ ...items.currency[0], colour: 'neutral', text: 'quality' }]), null);
});

test('knows each name in the list, even if it is much like a kind of item', () => {
  // "Spar" is no misread "Spear", and "Mana Flare" no "Mana Flask". Rings and logbooks are kinds themselves.
  const kinds = (list) => [...new Set(list.map((name) => kindOf(name, lexicon)))];
  assert.deepEqual(kinds(items.names.gems), ['gem']);
  assert.deepEqual(kinds(items.names.types.filter((name) => !['Ring', 'Expedition Logbook'].includes(name))), ['item']);
});

test('an unidentified unique is known if only one has that base', () => {
  const unknown = (base) => read([{ ...items.uniqueHelmet[0], text: base }, items.uniqueHelmet[2], { ...items.uniqueHelmet[9], text: 'unidentified' }]);
  assert.equal(unknown('gold circlet').name, "Atziri's Disdain");
  const ring = unknown('gold ring');
  assert.deepEqual([ring.type, ring.name, ring.unidentified], ['Gold Ring', null, true]);
  assert.deepEqual(ring.candidates, ['Andvarius', 'Perandus Seal', "Ventor's Gamble"]);
});

test('takes the base of a unique from the tooltip, as many exist on several', () => {
  const helmet = read(items.uniqueHelmet.map((line) => ({ ...line, text: { "atziri's disdain": 'ab aeterno', 'gold circlet': 'runemastered grand cuisses' }[line.text] ?? line.text })));
  assert.deepEqual([helmet.name, helmet.type], ['Ab Aeterno', 'Runemastered Grand Cuisses']);
});

test('learns names that came after the list was made', () => {
  const young = new Lexicon(items.names);
  const title = (text) => [{ ...items.currency[0], text }];
  assert.equal(readItem(title('orb of the newest league'), young), null);
  assert.equal(young.findUnique("someone's new ring", 'gold ring'), null);
  young.learn(namesIn({
    items: [{ name: 'Orb of the Newest League', category: 'currency' }, { name: 'Divine Orb', category: 'currency' }, { name: "Someone's New Gem", category: 'lineagesupportgems' }],
    uniques: { items: [{ name: "Someone's New Ring", type: 'Gold Ring' }, { name: 'Andvarius', type: 'Some Other Base' }] },
  }));
  assert.equal(readItem(title('orb of the newest league'), young).type, 'Orb of the Newest League');
  assert.equal(kindOf("someone's new gem", young), 'gem');
  assert.deepEqual(young.findUnique("someone's new ring", 'gold ring'), [{ name: "Someone's New Ring", type: 'Gold Ring' }]);
  assert.equal(young.findUnique('andvarius', 'gold ring')[0].type, 'Gold Ring', 'what the list says stays');
});

test('forgives misread letters', () => {
  assert.equal(lexicon.findStat('+58 to maxirnum mana').text, '# to maximum Mana');
  assert.equal(lexicon.findUnique("atzir's disdaln", 'gold circlet')[0].name, "Atziri's Disdain");
  // "Ring" alone would be an exact match, but is another item.
  assert.equal(lexicon.findTypeInside('superior rvby ring').type, 'Ruby Ring');
  // There is a "Runeforged Imperial Greathelm" too.
  assert.equal(lexicon.findTypeInside('reinforced imperial greathelm').type, 'Imperial Greathelm');
  // Hardly a letter is right, but only one unique has that base.
  assert.equal(lexicon.findUnique('atjins oisdain', 'gold circlet')[0].name, "Atziri's Disdain");
  assert.equal(lexicon.findUnique('atjins oisdain', 'nothing known'), null);
});

test('knows a label with a misread letter in it', () => {
  const wrong = { 'boots: item level 83': 'bools: item level 83', 'quality: +20%': 'qualiyy: +20%', 'evasion rating: 254': 'evasionn ratinq: 254' };
  const boots = read(items.rareBoots.map((line) => ({ ...line, text: wrong[line.text] ?? line.text })));
  assert.equal(boots.category, 'armour.boots');
  assert.deepEqual(boots.properties, { itemLevel: 83, quality: 20, evasion: 254, requiredLevel: 70 });
  const helmet = read(items.uniqueHelmet.map((line) => ({ ...line, text: line.text.replace('corrupted', 'corrupten') })));
  assert.equal(helmet.corrupted, true);
  // "Mana Cost" is another label, not a misread one.
  assert.deepEqual(read([...items.gem, { ...items.gem.at(-1), text: 'mana cost: 23' }]).properties, read(items.gem).properties);
});

test('never guesses numbers', () => {
  assert.equal(lexicon.findType('waystone (tier 17)'), null);
  assert.equal(lexicon.findType('waystone (tier 16)').type, 'Waystone (Tier 16)');
  // Nor is a Roman one, or a gem would get the price of a cheaper one.
  assert.equal(lexicon.findType('window of opportunity'), null);
  assert.equal(lexicon.findType('window of opportunity n'), null);
  assert.equal(lexicon.findType('window of 0pportunity ll').type, 'Window of Opportunity II');
  // "2 additional" is part of the text of that modifier, 3 would be another one.
  assert.deepEqual(lexicon.findStat('10% chance for spell skills to fire 2 additional projectiles').values, [10]);
  assert.equal(lexicon.findStat('10% chance for spell skills to fire 3 additional projectiles'), null);
  // In the game's font, 0 looks like an o and 1 like an i or l. Without the 1, it would be another tier.
  assert.deepEqual(template('+1o(8-l2)% to X').numbers, [10]);
  assert.deepEqual(template('l5% increased X').numbers, [15]);
  assert.equal(lexicon.findType('waystone (tier l5)').type, 'Waystone (Tier 15)');
  assert.equal(read([...items.gem.slice(0, 1), { ...items.gem[2], text: 'level: i2' }]).properties.level, 12);
});

test('turns "reduced" into a negative "increased", unless that is how the site lists it', () => {
  const signed = (line) => {
    const { text, values, isExact } = lexicon.findStat(line);
    return [text, ...values, isExact];
  };
  assert.deepEqual(signed('10% reduced light radius'), ['#% increased Light Radius', -10, true]);
  assert.deepEqual(signed('10% increased light radius'), ['#% increased Light Radius', 10, true]);
  assert.deepEqual(signed('20% reduced flask charges used'), ['#% reduced Flask Charges used', 20, true]);
  // Two letters apart, in a long line. That must not pass for a misreading.
  assert.deepEqual(signed('25% reduced attribute requirements'), ['#% increased Attribute Requirements', -25, true]);
});

test('knows the other ways the game puts a modifier', () => {
  assert.deepEqual([1, 2].map((count) => lexicon.findStat(`+${count} charm slot${count > 1 ? 's' : ''}`)?.text), ['# Charm Slot', '# Charm Slot']);
  const arrow = lexicon.findStat('bow attacks fire an additional arrow');
  assert.equal(arrow.text, lexicon.findStat('bow attacks fire 2 additional arrows').text);
  assert.deepEqual(arrow.values, [1], 'a word can stand for the number');
});

test('reads an offer from the trade site as an item', () => {
  const offer = {
    isCorrupted: true,
    properties: ['Quality: +20%', 'Evasion Rating: 1,254', 'Movement Speed Penalty: -3%'],
    mods: [{ text: '+80 to maximum Life', source: 'explicit' }, { text: '+12% to Cold Resistance', source: 'added' }, { text: 'Something entirely new', source: 'explicit' }],
  };
  const item = readOffered(offer, read(items.rareBoots), lexicon);
  assert.deepEqual([item.rarity, item.category, item.corrupted], ['rare', 'armour.boots', true]);
  assert.deepEqual(item.properties, { quality: 20, evasion: 1254 });
  assert.deepEqual(item.mods.map(({ text, values, source }) => [text, ...values, source]), [['# to maximum Life', 80, 'explicit'], ['#% to Cold Resistance', 12, 'added']]);
});

test('counts the differences between two texts', () => {
  assert.equal(distance('ruby', 'ruby'), 0);
  assert.equal(distance('ruby', 'rby'), 1);
  assert.equal(distance('ruby', 'topaz', 2), Infinity);
});
