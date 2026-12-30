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
 * @param isBare   whether to leave out all but the kind of item and the traits, because the site
 *                 refuses anything more. What is left out is up to isWanted() then
 * @returns the query for the trade site
 */
export function buildSearch(item, { traits = [], by = 'close', isToday = false, isLight = false, isBare = false } = {}) {
  const parts = traits.map((trait) => {
    const part = (isLight && trait.strongest) || trait;
    const least = part.limits[by];
    return { ...part, limit: least !== undefined && { [part.isWorse ? 'max' : 'min']: least } };
  });
  return assemble(item, parts, { listed: isToday ? 'day' : 'any', isBare });
}

/**
 * The query for what the player ticked and typed in.
 * @param filters  from filtersOf()
 * @param edits    as from firstEdits()
 * @param isLight  as above. The limits shrink by as much as the total is above the single modifier
 * @param isBare   as above
 */
export function buildEdited(item, filters, { lines, ...choices }, { isLight = false, isBare = false } = {}) {
  const parts = filters.flatMap((filter, i) => {
    const { isOn, min, max } = lines[i] ?? {};
    if (!isOn) return [];
    const { strongest } = filter;
    const share = isLight && strongest ? strongest.value / filter.value : 1;
    const limit = Object.fromEntries(
      Object.entries({ min, max })
        .filter(([, value]) => Number.isFinite(value) && filter.value !== null)
        .map(([name, value]) => [name, Math.round(value * share * 100) / 100]),
    );
    return { ...(isLight && strongest ? strongest : filter), limit: Object.keys(limit).length > 0 && limit };
  });
  return assemble(item, parts, { ...choices, isEdited: true, isBare });
}

/**
 * The query that finds nothing but one offer from an earlier search. That is how to get to its
 * seller: the trade site has a button for it on every offer, and no other program may press it.
 *
 * The price is left out, as the seller may have changed it by now. The modifiers have to be there,
 * whatever their values: somebody who sells several rare items of the same base and level will hardly
 * have two with all of the same. Two copies of a unique do have the same, and gems have none, so for
 * those the page may show more than one. The panel tells the player which price to look for then.
 * @param offer  from TradeSite.offers()
 * @param item   the player's, which is of the same kind
 */
export function buildForOffer({ account, name, base, itemLevel, gemLevel, isCorrupted, stats }, item) {
  const exactly = (value) => value !== null && { min: value, max: value };
  const parts = [
    { field: ['type', 'ilvl'], limit: exactly(itemLevel) },
    { field: ['misc', 'gem_level'], limit: exactly(gemLevel) },
    ...stats.map((id) => ({ ids: [id], limit: false })),
  ];
  return assemble({ ...item, name, type: base, corrupted: isCorrupted }, parts, { seller: account, isExactBase: true, isEdited: true });
}

const LISTED = { day: '1day', days: '3days', week: '1week' };

/**
 * @param parts    [{ filter | ids | field, limit }], where the limit is { min, max } or false
 * @param choices  what firstEdits() lists beside its lines. "isEdited" says that the parts have all
 *                 that is wanted of level and quality, and "seller" is an account to look at only
 */
function assemble(item, parts, { listed = 'any', seller, isBare = false, ...choices }) {
  const filters = {};
  const set = (group, name, value) => {
    filters[`${group}_filters`] ??= { filters: {} };
    filters[`${group}_filters`].filters[name] = value;
  };
  // One offer per seller, or a single one with a dozen copies would decide the price.
  if (seller) set('trade', 'account', { input: seller });
  else if (!isBare) set('trade', 'collapse', { option: 'true' });
  if (LISTED[listed]) set('trade', 'indexed', { option: LISTED[listed] });
  const all = { type: 'and', filters: [] };
  // For modifiers with several ids. An item has only one of them, so all of these can share a group.
  // That matters, because the site refuses three such groups to visitors who aren't signed in.
  const either = { type: 'count', value: { min: 0 }, filters: [] };
  for (const { filter, field, ids, limit } of parts) {
    if (filter || field) {
      // Without a number there is nothing to ask for.
      if (limit) set(...(field ?? ['equipment', filter]), limit);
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
  describe(item, query, set, { ...choices, isSingle: Boolean(seller), isBare });
  return query;
}

/** Whether to ask for corrupted offers: "yes", "no" or "any". Nobody knows how the site files sanctified items. */
export const corruptionOf = ({ corrupted, sanctified }) => (sanctified ? 'any' : corrupted ? 'yes' : 'no');

/** What kind of item it is, apart from its modifiers. What isn't "bare" here is up to isWanted() if it has to go. */
function describe(item, query, set, { isExactBase = false, corrupted = corruptionOf(item), isEdited = false, isSingle, isBare }) {
  const { rarity, category, properties } = item;
  if (rarity === 'gem') {
    query.type = item.type;
    if (isEdited) return;
    if (properties.level) set('misc', 'gem_level', { min: properties.level });
    if (properties.quality && !isBare) set('type', 'quality', { min: properties.quality });
    return;
  }

  if (corrupted !== 'any' && !isBare) set('misc', 'corrupted', { option: String(corrupted === 'yes') });
  if (item.unidentified) set('misc', 'identified', { option: 'false' });
  // Copies and sanctified items can't be changed any more, which gives them prices of their own.
  // Exiled Exchange 2 leaves them out in the same way.
  if (category && rarity !== 'unique' && !isSingle && !isBare) {
    if (!item.mirrored) set('misc', 'mirrored', { option: 'false' });
    if (!item.sanctified && !item.corrupted) set('misc', 'sanctified', { option: 'false' });
  }

  if (rarity === 'unique') {
    if (item.name) query.name = item.name;
    else set('type', 'rarity', { option: 'unique' });
    query.type = item.type;
  } else if (isRolled(item)) {
    if (category.startsWith('map') || (isExactBase && item.type)) query.type = item.type;
    else set('type', 'category', { option: category });
    if (!isBare) set('type', 'rarity', { option: 'nonunique' });
  } else {
    query.type = item.type;
    if (category) set('type', 'rarity', { option: rarity });
    // The level decides which modifiers a plain base can still get.
    if (!isEdited && rarity === 'normal' && properties.itemLevel >= 75) set('type', 'ilvl', { min: properties.itemLevel });
  }
}

/**
 * Which offers of a bare search are of the kind that a full one asks for. Only the first of each
 * seller is, so they have to come cheapest first.
 * @returns a function for one offer after the other, from TradeSite.offers()
 */
export function isWanted(item, { corrupted = corruptionOf(item), isEdited = false } = {}) {
  const { rarity, category, properties, mirrored, sanctified } = item;
  const sellers = new Set();
  const isAlike = (offer) => {
    if (rarity === 'gem') return isEdited || !properties.quality || offer.quality >= properties.quality;
    if (corrupted !== 'any' && offer.isCorrupted !== (corrupted === 'yes')) return false;
    if (!category || rarity === 'unique') return true;
    return !offer.isUnique && (mirrored || !offer.isMirrored) && (sanctified || item.corrupted || !offer.isSanctified);
  };
  return (offer) => {
    if (!isAlike(offer) || (offer.account && sellers.has(offer.account))) return false;
    sellers.add(offer.account);
    return true;
  };
}
