// Pure price maths shared by the main process and the UI.
//
// An item on the exchange has a separate market for each currency it is sold for, and those disagree
// by more than you'd think: one gem went for 199 Exalted Orbs, while others paid a whole Divine worth
// 300 for the same gem. The game shows one market at a time, so a price in Exalted Orbs has to come
// from the Exalted market to match (`priceIn`).
//
// `item.price` is something else: poe2scout's average over all markets, in the league's base currency
// (Exalted Orbs). It is there for every item, has a history, and allows comparing and converting.

/** Above this many Divines a price reads better in Divines. Same cut-off poe2scout uses. */
const DIVINE_THRESHOLD = 1.2;

/** An hour with fewer units traded than this can be moved by a single odd trade. */
const THIN_MARKET = 10;

/** From this many units on, what one market paid says more than converting the average of all. */
const ENOUGH_TRADES = 3;

/** Prices older than this get flagged. The exchange itself is only reported hourly. */
const STALE_HOURS = 6;

/**
 * Price history comes as averages over steps of several hours. poe2scout's own site asks for the
 * same two days, which keeps the trends comparable and lets its server answer from its cache.
 */
export const HISTORY_STEPS = 8;
export const STEP_HOURS = 6;

export const HOUR = 3_600_000;

/** Case, accents and punctuation differ between the game and the API ("Hinekora's" vs "Hinekora’s"). */
export function fold(text) {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Picks the currency a price is displayed in.
 * Example with 1 Divine = 300 ex: 45 ex stays "45 ex", but 1,500 ex becomes "5 div".
 */
export function pickUnit(basePrice, refs, preferredId) {
  const preferred = refs.find((ref) => ref.id === preferredId) ?? refs[0];
  const divine = refs.find((ref) => ref.id === 'divine');
  if (divine && basePrice / divine.inBase >= DIVINE_THRESHOLD) return divine;
  return preferred;
}

/**
 * What one of the item costs in `ref`, in units of `ref`: as paid in that currency's own market if
 * there were enough trades, or else converted from the average of all markets.
 */
export function priceIn(item, ref) {
  const market = item.markets?.[ref.id];
  if (market?.traded >= ENOUGH_TRADES) return { amount: market.price, isConverted: false };
  return { amount: item.price / ref.inBase, isConverted: true };
}

/**
 * The markets the item was traded in during the last hour, busiest first.
 * `inBase` makes them comparable: it shows which currency gets you the most.
 */
export function marketsOf(item, refs) {
  return refs
    .filter((ref) => item.markets?.[ref.id])
    .map((ref) => ({ ref, ...item.markets[ref.id], inBase: item.markets[ref.id].price * ref.inBase }))
    .sort((a, b) => b.traded - a.traded);
}

export function formatPrice(value) {
  if (!Number.isFinite(value) || value <= 0) return '–';
  if (value >= 10_000) return format(value, { maximumFractionDigits: 0 });
  if (value >= 100) return format(value, { maximumFractionDigits: 1 });
  if (value >= 1) return format(value, { maximumFractionDigits: 2 });
  // Fixed decimals would print a 0.0034 ex item as "0", so switch to significant digits.
  return format(value, { maximumSignificantDigits: value >= 0.1 ? 3 : 2 });
}

function format(value, options) {
  return value.toLocaleString('en-US', options);
}

/**
 * The same price phrased the way the in-game exchange wants it: whole items for whole orbs.
 * "0.0034 ex" is hard to act on; "294 for 1 ex" can be typed straight in.
 */
export function formatRate(basePrice, unit) {
  const price = basePrice / unit.inBase;
  if (!Number.isFinite(price) || price <= 0) return '';
  return price >= 1 ? `1 for ${formatPrice(price)} ${unit.short}` : `${formatPrice(1 / price)} for 1 ${unit.short}`;
}

/**
 * The price history, oldest first, expressed in `ref`.
 * Each step is divided by that same step's rate. Using the current rate throughout would show
 * the Divine's own swings as if they were the item's.
 */
export function historyIn(item, ref, items) {
  const refHistory = items.find((other) => other.key === ref.id)?.history ?? [];
  return item.history
    .map((entry, stepsAgo) => {
      const rate = ref.isBase ? 1 : refHistory[stepsAgo]?.price;
      return entry && rate ? { stepsAgo, from: entry.from, price: entry.price / rate } : null;
    })
    .filter(Boolean)
    .reverse();
}

/** Change from the oldest to the newest step that has trades, or null if there is nothing to compare. */
export function percentChange(points) {
  if (points.length < 2) return null;
  const first = points[0].price;
  return ((points[points.length - 1].price - first) / first) * 100;
}

/** "+12.3%", "−4.1%". The sign carries the direction for anyone who can't tell the colours apart. */
export function formatChange(change) {
  if (change == null) return '–';
  // Only items with a handful of trades get here, where one absurd sale makes "+331,847%".
  if (change >= 1000) return '>999%';
  const size = format(Math.abs(change), { maximumFractionDigits: Math.abs(change) >= 100 ? 0 : 1 });
  if (size === '0') return '0%';
  return `${change > 0 ? '+' : '−'}${size}%`;
}

/**
 * Why a price might mislead, or null if it looks sound. The API reports the last known price
 * however old it is, so without this a three-day-old price would look current.
 *
 * The history only tells in which step an item last traded, so the age is counted from the end of
 * that step. Asking "any trades in the newest step?" instead would flag every item each time a new
 * step begins.
 *
 * @param {number} asOf timestamp the dataset is current to
 */
export function priceWarning(item, asOf) {
  if (item.price == null) return 'No price recorded.';
  const lastTraded = item.history.find(Boolean);
  if (!lastTraded) return 'No trades in the last two days, so this price is probably out of date.';
  const hours = Math.floor((asOf - lastTraded.from) / HOUR) - STEP_HOURS;
  if (hours >= STALE_HOURS) return `No trades for at least ${hours} hours, so this price may be out of date.`;
  if (item.traded < THIN_MARKET) return 'With so few trades, one odd trade can skew this price.';
  return null;
}

/**
 * Everything needed to display one item: its display currency, price, history in that currency, and
 * doubts. `price` is in base currency like all others, so it can be multiplied, sorted and converted.
 */
export function quote(item, dataset, preferredId) {
  const unit = pickUnit(item.price ?? 0, dataset.refs, preferredId);
  const points = historyIn(item, unit, dataset.items);
  return {
    unit,
    price: item.price == null ? null : priceIn(item, unit).amount * unit.inBase,
    points,
    change: percentChange(points),
    warning: priceWarning(item, dataset.tradesUntil ?? dataset.fetchedAt),
  };
}

/** Finds the exchange item matching a parsed clipboard item, or null. */
export function findItem(items, parsed) {
  const wanted = [parsed.name, parsed.name.replace(/^Superior /, ''), parsed.baseType].filter(Boolean).map(fold);
  for (const name of wanted) {
    const match = items.find((item) => fold(item.name) === name);
    if (match) return match;
  }
  return null;
}

/**
 * Explains a failed lookup. Gear is the common case and deserves better than "not found".
 * @param checkKey  the key that looks up any item, as shown to the player
 */
export function explainMissing(parsed, dataset, checkKey) {
  const kind = { Unique: 'Uniques are', Normal: 'Gear is', Magic: 'Gear is', Rare: 'Gear is' }[parsed.rarity];
  if (kind) return `${kind} not sold on the Currency Exchange. Hover the item and press ${checkKey} to look it up.`;
  if (dataset.failed.length) return `No price found, but ${dataset.failed.join(', ')} could not be loaded just now.`;
  return `No exchange trades recorded for this item in ${dataset.league.value}.`;
}

/**
 * Every typed word must appear in the name. Best matches first: exact, then names starting
 * with the query, then word starts, then anything else. Ties go to the more traded item, so
 * "chaos" lists Chaos Orb above rarer variants.
 */
export function searchItems(items, query, limit = 100) {
  const folded = fold(query);
  if (!folded) return [];
  const words = folded.split(' ');
  const hits = [];
  for (const item of items) {
    const name = fold(item.name);
    if (!words.every((word) => name.includes(word))) continue;
    const nameWords = name.split(' ');
    const rank =
      name === folded ? 0
      : name.startsWith(folded) ? 1
      : words.every((word) => nameWords.some((w) => w.startsWith(word))) ? 2
      : 3;
    hits.push({ item, rank });
  }
  hits.sort((a, b) => a.rank - b.rank || b.item.traded - a.item.traded);
  return hits.slice(0, limit).map((hit) => hit.item);
}
