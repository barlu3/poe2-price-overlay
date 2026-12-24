// What an item is worth and whether it sells, judging by what others ask for the same or a similar one.

// The next buyer picks the cheapest of the comparable offers. Three of them, so that a single odd
// one doesn't decide the price.
const CHEAPEST = 3;
// Unless there are fewer than this. Then most of what is on sale is there because it costs too
// much, and all but the cheapest of them say little.
const MANY = 8;
const HOUR = 60 * 60_000;
export const DAY = 24 * HOUR;

/**
 * @param offers  [{ amount, currency }], all that compare with the item or the cheapest of them
 * @param total   how many there are
 * @param rate    gives what one unit of a currency is worth, or null if that isn't known
 * @returns { price, low, high, count } in the unit of the rates, or null without usable offers.
 *          low and high are the range of the cheapest few, and count says how many these are. The
 *          price is their median, or the lowest if hardly any are on sale
 */
export function estimate(offers, total, rate) {
  const prices = offers
    .map(({ amount, currency }) => amount * rate(currency))
    .filter((price) => price > 0)
    .sort((a, b) => a - b)
    .slice(0, CHEAPEST);
  if (!prices.length) return null;
  const middle = total < MANY ? 0 : (prices.length - 1) / 2;
  return { price: (prices[Math.floor(middle)] + prices[Math.ceil(middle)]) / 2, low: prices[0], high: prices.at(-1), count: prices.length };
}

/**
 * Whether somebody buys the item for its value. What was sold is published for the Currency Exchange
 * only, so for anything else the offers that are left have to tell:
 *   "low"     one that is as good as the item and costs no more has been waiting for over a day
 *   "high"    the cheapest few were listed only hours ago. Whatever was there before them is gone
 *   "medium"  neither
 *   null      too few offers to tell
 * On made-up markets, about 6 in 10 items with a high demand sold within a day, 4 in 10 with a medium
 * and 2 in 10 with a low one. There is no telling how many were sold: guesses from the same offers
 * were no better than always naming the same number.
 * @param offers  as for estimate(), which gives the price, and with { listedAt, isClose }. The latter
 *                says whether an offer is as good as the item
 * @returns { level, proof } with the offer that has been waiting for the longest time if it's low,
 *          otherwise { level, newest, oldest } with the times when the cheapest few were listed
 */
export function demandAt(price, offers, rate, now = Date.now()) {
  const priced = offers.map((offer) => ({ ...offer, price: offer.amount * rate(offer.currency) })).filter((offer) => offer.price > 0);
  const waiting = priced.filter((offer) => offer.isClose && offer.price <= price && now - offer.listedAt > DAY);
  if (waiting.length) return { level: 'low', proof: waiting.reduce((a, b) => (b.listedAt < a.listedAt ? b : a)) };
  if (priced.length < CHEAPEST) return { level: null };

  const times = priced
    .sort((a, b) => a.price - b.price)
    .slice(0, CHEAPEST)
    .map(({ listedAt }) => listedAt);
  // The geometric mean, so that two fresh ones aren't outweighed by a third that has been forgotten.
  const typical = Math.exp(average(times.map((time) => Math.log(Math.max(now - time, 0) + HOUR / 2))));
  return { level: typical < DAY ? 'high' : 'medium', newest: Math.max(...times), oldest: Math.min(...times) };
}

/** The average, or null for an empty list. */
export const average = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

/** "just now", "4 min", "3 h", "2 days" */
export function formatAge(milliseconds) {
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day' : `${days} days`;
}
