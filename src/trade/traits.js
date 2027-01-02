// What buyers compare about an item, and how much each of it matters for the price.
//
// The price of a rolled item hangs on two or three of its modifiers. A search that counts all of
// them alike ends up with the items that lack exactly those, because they are the cheapest. So every
// trait has a weight, and similar items have to match the heaviest ones first.
//
// Uniques are simpler. Every copy has the same modifiers, and only the rolls differ.
//
// A trait looks like this:
//   { name, value, weight, isWorse, filter | ids, limits: { near, close, wide }, inWords(limit), parts, strongest }
//   weight     from 1 on it carries the price, below that it is nice to have, and 0 means nobody
//              would ask for it
//   filter     one of the site's own filters for equipment, such as "pdps", or
//   ids        what the site calls the modifier. Any of them will do, see idsOf()
//   isWorse    for the few modifiers that are better when lower
//   limits     the least that counts as this close to the item's own value
//   parts      the item's modifiers that it is made of. Uniques don't need that
//   strongest  only for totals: the item's modifier that adds the most to it, as { ids, value, limits }.
//              An item can have as much in total with less of this one, so its limits are lower
//   isSum      only for totals: whether more than one modifier adds to it

import { average } from './estimate.js';

// How much of a rare item's values a similar one must have.
const SHARES = { near: 0.9, close: 0.8, wide: 0.6 };
// The worst and best rolls of uniques are known. This is how much of the range between them a
// similar one may lack.
const GAPS = { near: 0, close: 0.1, wide: 0.3 };
// The site compares armour and damage as they would be at this quality.
const FULL_QUALITY = 20;
// Twice as good is all that compare() tells apart. Without a drawback of the item, an offer is that good.
const MOST = 2;
// The damage is what weapons are bought for.
const DAMAGE = 3;
// Modifiers that aren't among those below: some buyers like them, but few pay more for them.
const MINOR = 0.25;

// Nobody pays for these, and asking for them would only hide comparable items.
const WORTHLESS = [
  /light radius/i, /attribute requirements/i, /thorns/i, /knockback/i, /on kill$/i, /per enemy (killed|hit)/i,
  /stun (threshold|buildup|duration)/i, /ailment threshold/i, /life regeneration/i, /^# to accuracy rating$/i,
  /(duration|magnitude|potency|effect)( of .*)? on you$/i,
];

