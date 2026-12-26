// Makes assets/tiers.json, which says what every kind of item can roll and in which tiers, from the
// tables that come with Path of Building. See README.md in this folder.
//
//   node dev/tiers/make.mjs <folder with Mod*.lua, Bases and LICENSE.md>

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Lexicon } from '../../src/trade/lexicon.js';
import { readTable } from './lua.mjs';

const from = process.argv[2];
const assets = path.join(import.meta.dirname, '../../assets');
const read = (...file) => readFileSync(path.join(from, ...file), 'utf8');

// The tables, and the kinds of items they are for.
const TABLES = {
  ModItem: /^(accessory|armour|weapon)/,
  ModJewel: /^jewel/,
  ModCharm: /^flask\.charm/,
  ModFlask: /^flask\.(life|mana)/,
  ModVeiled: /./, // desecrated ones
  ModBloodmarked: /./,
};
// Some modifiers need a rune in the item, which the tables treat as a tag of it.
const RUNES = { soul: /chest/, chronomancy: /boots/, marksman: /gloves/, decay: /gloves/, berserking: /helmet/, destruction: /^weapon/ };
// What Path of Building calls a kind of item -> the trade site's category, as in item.js. Everything
// else has no modifiers with tiers, or none that a player could find.
const CATEGORIES = {
  Amulet: 'accessory.amulet',
  Belt: 'accessory.belt',
  Ring: 'accessory.ring',
  'Body Armour': 'armour.chest',
  Boots: 'armour.boots',
  Gloves: 'armour.gloves',
  Helmet: 'armour.helmet',
  'Tower Shield': 'armour.towershield',
  Targe: 'armour.targe',
  'Crest Shield': 'armour.crestshield',
  Buckler: 'armour.buckler',
  Focus: 'armour.focus',
  Quiver: 'armour.quiver',
  Bow: 'weapon.bow',
  Crossbow: 'weapon.crossbow',
  Claw: 'weapon.claw',
  Dagger: 'weapon.dagger',
  Flail: 'weapon.flail',
  Spear: 'weapon.spear',
  Sceptre: 'weapon.sceptre',
  Wand: 'weapon.wand',
  Staff: 'weapon.staff',
  Quarterstaff: 'weapon.warstaff',
  Talisman: 'weapon.talisman',
  Trap: 'weapon.trap',
  'One Hand Axe': 'weapon.oneaxe',
  'One Hand Mace': 'weapon.onemace',
  'One Hand Sword': 'weapon.onesword',
  'Two Hand Axe': 'weapon.twoaxe',
  'Two Hand Mace': 'weapon.twomace',
  'Two Hand Sword': 'weapon.twosword',
  Jewel: 'jewel',
  Charm: 'flask.charm',
  'Life Flask': 'flask.life',
  'Mana Flask': 'flask.mana',
};
// Jewels with a radius name the kind of passive skill first. The tables only have its number.
const RADIUS = { 1: 'Small Passive Skills in Radius also grant ', 2: 'Notable Passive Skills in Radius also grant ' };

const lexicon = new Lexicon(JSON.parse(readFileSync(path.join(assets, 'names.json'), 'utf8')));
const mods = Object.keys(TABLES).flatMap((table) => Object.values(readTable(read(`${table}.lua`))).map((mod) => ({ ...mod, table })));

// Bases that can roll the same are one kind. The game decides by tags: of those that a modifier
// lists, the first one that the base has says whether it can be there.
const weighed = new Set(mods.flatMap(({ weightKey }) => weightKey));
const kinds = new Map(); // "accessory.ring ring" -> { number, category, tags }
const bases = {};
for (const file of readdirSync(path.join(from, 'Bases')).sort()) {
  for (const { name, type, subType, tags } of Object.values(readTable(read('Bases', file)))) {
    const category = CATEGORIES[type === 'Flask' ? `${subType} Flask` : type];
    if (!category) continue;
    const own = Object.keys(tags).filter((tag) => weighed.has(tag)).sort();
    const key = [category, ...own].join(' ');
    const runes = Object.keys(RUNES).filter((tag) => RUNES[tag].test(category));
    if (!kinds.has(key)) kinds.set(key, { number: kinds.size, category, tags: new Set([...own, ...runes]) });
    const { number } = kinds.get(key);
    // The few that share a name are of the same kind, but for one that is only found as a unique.
    bases[name] ??= number;
  }
}
const canRoll = ({ table, weightKey, weightVal }, { category, tags }) => TABLES[table].test(category) && weightVal[weightKey.findIndex((tag) => tags.has(tag))] > 0;

