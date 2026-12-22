// Decides what to ask the trade site for, so that the offers it finds say something about the
// price of the item in front of the player.
//
// Gems and plain bases are easy: every copy is much the same. For all others the offers have to
// match in what the price hangs on, see traits.js.

import { isRolled } from './traits.js';

/**
 * @param item     from readItem()
 * @param traits   what the offers must have, from traits.js. None for items that are all the same
 * @param by       how close to the item's own values: "near", "close" or "wide"
 * @param isToday  whether to leave out offers that are older than a day
 * @param isLight  whether to do without the site's totals. They describe an item best, but are a lot
 *                 of work for the site, and it refuses searches that are too much. Instead, this
 *                 asks for the one modifier that adds the most to each. That finds worse items as
 *                 well, so the offers have to be compared afterwards
 * @returns the query for the trade site
 */
export function buildSearch(item, { traits = [], by = 'close', isToday = false, isLight = false } = {}) {
  // One offer per seller, or a single one with a dozen copies would decide the price.
  const filters = { trade_filters: { filters: { collapse: { option: 'true' }, ...(isToday && { indexed: { option: '1day' } }) } } };
  const set = (group, name, value) => {
    filters[`${group}_filters`] ??= { filters: {} };
    filters[`${group}_filters`].filters[name] = value;
  };
  const all = { type: 'and', filters: [] };
  // For modifiers with several ids. An item has only one of them, so all of these can share a group.
  // That matters, because the site refuses three such groups to visitors who aren't signed in.
  const either = { type: 'count', value: { min: 0 }, filters: [] };
  for (const trait of traits) {
    const { filter, ids, limits, isWorse } = isLight && trait.strongest ? trait.strongest : trait;
    const limit = limits[by] !== undefined && { [isWorse ? 'max' : 'min']: limits[by] };
    if (filter) {
      set('equipment', filter, limit);
      continue;
    }
    const group = ids.length > 1 ? either : all;
    // "+15% to Fire and Chaos Resistances" can be what adds the most to two totals.
    if (group.filters.some(({ id }) => id === ids[0])) continue;
    group.filters.push(...ids.map((id) => ({ id, ...(limit && { value: limit }) })));
    if (group === either) either.value.min++;
  }
  // "securable" are the offers that can be bought at once, without the seller being there.
  const query = { status: { option: 'securable' }, stats: either.filters.length ? [all, either] : [all], filters };
  describe(item, query, set);
  return query;
}

/** What kind of item it is, apart from its modifiers. */
function describe(item, query, set) {
  const { rarity, category, properties } = item;
  if (rarity === 'gem') {
    query.type = item.type;
    if (properties.level) set('misc', 'gem_level', { min: properties.level });
    if (properties.quality) set('type', 'quality', { min: properties.quality });
    return;
  }

  set('misc', 'corrupted', { option: String(Boolean(item.corrupted)) });
  if (item.unidentified) set('misc', 'identified', { option: 'false' });

  if (rarity === 'unique') {
    if (item.name) query.name = item.name;
    else set('type', 'rarity', { option: 'unique' });
    query.type = item.type;
  } else if (isRolled(item)) {
    if (category.startsWith('map')) query.type = item.type;
    else set('type', 'category', { option: category });
    set('type', 'rarity', { option: 'nonunique' });
  } else {
    query.type = item.type;
    if (category) set('type', 'rarity', { option: rarity });
    // The level decides which modifiers a plain base can still get.
    if (rarity === 'normal' && properties.itemLevel >= 75) set('type', 'ilvl', { min: properties.itemLevel });
  }
}
