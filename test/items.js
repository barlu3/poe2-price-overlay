// Real items as the reader returns them, taken from screenshots, and the names they are checked
// against. The numbers in brackets are the ranges the game shows while Alt is held.

import { readFileSync } from 'node:fs';

export const names = JSON.parse(readFileSync(new URL('../assets/names.json', import.meta.url), 'utf8'));
export const tiers = JSON.parse(readFileSync(new URL('../assets/tiers.json', import.meta.url), 'utf8'));

const line = (inFrame) => (colour, text, startsSection = false) => ({ text, colour, inFrame, startsSection, confidence: 1 });
const title = (colour, text) => line(true)(colour, text, true);
const name = line(true);
const row = line(false);
const section = (colour, text) => row(colour, text, true);

export const uniqueHelmet = [
  title('unique', "atziri's disdain"),
  name('unique', 'gold circlet'),
  section('neutral', 'helmet'),
  row('neutral', 'energy shield: 58'),
  section('neutral', 'requires: level 40, 74 int'),
  section('magic', '+58 to maximum mana'),
  row('magic', '16% increased rarity of items found'),
  row('magic', '18% of damage taken bypasses energy shield'),
  row('magic', 'gain 33% of maximum life as extra maximum energy shield'),
  section('red', 'corrupted'),
  section('unique', 'they screamed her name in adulation as they gave'),
  row('unique', 'their very lives. she looked on with impatience.'),
];

export const rareRing = [
  title('rare', 'cataclysm turn'),
  name('rare', 'ruby ring'),
  section('neutral', 'ring: item level 81'),
  row('magic', 'quality (fire modifiers): +20%'),
  section('neutral', 'requires: level 55'),
  section('magic', '+27(20-30)% to fire resistance'),
  section('magic', 'adds 10(6-10) to 15(12-17) physical damage to attacks'),
  row('magic', '+158(150-164) to maximum mana'),
  row('magic', 'adds 1(1-3) to 53(40-59) lightning damage to attacks'),
  row('magic', '+21(21-24) to strength'),
  row('magic', '+33(31-35)% to fire resistance'),
  row('magic', '+15(15-16)% to all elemental resistances'),
];

// The last modifier was crafted. It is as pale as the rune on the boots below, but stands elsewhere.
export const craftedRing = [
  title('rare', 'corruption grasp'),
  name('rare', 'sapphire ring'),
  section('neutral', 'ring'),
  row('neutral', 'requires: level 60'),
  section('magic', '+30% to cold resistance'),
  section('magic', 'adds 1 to 31 lightning damage to attacks'),
  row('magic', '+149 to accuracy rating'),
  row('magic', '+170 to maximum mana'),
  row('magic', '+34% to lightning resistance'),
  row('magic', 'gain 50 life per enemy killed'),
  row('pale', '+32% to cold resistance'),
];

// An offer for the one above, as in mock-trade.js. It has more kinds of things, but lacks the resistances.
export const goldRing = {
  type: 'Gold Ring',
  name: 'Cataclysm Grip',
  itemLevel: 80,
  implicits: ['14% increased Rarity of Items found'],
  mods: [
    'Adds 1 to 47 Lightning damage to Attacks',
    '+167 to Accuracy Rating',
    '+156 to maximum Mana',
    '10% increased Rarity of Items found',
    '+36% to Lightning Resistance',
    '12% increased Mana Regeneration Rate',
    '5% increased Light Radius',
  ],
};

export const rareBoots = [
  title('rare', 'havoc march'),
  name('rare', 'expert steeltoe boots'),
  section('neutral', 'boots: item level 83'),
  row('magic', 'quality: +20%'),
  row('magic', 'evasion rating: 254'),
  section('neutral', 'requires: level 70, 121 dex'),
  section('pale', '+7% to chaos resistance'),
  section('magic', '30% increased movement speed'),
  row('magic', '+36(30-39) to maximum life'),
  row('magic', '+29(19-39) to evasion rating'),
  row('magic', '+42(41-45)% to cold resistance'),
  row('magic', '20(16-20)% increased rarity of items found'),
  row('magic', '+26(24-27)% to chaos resistance'),
];

export const waystone = [
  title('rare', 'cruel control'),
  name('rare', 'waystone (tier 16)'),
  section('neutral', 'waystone'),
  row('neutral', 'waystone tier: 16'),
  row('magic', 'waystone drop chance: +265%'),
  section('magic', '59% increased magic monsters'),
  row('magic', 'players are cursed with temporal chains'),
  section('red', 'corrupted'),
  section('neutral', 'can be used in a map device, allowing you to enter'),
  row('neutral', 'a map. waystones can only be used once.'),
];

export const currency = [
  title('currency', "gemcutter's prism"),
  section('neutral', 'stack size: 15/20'),
  section('magic', 'improves the quality of a skill gem'),
  section('neutral', 'shift click to unstack.'),
];

export const gem = [
  title('pale', 'herald of thunder'),
  section('neutral', 'attack, persistent, aoe, lightning, herald, payoff'),
  section('neutral', 'level: 12'),
  row('magic', 'quality: +20%'),
  row('neutral', 'attack damage: 163%'),
  section('neutral', 'requires: level 46, 106 dex'),
];

// The ones below are made up, after the same pattern.

export const rareBow = [
  title('rare', 'doom branch'),
  name('rare', 'zealot bow'),
  section('neutral', 'bow'),
  row('magic', 'physical damage: 60-100'),
  row('magic', 'lightning damage: 2-38'),
  row('neutral', 'critical hit chance: 5%'),
  row('neutral', 'attacks per second: 1.25'),
  section('neutral', 'requires: level 60, 150 dex'),
  section('magic', '112% increased physical damage'),
  row('magic', 'adds 2 to 38 lightning damage'),
  row('magic', '+3 to level of all projectile skills'),
];

export const plainRing = [
  title('neutral', 'superior ruby ring'),
  section('neutral', 'ring: item level 82'),
  section('neutral', 'requires: level 55'),
  section('magic', '+27(20-30)% to fire resistance'),
];

export const magicBelt = [
  title('magic', "chieftain's heavy belt of the lion"),
  section('neutral', 'belt'),
  section('neutral', 'requires: level 44'),
  section('magic', '+20 to strength'),
];