// All tiers of a modifier are one family, and an item can only have one of them. Those that need a
// rune have their own tiers.
const families = new Map();
const unknown = [];
for (const mod of mods) {
  const on = [...kinds.values()].filter((kind) => canRoll(mod, kind)).map(({ number }) => number);
  if (!on.length) continue;
  const stats = statsOf(mod);
  if (!stats) {
    unknown.push(mod.lines.join(' / '));
    continue;
  }
  const texts = stats.map(({ text }) => text);
  const rune = mod.weightKey.find((tag) => tag in RUNES);
  const key = JSON.stringify([mod.table, rune, mod.group, mod.type, texts]);
  if (!families.has(key)) families.set(key, { affix: mod.type.toLowerCase(), tags: mod.modTags, texts, tiers: [] });
  families.get(key).tiers.push({ level: mod.level, ranges: stats.map(({ ranges }) => ranges), on: on.join() });
}

// The same few combinations of kinds come again and again.
const combinations = [...new Set([...families.values()].flatMap(({ tiers }) => tiers.map(({ on }) => on)))].sort();
const entries = [...families.values()].map(({ tiers, ...family }) => ({
  ...family,
  // The best one first, as the game counts them.
  tiers: tiers.sort((a, b) => b.level - a.level).map(({ level, ranges, on }) => [level, ranges, combinations.indexOf(on)]),
}));

const tiers = { kinds: [...kinds.values()].map(({ category }) => category), bases, combinations: combinations.map((on) => on.split(',').map(Number)), families: entries };
const text = Object.entries(tiers).map(([key, value]) => `"${key}": ${oneEntryPerLine(value)}`);
writeFileSync(path.join(assets, 'tiers.json'), `{\n${text.join(',\n')}\n}\n`);
const license = read('LICENSE.md').split(/^\*{10,}$/m)[1].trim();
writeFileSync(path.join(assets, 'tiers-license.txt'), `tiers.json is made from the item and modifier tables of Path of Building\nhttps://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2\n\nMIT License\n\n${license}\n`);

console.log(Object.entries(tiers).map(([key, value]) => `${key}: ${Object.keys(value).length}`).join(', '));
if (unknown.length) console.log(`Left out, as names.json doesn't have them:\n  ${unknown.join('\n  ')}`);

/** What a modifier changes, in the words of the trade site: [{ text, ranges: [[lowest, highest]] }], or null */
function statsOf({ lines, nodeType }) {
  const prefixed = nodeType ? [RADIUS[nodeType] + lines[0], ...lines.slice(1)] : lines;
  const stats = prefixed.map(statOf);
  if (stats.every(Boolean)) return stats;
  // One text can be broken into two lines.
  const whole = statOf(prefixed.join(' '));
  return whole && [whole];
}

function statOf(line) {
  const at = (end) => lexicon.findStat(line.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (_, ...ends) => ends[end]));
  const [low, high] = [at(0), at(1)];
  if (!low?.isExact || !high?.isExact || low.text !== high.text) return null;
  return { text: low.text, ranges: low.values.map((value, i) => [value, high.values[i]].sort((a, b) => a - b)) };
}

/** So that a change to the file shows what is new. */
function oneEntryPerLine(value) {
  if (Array.isArray(value)) return `[\n${value.map((one) => JSON.stringify(one)).join(',\n')}\n]`;
  return `{\n${Object.entries(value).map(([key, one]) => `${JSON.stringify(key)}: ${JSON.stringify(one)}`).join(',\n')}\n}`;
}
