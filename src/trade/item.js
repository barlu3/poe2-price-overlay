// Turns the lines of a tooltip into an item: what it is called, what kind it is, what it can do.
//
// Everything is checked against the names that exist (see lexicon.js). A line that is not among
// them, like the flavour text of a unique, is left out rather than guessed at.

import { distance, plain, tellApart } from './lexicon.js';

// What the game calls a kind of item -> the trade site's category
const CATEGORIES = {
  amulet: 'accessory.amulet',
  belt: 'accessory.belt',
  ring: 'accessory.ring',
  'body armour': 'armour.chest',
  boots: 'armour.boots',
  gloves: 'armour.gloves',
  helmet: 'armour.helmet',
  shield: 'armour.shield',
  'tower shield': 'armour.towershield',
  targe: 'armour.targe',
  'crest shield': 'armour.crestshield',
  buckler: 'armour.buckler',
  focus: 'armour.focus',
  quiver: 'armour.quiver',
  bow: 'weapon.bow',
  crossbow: 'weapon.crossbow',
  claw: 'weapon.claw',
  dagger: 'weapon.dagger',
  flail: 'weapon.flail',
  spear: 'weapon.spear',
  sceptre: 'weapon.sceptre',
  wand: 'weapon.wand',
  staff: 'weapon.staff',
  quarterstaff: 'weapon.warstaff',
  talisman: 'weapon.talisman',
  trap: 'weapon.trap',
  'one hand axe': 'weapon.oneaxe',
  'one hand mace': 'weapon.onemace',
  'one hand sword': 'weapon.onesword',
  'two hand axe': 'weapon.twoaxe',
  'two hand mace': 'weapon.twomace',
  'two hand sword': 'weapon.twosword',
  jewel: 'jewel',
  charm: 'flask.charm',
  'life flask': 'flask.life',
  'mana flask': 'flask.mana',
  relic: 'sanctum.relic',
  tablet: 'map.tablet',
  waystone: 'map.waystone',
};

// What an item has right below its name: the above, or this for all others, such as currency, runes, flasks,
// what opens a trial, and logbooks, which are a kind of their own.
const KINDS = { ...CATEGORIES, 'stack size': true, flask: true, 'area level': true, 'expedition logbook': true };

const RARITY_OF_COLOUR = { neutral: 'normal', magic: 'magic', rare: 'rare', unique: 'unique', currency: 'currency', quest: 'quest' };

// Properties that matter for the price, as they start in the tooltip.
const PROPERTIES = {
  quality: 'quality',
  'item level': 'itemLevel',
  armour: 'armour',
  'evasion rating': 'evasion',
  'energy shield': 'energyShield',
  'runic ward': 'runicWard',
  'block chance': 'block',
  spirit: 'spirit',
  'physical damage': 'physicalDamage',
  'elemental damage': 'elementalDamage',
  'fire damage': 'fireDamage',
  'cold damage': 'coldDamage',
  'lightning damage': 'lightningDamage',
  'chaos damage': 'chaosDamage',
  'critical hit chance': 'critical',
  'attacks per second': 'attacksPerSecond',
  'reload time': 'reloadTime',
  'stack size': 'stack',
  level: 'level',
  'waystone tier': 'tier',
};

// Ornaments and the like are sometimes read as text of up to this many letters.
const SPECKS = 7;

const FLAGS = { corrupted: 'corrupted', 'twice corrupted': 'corrupted', mirrored: 'mirrored', unidentified: 'unidentified', sanctified: 'sanctified' };

/**
 * @param lines    from readTooltip(): [{ text, colour, inFrame, startsSection }]
 * @param lexicon  the names and modifiers to check them against
 * @returns the item, or null if there is none with such a name:
 *   { rarity, name, type, category, properties: { quality: 20, ... }, corrupted, unidentified, ...,
 *     mods: [{ text, stats, values, source }], unread: [text] }
 *   The source of a modifier is "implicit" (comes with the kind of item), "added" (a rune or
 *   enchantment) or "explicit" (all others, crafted ones as well). It also has "ranges" if the
 *   tooltip says what can be rolled. "unread" has the modifiers that the list doesn't know, apart
 *   from added ones
 */
