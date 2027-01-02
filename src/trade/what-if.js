// The same item with other modifiers on it, to find out what it would be worth then: with one of the
// three that a desecration offers, after an exalted orb, or with a better roll from a divine orb.
//
// A change is one of these. "mod" is the place of a modifier among those of the item:
//   { kind: 'with', family, values }  one more modifier. "family" is its id from Tiers.possible(), and
//                                     "values" are the numbers in each of its lines: [[18]]
//   { kind: 'roll', mod, values }     other numbers for one that is there: [18]
//   { kind: 'without', mod }
//
// The numbers are those that the player sees. Where the game says "20% reduced", that is 20, while the
// site has -20 for the same.

import { average } from './estimate.js';
import { DEFENCE_NAMES, defencesIn, defencesOf, isWorse, traitOf, traitsOf, wordsOf } from './traits.js';

// The properties of equipment in the tooltip already have everything in them that the item's own
// modifiers do. So those have to change as well.
const PHYSICAL = ['Adds # to # Physical Damage', '#% increased Physical Damage'];
const ELEMENTS = ['Adds # to # Fire Damage', 'Adds # to # Cold Damage', 'Adds # to # Lightning Damage'];
const CHAOS = ['Adds # to # Chaos Damage'];

/**
 * @param familyOf  gives { texts } of a family by its id
 * @param statOf    gives a modifier by its text and numbers, see lexicon.js
 * @returns the item with these changes, still without the tiers of its modifiers
 */
export function withChanges(item, seen, { familyOf, statOf }) {
  const changes = asFiled(item, seen, familyOf);
  const lines = new Map(item.mods.entries());
  for (const { kind, mod, values } of changes) {
    if (!lines.has(mod)) continue;
    if (kind === 'without') for (const i of linesOf(item, mod)) lines.delete(i);
    if (kind === 'roll') lines.set(mod, { ...lines.get(mod), values });
  }
  // What can be rolled no longer fits, and two lines of the same become one.
  const mods = [...lines.values()].map(({ ranges, tiers, ...mod }) => mod);
  for (const { texts, values } of changes.filter(({ kind }) => kind === 'with').map((change) => ({ ...change, ...familyOf(change.family) }))) {
    texts.forEach((text, t) => {
      const at = mods.findIndex((mod) => mod.source === 'explicit' && mod.text === text);
      if (at < 0) mods.push({ ...statOf(text, values[t]), source: 'explicit' });
      else mods[at] = { ...mods[at], values: mods[at].values.map((value, n) => value + values[t][n]) };
    });
  }
  const isMore = changes.some(({ kind }) => kind === 'with');
  return { ...item, rarity: isMore ? 'rare' : item.rarity, mods, properties: measureAgain(item, mods) };
}