// What carries the price, and the roll from which on it does, about half of the best one. That roll
// has the weight 1, and higher ones have more. Which modifiers these are comes from the guides on
// selling items, by way of a list in the price checker of Manuel Zatschkowitsch:
// https://github.com/Manu-Zaser/poe2-price-check (MIT license, see traits-license.txt)
const CARRYING = [
  [/^# to level of all .*skills?/i, 1],
  [/^# to spirit$/i, 20],
  [/^#% increased rarity of items found$/i, 12],
  [/^#% to (all )?maximum .*resistances?$/i, 1],
  [/^#% increased maximum (life|mana)$/i, 5],
  [/^adds # to # physical damage to attacks$/i, 8],
  [/^adds # to # \w+ damage to attacks$/i, 15],
  [/^(allies in your presence have |minions have )?#% increased (attack|cast|attack and cast) speed$/i, 8],
  [/critical hit chance( for (attacks|spells))?$/i, 20],
  [/critical damage bonus( for .*)?$/i, 20],
  [/^#% increased (elemental damage with attacks|damage with bow skills)$/i, 25],
  [/^(allies in your presence deal |minions deal )?#% increased (\w+ )?damage$/i, 50],
  [/^#% more spell damage$/i, 1],
  [/^gain #% of .*damage as extra/i, 10],
  [/additional (arrow|bolt|projectile)/i, 1],
  [/^gain deflection rating equal to #% of evasion rating$/i, 12],
  [/^#% of armour also applies to (elemental|chaos) damage$/i, 20],
];
// On these, every modifier is small and it is the combination that counts.
const ALL_COUNT = ['jewel', 'sanctum.relic', 'flask.charm', 'map.tablet'];

// The site can add up what an item gives in total, no matter which modifiers it comes from. Those
// totals describe a rare item better than its separate modifiers do. It counts two points of life
// for each of strength, and two of mana for each of intelligence.
const TOTALS = [
  {
    total: '#% total Elemental Resistance',
    from: 45,
    of: {
      '#% to Fire Resistance': 1, '#% to Cold Resistance': 1, '#% to Lightning Resistance': 1, '#% to all Elemental Resistances': 3,
      '#% to Fire and Cold Resistances': 2, '#% to Fire and Lightning Resistances': 2, '#% to Cold and Lightning Resistances': 2,
      '#% to Fire and Chaos Resistances': 1, '#% to Cold and Chaos Resistances': 1, '#% to Lightning and Chaos Resistances': 1,
    },
  },
  {
    total: '#% total to Chaos Resistance',
    from: 16,
    of: { '#% to Chaos Resistance': 1, '#% to Fire and Chaos Resistances': 1, '#% to Cold and Chaos Resistances': 1, '#% to Lightning and Chaos Resistances': 1 },
  },
  {
    total: '# total maximum Life',
    from: 60,
    of: { '# to maximum Life': 1 },
    also: { '# to Strength': 2, '# to all Attributes': 2, '# to Strength and Dexterity': 2, '# to Strength and Intelligence': 2 },
  },
  {
    total: '# total maximum Mana',
    from: 100,
    of: { '# to maximum Mana': 1 },
    also: { '# to Intelligence': 2, '# to all Attributes': 2, '# to Strength and Intelligence': 2, '# to Dexterity and Intelligence': 2 },
  },
  { total: '# total maximum Energy Shield', from: 30, of: { '# to maximum Energy Shield': 1 } },
  { total: '#% total increased maximum Energy Shield', from: 25, of: { '#% increased maximum Energy Shield': 1 } },
  // Comes in steps of 5, and each has its own price. So "nearly as good" won't do.
  { total: '#% increased Movement Speed', from: 20, of: { '#% increased Movement Speed': 1 }, step: 5 },
];

const DEFENCES = {
  armour: 'ar', evasion: 'ev', 'evasion rating': 'ev', 'energy shield': 'es', 'maximum energy shield': 'es', 'runic ward': 'ward', 'maximum runic ward': 'ward',
};
// The same among the properties of an item, by the names of the site's filters.
export const DEFENCE_NAMES = { ar: 'armour', ev: 'evasion', es: 'energyShield', ward: 'runicWard' };
// Modifiers of a weapon that only change what its tooltip already shows.
const LOCAL_DAMAGE = /^(adds # to # \w+ damage|#% increased (physical damage|attack speed|elemental damage))$/i;
const LOCAL_CRITICAL = /^#% (to|increased) critical hit chance$/i;

// These are better the lower they are, in the form the site lists them. Where it says "#% reduced
// Flask Charges used", more is better as usual.
const WORSE = [
  /^#% (increased|more) (cost of skills|attribute requirements|charges per use|(charm|flask) charges used|damage taken|movement speed penalty)/i,
  /^#% (increased|more) (.*duration|(duration|magnitude|slowing potency|effect) of (?!arcane|archon|poison).*) on you$/i,
  /^#% less (.* )?damage$/i,
  /^#%? (physical damage taken (from|on)|.*(bypasses energy shield|chance to be (af|in)flicted|life loss from corrupted blood))/i,
  /^(you )?take .*#%/i,
  /^hits against you have #% increased/i,
  /^enemies in your presence gain/i,
  /^#%?( increased)? (strength|dexterity|intelligence) requirement$/i,
  /costs? (an additional )?#%/i,
  /( to cooldown|detonation time)$/i,
  /no more than once every #/i,
];

/** Whether the item is one of a kind, so that only similar ones can be found. */
export function isRolled({ rarity, category, mods, unread, unidentified }) {
  return ['magic', 'rare'].includes(rarity) && Boolean(category) && category !== 'map.waystone' && !unidentified && mods.length + unread.length > 0;
}

/**
 * The traits of a rare or magic item, the heaviest first.
 * @param findTotal  gives the id of one of the site's totals by its text, or null
 */
export function traitsOf(item, findTotal) {
  const values = equipmentOf(item);
  const { category, properties } = item;
  const isAttack = 'dps' in values;
  const isArmour = category.startsWith('armour');
  const traits = [];

  const measured = (filter, words, weight, isPart) => {
    const value = values[filter];
    if (!(value >= 1)) return;
    const limits = limitsAt((share) => value * share, filter === 'crit');
    const parts = item.mods.filter(({ text }) => isPart(text));
    traits.push({ name: filter, filter, value, weight, limits, parts, inWords: (limit) => words.replace('#', Math.round(limit * 10) / 10) });
  };
  if (isAttack) {
    // Damage of one type can be improved much further than a mix, so the two have their own prices.
    const [physical, elemental] = [values.pdps, values.edps];
    const isLocal = (text) => LOCAL_DAMAGE.test(text);
    if (physical > elemental * 2) measured('pdps', '# physical damage per second', DAMAGE, (text) => isLocal(text) && !/elemental|fire|cold|lightning|chaos/i.test(text));
    else if (elemental > physical * 2) measured('edps', '# elemental damage per second', DAMAGE, (text) => isLocal(text) && !/physical|chaos/i.test(text));
    else measured('dps', '# damage per second', DAMAGE, isLocal);
    if (item.mods.some(({ text, source }) => source === 'explicit' && LOCAL_CRITICAL.test(text))) measured('crit', '#% critical hit chance', 1, (text) => LOCAL_CRITICAL.test(text));
  }
  if (isArmour) {
    for (const [filter, words] of Object.entries({ ar: '# armour', ev: '# evasion', es: '# energy shield', ward: '# runic ward' })) {
      measured(filter, words, improvement(item, filter), (text) => defencesIn(text).includes(filter));
    }
  }
  const isSpirit = (text) => text === '#% increased Spirit';
  if (properties.spirit) measured('spirit', '# spirit', item.mods.some(({ text }) => isSpirit(text)) ? 1 : MINOR, isSpirit);

  const rest = item.mods.filter(
    ({ text, source }) =>
      source !== 'added' && // a buyer can add the same rune to any other item
      !WORTHLESS.some((pattern) => pattern.test(text)) &&
      !(isAttack && (LOCAL_DAMAGE.test(text) || LOCAL_CRITICAL.test(text))) &&
      !(isArmour && defencesIn(text).length) &&
      !(properties.spirit && isSpirit(text)),
  );
  const add = (weights) => rest.reduce((sum, { text, values: [value] }) => sum + (text in weights ? value * weights[text] : 0), 0);
  const done = new Set();
  for (const { total, of, also = {}, from, step } of TOTALS) {
    const id = findTotal(total);
    const own = add(of);
    if (!id || own <= 0) continue;
    for (const text of Object.keys(of)) done.add(text);
    const value = own + add(also);
    const limits = (text, all) => (step ? { near: all, close: all, wide: all - step } : limitsOf(text, all));
    const adds = ({ text, values: [value] }) => value * of[text];
    const strongest = rest.filter(({ text }) => text in of).reduce((best, mod) => (adds(mod) > adds(best) ? mod : best));
    const { near, close, wide } = limits(strongest.text, strongest.values[0]);
    const isAlone = Object.keys({ ...of, ...also }).length === 1; // nothing else adds to it
    const parts = rest.filter(({ text }) => text in of || text in also);
    traits.push({
      name: total,
      ids: [id],
      value,
      weight: own / from,
      limits: limits(total, value),
      inWords: (limit) => inWords(total, [limit]),
      parts,
      strongest: { ids: idsOf(strongest), value: strongest.values[0], limits: isAlone ? { near, close, wide } : { near: close, close: wide, wide } },
      isSum: parts.length > 1,
    });
  }
  for (const mod of rest) if (!done.has(mod.text)) traits.push(traitOf(mod));
  if (ALL_COUNT.includes(category)) for (const trait of traits) if (trait.weight) trait.weight = Math.max(trait.weight, 1);
  return traits.sort((a, b) => b.weight - a.weight);
}

/** A trait of a modifier on its own. */
export function traitOf(mod) {
  const { text, values } = mod;
  // "Adds 10 to 15" is filed under its average.
  const value = average(values);
  const [, from] = CARRYING.find(([pattern]) => pattern.test(text)) ?? [];
  const weight = from ? (value ?? from) / from : MINOR;
  return {
    name: text,
    ids: idsOf(mod),
    value,
    isWorse: isWorse(text),
    weight: isDrawback(value, isWorse(text)) ? 0 : weight,
    limits: value === null ? {} : limitsOf(text, value),
    inWords: (limit) => inWords(text, values.map((one) => (value ? (one * limit) / value : one))),
    parts: [mod],
  };
}

/** A modifier as the game writes it, such as "+16 to Strength". */
export const wordsOf = ({ text, values }) => inWords(text, values);

/**
 * The modifiers of a unique whose rolls differ from copy to copy, each with its place between the
 * worst roll (0) and the best (1).
 * @param ranges  from rangesOf()
 */
export function rollsOf({ mods }, ranges) {
  return mods.flatMap((mod) => {
    const range = ranges.get(mod.text);
    if (!range || mod.source !== 'explicit' || /light radius/i.test(mod.text)) return [];
    const [low, high] = range;
    const value = average(mod.values);
    const place = (value - low) / (high - low);
    // Misread, changed by a corruption, or from before a patch changed the range.
    if (place < -0.01 || place > 1.01) return [];
    const isLower = isWorse(mod.text);
    const isWhole = mod.values.length === 1 && mod.values.every(Number.isInteger);
    const limits = Object.fromEntries(Object.entries(GAPS).map(([name, gap]) => [name, limitWithin(value, gap * (high - low), isLower, isWhole)]));
    return { name: mod.text, ids: idsOf(mod), value, weight: 1, isWorse: isLower, limits, place: isLower ? 1 - place : place, inWords: () => inWords(mod.text, mod.values) };
  });
}

/**
 * What the modifiers of a unique can roll, as a Map from their text to [lowest, highest].
 * @param rolls    as poe2scout writes them: "+(100-150) to maximum Energy Shield"
 * @param lexicon  a Lexicon
 */
export function rangesOf(rolls, lexicon) {
  const ranges = new Map();
  for (const roll of rolls) {
    // It writes "15 to 10 % reduced" as "(-15--10)% reduced". The minus is one too many.
    const isReduced = /\b(reduced|less|slower)\b/i.test(roll);
    const at = (end) => roll.replace(/\+?\((-?[\d.]+)-(-?[\d.]+)\)/g, (_, ...ends) => (isReduced && ends[0] < 0 && ends[1] < 0 ? -ends[end] : ends[end]));
    const [from, to] = [lexicon.findStat(at(0)), lexicon.findStat(at(1))];
    if (!from?.isExact || !from.values.length || from.text !== to?.text) continue;
    const [a, b] = [average(from.values), average(to.values)];
    if (a !== b) ranges.set(from.text, [Math.min(a, b), Math.max(a, b)]);
  }
  return ranges;
}

/**
 * How much an offer has of what counts on the item, in the one thing where it has the least of it: 1
 * is as much, 0.8 a fifth less, and above 1 it is better in everything.
 *
 * It isn't the average, because more of one thing doesn't make up for another: whoever needs the
 * resistances of one ring has no use for the life or the rarity of items on another. An average of 95%
 * can also hide that a fifth of the life is missing, which is too much for a match.
 * @param traits  what counts on the item, from traitsOf()
 * @param offer   the offered item
 * @returns null if nothing counts
 */
export function compare(traits, offer, findTotal) {
  const valueOn = valuesOf(offer, findTotal);
  const shares = [...byName(traits).values()].map((trait) => share(trait, valueOn(trait)));
  return shares.length ? Math.min(...shares) : null;
}

/**
 * Whether an offer has as much of every single trait as a search asks for.
 * @param by  how close to the item's own values: "near", "close" or "wide"
 */
export function hasAll(traits, by, offer, findTotal) {
  const valueOn = valuesOf(offer, findTotal);
  return [...byName(traits).values()].every((trait) => isWithin(trait, by, valueOn(trait)));
}

/** The same for a single value. Without a number to it, having the trait is all there is. */
export function isWithin({ limits, isWorse: isLower }, by, value) {
  if (!value) return false;
  const limit = limits[by];
  return limit === undefined || (isLower ? value <= limit : value >= limit);
}

/** What an offer has of a trait of the item, as a function: its value, or true if it has no number. */
function valuesOf(offer, findTotal) {
  const values = equipmentOf(offer);
  const theirs = byName(traitsOf(offer, findTotal));
  // The player can also ask for a single modifier behind a total. Those have no trait of their own.
  const single = byName(offer.mods.map(traitOf));
  return ({ name, filter }) => {
    if (filter) return values[filter];
    const twin = theirs.get(name) ?? single.get(name);
    return twin && (twin.value ?? true);
  };
}

/** The same modifier can be on an item twice, once from its base and once rolled. */
function byName(traits) {
  const found = new Map();
  for (const trait of traits) {
    const { value = 0, weight = 0, limits = {} } = found.get(trait.name) ?? {};
    const both = Object.entries(trait.limits).map(([by, limit]) => [by, limit + (limits[by] ?? 0)]);
    found.set(trait.name, { ...trait, value: trait.value && value + trait.value, weight: weight + trait.weight, limits: Object.fromEntries(both) });
  }
  return found;
}

/** How much of a trait the offer has: 1 for as much as the item. */
function share({ value, isWorse: isLower }, other) {
  if (value === null) return other ? 1 : 0; // there is nothing to measure, either it has it or not
  const isBad = isDrawback(value, isLower);
  // Without it, or with the opposite of it.
  if (!other || Math.sign(other) !== Math.sign(value)) return isBad ? MOST : 0;
  return Math.min(isBad ? value / other : other / value, MOST);
}

/** Damage and defences in the way the site compares them, which is at full quality. */
function equipmentOf({ category, properties, corrupted, mirrored }) {
  // Quality multiplies the finished value, so it can be swapped for another without knowing more.
  const quality = properties.quality ?? 0;
  const atFull = corrupted || mirrored ? 1 : (100 + Math.max(quality, FULL_QUALITY)) / (100 + quality);
  const values = {};
  if (category.startsWith('weapon') && properties.attacksPerSecond) {
    const perSecond = (damage) => (Array.isArray(damage) ? damage.reduce((sum, value) => sum + value, 0) / 2 : (damage ?? 0)) * properties.attacksPerSecond;
    values.pdps = perSecond(properties.physicalDamage) * atFull;
    values.edps = ['elementalDamage', 'fireDamage', 'coldDamage', 'lightningDamage'].reduce((sum, name) => sum + perSecond(properties[name]), 0);
    values.dps = values.pdps + values.edps + perSecond(properties.chaosDamage);
    values.crit = properties.critical;
  }
  for (const filter of defencesOf({ category, properties })) values[filter] = properties[DEFENCE_NAMES[filter]] * atFull;
  if (properties.spirit) values.spirit = properties.spirit;
  return values;
}

/** The weight of a defence: 0 for that of the plain base, and 1 for one half above it. */
function improvement({ mods, properties }, filter) {
  let flat = 0;
  let percent = 0;
  for (const { text, values } of mods) {
    if (!defencesIn(text).includes(filter)) continue;
    if (text.startsWith('#%')) percent += values[0];
    else flat += values[0];
  }
  const value = properties[DEFENCE_NAMES[filter]] / (1 + (properties.quality ?? 0) / 100);
  const plain = value / (1 + percent / 100) - flat;
  return Math.max((value / plain - 1) * 2, 0);
}

/** The defences that a piece of armour has, as the site calls them. */
export const defencesOf = ({ category, properties }) => (category.startsWith('armour') ? Object.keys(DEFENCE_NAMES).filter((filter) => properties[DEFENCE_NAMES[filter]]) : []);

/** The defences a modifier changes, if it does nothing else: "#% increased Armour and Evasion" -> ["ar", "ev"] */
export function defencesIn(text) {
  const [, list] = text.toLowerCase().match(/^#%? (?:to|increased) (.+)$/) ?? [];
  const found = list?.split(/, | and /).map((name) => DEFENCES[name]) ?? [];
  return found.every(Boolean) ? found : [];
}

export const isWorse = (text) => WORSE.some((pattern) => pattern.test(text));
/** Whether something makes the item worse, such as "10% reduced Attack Speed". */
const isDrawback = (value, isLower) => (isLower ? value > 0 : value < 0);

/**
 * Some modifiers read the same but have several ids. "#% increased Attack Speed" is one thing on a
 * weapon, whose own speed it raises, and another on gloves. Only one of them can be on the item.
 */
function idsOf({ stats, source }) {
  for (const kinds of [[source], ['desecrated', 'fractured', 'crafted']]) {
    const own = stats.filter(({ kind }) => kinds.includes(kind));
    if (own.length) return own.map(({ id }) => id);
  }
  return [stats[0].id];
}

/** The least a similar item must have. For drawbacks it makes no sense, but nobody asks for those. */
function limitsOf(text, value) {
  // Skill levels, projectiles and the like: each step is a big one.
  if (!text.includes('#%') && Number.isInteger(value) && value > 0 && value < 10) return { near: value, close: value, wide: value > 2 ? value - 1 : value };
  return limitsAt((share) => value * share, !Number.isInteger(value));
}

const limitsAt = (limitAt, hasDecimals) => Object.fromEntries(Object.entries(SHARES).map(([name, share]) => [name, hasDecimals ? Math.round(limitAt(share) * 10) / 10 : Math.round(limitAt(share))]));

/** Rounded towards the item's own roll, so that never more is missing than the gap says. */
function limitWithin(value, gap, isLower, isWhole) {
  const scale = isWhole ? 1 : 100;
  // The tiny bit makes up for sums like 0.1 + 0.2.
  return isLower ? Math.floor((value + gap) * scale + 1e-6) / scale : Math.ceil((value - gap) * scale - 1e-6) / scale;
}

/** "# to Strength" with 16 -> "+16 to Strength", as the game writes it. */
function inWords(text, values) {
  let i = 0;
  return text.replace(/#/g, (_, at) => {
    const value = Number(values[i++].toFixed(values.length > 1 ? 0 : 1));
    return at === 0 && value > 0 && /^#%? to/.test(text) ? `+${value}` : String(value);
  });
}