export function readItem(lines, lexicon) {
  const title = lines.filter((line) => line.inFrame);
  const body = lines.filter((line) => !line.inFrame);
  if (!title.length) return null;

  const rarity = RARITY_OF_COLOUR[title[0].colour] ?? 'normal';
  const item = { rarity, name: null, type: null, category: null, properties: {}, mods: [], unread: [] };
  readBody(item, body, lexicon);
  return readTitle(item, title.map((line) => line.text), lexicon) ? item : null;
}

/**
 * What a single line of a tooltip says about what the item is.
 * @returns "gem" or "item" if it is the name of one, "class" if it is what other items have right below
 *          their name, such as "Boots", "Boots: Item Level 83" or "Stack Size: 3/20", or null
 */
export function kindOf(text, lexicon) {
  const label = plain(text).split(':')[0];
  const type = lexicon.findType(text);
  // "Spar" is a gem, not a misread "Spear". But "Ring" is in both lists, and it is the kind of all rings.
  const isName = type && plain(type.type) === plain(text) && !Object.hasOwn(KINDS, label);
  if (!isName && lookUp(KINDS, label)) return 'class';
  if (type) return type.isGem ? 'gem' : 'item';
  return lexicon.findUnique(text) ? 'item' : null;
}

/**
 * An offer on the trade site as an item, to compare it with the one in front of the player.
 * @param offer  from TradeSite.offers()
 * @param like   the player's item, which is of the same kind
 */
export function readOffered({ properties, mods, isCorrupted }, { rarity, category }, lexicon) {
  const item = { rarity, category, properties: {}, mods: [], corrupted: isCorrupted };
  for (const line of properties) readProperty(item, line);
  for (const { text, source } of mods) {
    const mod = lexicon.findStat(text);
    // The site makes no spelling mistakes. What isn't exactly in the list isn't in it.
    if (mod?.isExact) item.mods.push({ ...mod, source });
  }
  return item;
}