// What the game writes instead of a negative number.
const REDUCED = { increased: 'reduced', more: 'less' };
const canReduce = (text) => /#% (increased|more) /.test(text);
const isReduced = ({ text, values }) => canReduce(text) && values.every((value) => value < 0);
const asReduced = (text) => text.replace(/(?<=#% )(increased|more)/, (word) => REDUCED[word]);

/** A modifier of the item as the game writes it. */
const inGame = (mod) => (isReduced(mod) ? { text: asReduced(mod.text), values: mod.values.map(Math.abs) } : mod);

/** The changes with the numbers that the site has for them. */
function asFiled({ mods }, changes, familyOf) {
  const negative = (values) => values.map((value) => -value);
  return changes.map((change) => {
    if (change.kind === 'roll' && mods[change.mod] && isReduced(mods[change.mod])) return { ...change, values: negative(change.values) };
    if (change.kind !== 'with') return change;
    const { texts, isLess } = familyOf(change.family);
    return { ...change, values: change.values.map((values, t) => (isLess[t] && canReduce(texts[t]) ? negative(values) : values)) };
  });
}

/** A modifier can have several lines, and it only goes as a whole. */
function linesOf({ mods }, at) {
  const families = (mods[at].tiers ?? []).map(({ family }) => family);
  const isPart = ({ tiers = [] }) => tiers.length > 0 && tiers.every(({ family }) => families.includes(family));
  return [...mods.keys()].filter((i) => i === at || isPart(mods[i]));
}

/** What the tooltip would say about armour, damage and the like with these modifiers instead. */
function measureAgain({ category, properties, mods: before }, after) {
  const now = { ...properties };
  const quality = 1 + (properties.quality ?? 0) / 100;
  /** The same for a value to which some modifiers add, and that others then increase. */
  const again = (value, isOne, factor = 1) => {
    const [old, own] = [before, after].map((mods) => sumsOf(mods.filter(({ text }) => isOne(text))));
    return [value].flat().map((number, n) => (number / factor / (1 + old.percent / 100) - old.flat[n] + own.flat[n]) * (1 + own.percent / 100) * factor);
  };
  const isAmong = (texts) => (text) => texts.includes(text);

  for (const defence of defencesOf({ category, properties })) {
    const name = DEFENCE_NAMES[defence];
    [now[name]] = again(properties[name], (text) => defencesIn(text).includes(defence), quality);
  }
  if (category.startsWith('weapon') && properties.attacksPerSecond) {
    now.physicalDamage = again(properties.physicalDamage ?? [0, 0], isAmong(PHYSICAL), quality);
    // Only the sum of all elements counts, so it doesn't matter which one of them changes.
    now.elementalDamage = [...[properties.elementalDamage ?? []].flat(), ...again([0, 0], isAmong(ELEMENTS))];
    now.chaosDamage = again(properties.chaosDamage ?? [0, 0], isAmong(CHAOS));
    [now.attacksPerSecond] = again(properties.attacksPerSecond, isAmong(['#% increased Attack Speed']));
    if (properties.critical) [now.critical] = again(properties.critical, isAmong(['#% to Critical Hit Chance', '#% increased Critical Hit Chance']));
  }
  if (properties.spirit) [now.spirit] = again(properties.spirit, isAmong(['#% increased Spirit']));
  return now;
}

/** What some modifiers add, to the lower and the higher end, and by how many percent they increase it. */
function sumsOf(mods) {
  const sums = { flat: [0, 0], percent: 0 };
  for (const { text, values } of mods) {
    if (text.includes('% increased')) sums.percent += values[0];
    else sums.flat = sums.flat.map((sum, n) => sum + (values[n] ?? values[0]));
  }
  return sums;
}

/**
 * What the player can choose from.
 * @param possible   from Tiers.possible()
 * @param room       from roomOn(), of a rare item
 * @param change     makes the item with some changes
 * @param findTotal  see traitsOf()
 * @returns {
 *   own    its rolled modifiers: [{ mod, words, whole, affixes, values, lines, tiers }], where "whole" has
 *          all that goes with it if it is removed
 *   more   those it could get, the most sought after first: [{ family, words, affixes, isDesecrated,
 *          values, lines, tiers }]
 *   room   how many prefixes and suffixes it can have: { prefix, suffix }
 *   taken  how many it has for certain
 * }
 * "lines" are the texts with a # for every number, "values" the first numbers to try in each of them,
 * and "tiers" what belongs to each tier, the best first: [{ number, values, ranges }]
 */
export function optionsFor(item, { possible, room, change, findTotal }) {
  const own = item.mods.flatMap((mod, at) => {
    if (mod.source !== 'explicit') return [];
    const found = mod.tiers ?? [];
    const family = found.length === 1 && possible.find(({ id, texts }) => id === found[0].family && texts.length === 1);
    const { text, values } = inGame(mod);
    return {
      mod: at,
      words: wordsOf({ text, values }),
      whole: linesOf(item, at).map((i) => wordsOf(inGame(item.mods[i]))).join(', '),
      affixes: found.map(({ affix }) => affix),
      values: [values],
      lines: [text],
      tiers: family ? family.tiers.map(asSeen([isReduced(mod)])) : [],
    };
  });

  const isThere = new Map(item.mods.flatMap(({ tiers = [] }) => tiers.filter(({ isSure }) => isSure).map(({ family, affix }) => [family, affix])));
  const [prefix, suffix] = ['prefix', 'suffix'].map((affix) => [...isThere.values()].filter((other) => other === affix).length);
  // Some come from several places with numbers of their own. The usual one has the most tiers.
  const sources = Map.groupBy(possible.filter(({ id }) => !isThere.has(id)), ({ affix, texts }) => [affix, ...texts].join('\n'));
  const before = weightsOf(item, findTotal);
  const more = [...sources.values()]
    .map((same) => same.reduce((best, one) => (one.tiers.length > best.tiers.length || (one.isDesecrated && one.tiers.length === best.tiers.length) ? one : best)))
    .map(({ id, affix, texts, isLess, isDesecrated, tiers: known }) => {
      const isTurned = texts.map((text, t) => isLess[t] && canReduce(text));
      const lines = texts.map((text, t) => (isTurned[t] ? asReduced(text) : text));
      const tiers = known.map(asSeen(isTurned));
      // Neither the best nor the worst, as most get something in between.
      const { values } = tiers[Math.floor((tiers.length - 1) / 2)];
      const gain = gainOf(before, weightsOf(change([{ kind: 'with', family: id, values }]), findTotal));
      return { family: id, words: lines.map((line, t) => inRange(line, tiers.map(({ ranges }) => ranges[t]))).join(', '), affixes: [affix], isDesecrated, values, lines, tiers, gain };
    })
    // How much better than sought after a roll is hardly matters here. Common ones have many tiers.
    .sort((a, b) => Math.min(b.gain, 1) - Math.min(a.gain, 1) || b.tiers.length - a.tiers.length)
    .map(({ gain, ...option }) => option);
  return { own, more, room, taken: { prefix, suffix } };
}

/** A tier from Tiers.possible() with the numbers that the player sees, and the middle of each range. */
const asSeen = (isTurned) => ({ number, ranges }) => {
  const seen = ranges.map((line, t) => line.map(([low, high]) => (isTurned[t] ? [-high, -low] : [low, high])));
  return { number, values: seen.map((line) => line.map(middleOf)), ranges: seen };
};

function middleOf([low, high]) {
  const middle = (low + high) / 2;
  return [low, high].every(Number.isInteger) ? Math.round(middle) : Math.round(middle * 10) / 10;
}

/**
 * "+(4–27)% to Chaos Resistance", from the worst to the best tier
 * @param ranges  of each tier, with [lowest, highest] for every number
 */
function inRange(text, ranges) {
  let n = 0;
  return text.replace(/#/g, (_, at) => {
    const ends = ranges.flatMap((numbers) => numbers[n]);
    n++;
    const [low, high] = [Math.min(...ends), Math.max(...ends)];
    return `${at === 0 && low > 0 && /^#%? to/.test(text) ? '+' : ''}${low === high ? low : `(${low}${low < 0 ? ' to ' : '–'}${high})`}`;
  });
}

const weightsOf = (item, findTotal) => new Map(traitsOf(item, findTotal).map(({ name, filter, weight, value }) => [name, { filter, weight, value }]));

/** How much more of what buyers look for an item has than before. */
function gainOf(before, after) {
  let gain = 0;
  for (const [name, { filter, weight, value }] of after) {
    const old = before.get(name);
    // The weight of damage and the like says how much it matters, not how much of it there is.
    gain += filter && old ? Math.max(weight * (value / old.value - 1), weight - old.weight) : weight - (old?.weight ?? 0);
  }
  return gain;
}

/**
 * Whether changes can only make an item better (1) or worse (-1), or 0 if they do both. Whoever wants
 * the item as it is would take a better one as well. So that one can't be worth less, whatever the
 * offers of the moment suggest.
 */
export function directionOf(item, seen, { familyOf, statOf }) {
  const worth = (mod) => (traitOf(mod).weight > 0 ? 1 : -1);
  const steps = asFiled(item, seen, familyOf).flatMap(({ kind, mod: at, family, values }) => {
    if (kind === 'with') return familyOf(family).texts.map((text, t) => worth(statOf(text, values[t])));
    const mod = item.mods[at];
    if (!mod) return [];
    if (kind === 'without') return linesOf(item, at).map((i) => -worth(item.mods[i]));
    return Math.sign((average(values) ?? 0) - (average(mod.values) ?? 0)) * (isWorse(mod.text) ? -1 : 1);
  });
  if (steps.every((step) => step >= 0)) return 1;
  return steps.every((step) => step <= 0) ? -1 : 0;
}

/**
 * What buyers can ask for that only one of two items has.
 * @param before, after  the traits of the item as it is and with the changes
 * @returns { names, before, after } with the names of the traits that differ, and those of each item as
 *          { all, single }. The second is for searches without the site's totals: there, it has to be
 *          the modifier behind it that differs, and not the strongest one of the total
 */
export function differenceOf(before, after) {
  const key = ({ name, value }) => `${name} ${value}`;
  const without = (traits, others) => traits.filter((trait) => !others.some((other) => key(other) === key(trait)));
  const names = new Set([...without(before, after), ...without(after, before)].map(({ name }) => name));
  const side = (own, others) => {
    const all = own.filter(({ name }) => names.has(name)).map(asNear);
    const theirs = others.flatMap(({ parts }) => parts).map(traitOf);
    const isSum = ({ strongest }) => Boolean(strongest);
    return { all, single: all.flatMap((trait) => (isSum(trait) ? without(trait.parts.map(traitOf), theirs).map(asNear) : trait)) };
  };
  return { names, before: side(before, after), after: side(after, before) };
}

/** What differs has to be close to the value in question, however loose the search is otherwise. */
const asNear = (trait) => ({ ...trait, limits: { near: trait.limits.near, close: trait.limits.near, wide: trait.limits.near } });

// The site lists only so many offers of each search.
const LISTED = 100;
// How far up to look: a quarter of the offers are cheaper, as for the value itself.
const PLACE = 1 / 4;

/**
 * The same place in two lists of offers, from 0 for the cheapest to 1. The cheapest few of a long list
 * are cheaper than those of a short one for no other reason than its length, so places are all that can
 * be compared.
 * @param totals  how many offers there are in each
 */
export const placeIn = (...totals) => Math.min(Math.max(PLACE, 1 / (Math.min(...totals) + 1)), LISTED / (Math.max(...totals) + 1));

/** The typical price at some place of a list, with up to two more on both sides. Null if it is empty. */
export function around(at, prices) {
  if (!prices.length) return null;
  const last = prices.length - 1;
  const middle = Math.min(Math.max(at, 0), last);
  const reach = Math.min(2, middle, last - middle);
  const priceAt = (place) => {
    const [low, high] = [prices[Math.floor(place)], prices[Math.ceil(place)]].map(Math.log);
    return low + (high - low) * (place % 1);
  };
  return Math.exp(average([-1, -0.5, 0, 0.5, 1].map((step) => priceAt(middle + step * reach))));
}
