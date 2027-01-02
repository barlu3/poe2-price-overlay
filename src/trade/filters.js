// The search as the player sees and changes it: one line for everything about the item that can be
// asked for, ticked or not, with the least and the most an offer may have.
//
// Which ones are ticked at first is the app's own idea of what the price hangs on, see traits.js.

import { corruptionOf } from './search.js';
import { isRolled, traitOf, wordsOf } from './traits.js';

/** Ways to say how close all of the numbers should be to the item's own at once. */
const EXACT = 'exact';

/**
 * @param traits  of the item, from traitsOf() or rollsOf()
 * @returns the lines, in the order of their importance. Each is a trait with a "group":
 *   main   what the price may hang on. These come first and in the order of the traits, so that
 *          "the first three traits" are the first three lines
 *   other  everything else that is on the item, such as the single resistances behind a total
 *   item   its level and quality. These have "field" instead of an id: [group, name] of the site
 *   Some of the others are already in one of the first lines, or in a rune that anyone can add. Those
 *   have "isBehind".
 */
export function filtersOf(item, traits) {
  const { properties, rarity } = item;
  const names = new Set(traits.map(({ name }) => name));
  const isGem = rarity === 'gem';
  // What the reader finds in the description of a gem isn't a modifier.
  const inTotals = new Set(traits.flatMap(({ weight, parts = [] }) => (weight > 0 ? parts : [])));
  const rest = isGem ? [] : item.mods.filter(({ text }) => !names.has(text)).map((mod) => ({ ...traitOf(mod), isBehind: inTotals.has(mod) || mod.source === 'added' }));
  const field = (words, value, place, isOn = false) => value > 0 && { words, value, field: place, isOn, limits: { near: value, close: value, wide: value } };
  return [
    ...traits.map((trait) => ({ ...trait, group: trait.weight > 0 ? 'main' : 'other' })),
    ...rest.map((trait) => ({ ...trait, group: 'other' })),
    ...[
      field('Gem level', properties.level, ['misc', 'gem_level'], true),
      field('Quality', properties.quality, ['type', 'quality'], isGem),
      // The level decides which modifiers a plain base can still get.
      field('Item level', properties.itemLevel, ['type', 'ilvl'], rarity === 'normal' && properties.itemLevel >= 75),
    ]
      .filter((one) => one && (isGem || one.words !== 'Gem level'))
      .map((one) => ({ ...one, group: 'item' })),
  ];
}

/**
 * The same lines as the panel needs them. Their "tiers" are those of all modifiers behind a line, the
 * best first. They are explained in tiers.js, and also have the "words" of their modifier.
 */
export function describeFilters(filters) {
  return filters.map(({ words, inWords, value, group, isWorse = false, isBehind = false, place = null, limits, name, parts = [] }) => ({
    words: words ?? inWords(value),
    group,
    isBehind,
    place,
    tiers: parts.flatMap((mod) => (mod.tiers ?? []).map((tier) => ({ ...tier, words: wordsOf(mod) }))).sort((a, b) => a.worst - b.worst),
    isWorse,
    limits: value === null ? null : { ...limits, [EXACT]: Math.round(value * 100) / 100 },
    // The site files "Adds 10 to 15" under 12.5, which nobody would guess.
    isAverage: (name?.match(/#/g)?.length ?? 0) > 1,
  }));
}

/**
 * What the player can change, as it is at first:
 *   { lines: [{ isOn, min, max }], isExactBase, corrupted, listed }
 * @param count, by  which of the traits to ask for, and how close, as in buildSearch()
 */
export function firstEdits(item, filters, { count, by }) {
  return {
    lines: filters.map(({ limits, isWorse, isOn, group }, i) => {
      const limit = limits[by === 'any' ? 'close' : by] ?? null;
      return { isOn: group === 'item' ? isOn : i < count, min: isWorse ? null : limit, max: isWorse ? limit : null };
    }),
    isExactBase: false,
    corrupted: corruptionOf(item),
    listed: 'any',
  };
}

/** Whether the base can be left open. For all others the search needs it anyway. */
export const canChooseBase = (item) => isRolled(item) && Boolean(item.type) && !item.category.startsWith('map');