function readTitle(item, [first, second], lexicon) {
  // Gems are the only items without a frame, and their names aren't in the colour of a rarity.
  const gem = second ? null : lexicon.findType(first);
  if (gem?.isGem) {
    Object.assign(item, { rarity: 'gem', type: gem.type });
    return true;
  }

  if (item.rarity === 'unique') {
    // An unidentified unique only shows its base. Some bases belong to a single unique.
    const found = second ? lexicon.findUnique(first, second) : lexicon.uniquesOf(lexicon.findType(first)?.type);
    if (!found?.length) return false;
    // Many uniques exist on more than one base, so it is the tooltip that knows this one's.
    item.type = lexicon.findType(second ?? first)?.type ?? found[0].type;
    const names = [...new Set(found.map(({ name }) => name))];
    if (names.length === 1) item.name = names[0];
    else item.candidates = names;
    return true;
  }

  // The name of a rare item is random. Only the line below it says what it is.
  const isNamed = item.rarity === 'rare' && Boolean(second);
  const found = isNamed ? lexicon.findType(second) : (lexicon.findType(first) ?? lexicon.findTypeInside(first));
  if (isNamed) item.name = first.replace(/\b(?<!')[a-z]/g, (letter) => letter.toUpperCase());
  // Rare equipment is compared by its kind and modifiers, so that works without the exact base.
  if (!found) return isNamed && item.category !== null;
  item.type = found.type;
  return true;
}

function readBody(item, lines, lexicon) {
  // The first line names the kind of item. With Alt held it reads "Boots: Item Level 83".
  item.category = lookUp(CATEGORIES, plain(lines[0]?.text ?? '').split(':')[0]) ?? null;

  const unread = [];
  let section = 0;
  for (let i = 0; i < lines.length; ) {
    const { text, colour, startsSection } = lines[i];
    if (startsSection) section++;
    const flag = lookUp(FLAGS, plain(text));
    let used = 1;
    if (flag) item[flag] = true;
    else if (i === 0 && item.category && !text.includes(':')) used = 1; // just "Boots"
    // Text in the colour of uniques is their story, not something they do.
    else if (!readProperty(item, text) && colour !== 'unique') {
      const found = readMod(lines.slice(i, i + 4), lexicon);
      const place = { section, isPale: colour === 'pale' };
      if (found) {
        used = found.used;
        item.mods.push({ ...found.mod, ...place });
      } else if (colour !== 'neutral' && text.match(/[a-z]/g)?.length > SPECKS) unread.push({ text, ...place }); // white text is instructions
    }
    i += used;
  }

  // The game writes runes and enchantments in a paler blue than what an item rolled. Modifiers that
  // were crafted onto it are just as pale, but they are its own. What tells them apart is the place:
  // runes and enchantments stand above all others, crafted modifiers among them.
  const top = Math.min(...item.mods.filter(({ isPale }) => !isPale).map((mod) => mod.section));
  const isAdded = (one) => one.isPale && one.section < top;
  item.unread = unread.filter((one) => !isAdded(one)).map(({ text }) => text);

  // What comes with the kind of item stands in a section of its own, above everything rolled.
  const own = item.mods.filter((mod) => !isAdded(mod));
  const isAlone = own.every((mod) => mod.section === own[0].section);
  const isImplicit = (mod) => mod.section === own[0].section && (!isAlone || item.rarity === 'normal');
  for (const mod of item.mods) mod.source = isAdded(mod) ? 'added' : isImplicit(mod) ? 'implicit' : 'explicit';
  for (const mod of item.mods) {
    delete mod.section;
    delete mod.isPale;
  }
}

/** What a word stands for, even with a misread letter in it, or two if it is long. */
function lookUp(table, text) {
  if (Object.hasOwn(table, text)) return table[text];
  let nearest = null;
  let least = Infinity;
  for (const word of Object.keys(table)) {
    const limit = word.length < 5 ? 0 : word.length < 10 ? 1 : 2;
    const wrong = distance(text, word, limit);
    if (wrong <= limit && wrong < least) [nearest, least] = [word, wrong];
  }
  return nearest === null ? undefined : table[nearest];
}

/** "Quality: +20%", "Physical Damage: 24-51", or "Item Level 83" behind the kind of item. */
function readProperty(item, line) {
  const text = tellApart(plain(line));
  if (text.startsWith('requires')) {
    const [, required] = text.match(/level (\d+)/) ?? [];
    if (required) item.properties.requiredLevel = Number(required);
    return true;
  }
  const level = text.match(/item level:? (\d+)/);
  if (level) {
    item.properties.itemLevel = Number(level[1]);
    return true;
  }
  const [, label, details, value] = text.match(/^([a-z ]+?)(?: \(([^)]*)\))?: (.*)$/) ?? [];
  const name = lookUp(PROPERTIES, label ?? '');
  if (!name) return false;
  // "Quality (Life Modifiers): +20%" on jewellery only raises those.
  if (name === 'quality' && details) item.properties.qualityOf = details.replace(/ modifiers$/, '');
  const numbers = (value.match(/\d+(?:[.,]\d+)*/g) ?? []).map((number) => Number(number.replace(/,(?=\d{3})/g, '')));
  if (numbers.length) item.properties[name] = numbers.length > 1 ? numbers : numbers[0];
  return true;
}

/** A modifier may be broken into several lines. The longest combination that exists is the right one. */
function readMod(lines, lexicon) {
  let limit = 1;
  while (limit < lines.length && lines[limit].colour === lines[0].colour && !lines[limit].startsSection) limit++;
  let nearest = null;
  for (let used = limit; used > 0; used--) {
    const text = lines.slice(0, used).map((line) => line.text).join(' ');
    const mod = lexicon.findStat(text);
    if (!mod) continue;
    const ranges = text.includes('(') && lexicon.findRanges(text);
    const found = { mod: ranges ? { ...mod, ranges } : mod, used };
    if (mod.isExact) return found;
    // White text is mostly instructions. Those must not pass for a modifier that sounds similar.
    if (lines[0].colour !== 'neutral') nearest ??= found;
  }
  return nearest;
}
