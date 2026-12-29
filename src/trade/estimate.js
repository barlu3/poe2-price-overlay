// What an item is worth and whether it sells, judging by what others ask for the same or a similar one.

// Buyers take one of the cheaper offers, so the cheapest quarter of them says what the item is worth.
// It has to be a share of them, not a fixed number. The more there are, the more of them have the
// wrong price by mistake or lack something that no search asks for, and those come first. The three
// cheapest of thirty would be just that.
const SHARE = 1 / 4;
// But at least three, so that a single odd one doesn't decide the price. These are enough if all are
// exactly the same, as nobody has a reason to take a dearer one then.
const CHEAPEST = 3;
// With fewer than this, most of what is on sale is there because it costs too much, and all but the
// cheapest of them say little.
export const MANY = 8;
const HOUR = 60 * 60_000;
export const DAY = 24 * HOUR;
// How long offers wait for a buyer if the demand is high, and from when on it is low.
const SOON = 12 * HOUR;
const LONG = 2 * DAY;

/** How many of so many offers are the cheap ones that decide the price. */
export const howManyCheap = (total, isAlike) => Math.min(isAlike ? CHEAPEST : Math.max(Math.round(total * SHARE), CHEAPEST), total);

/**
 * @param offers   [{ amount, currency }], all that compare with the item or the cheapest of them
 * @param total    how many there are
 * @param rate     gives what one unit of a currency is worth, or null if that isn't known
 * @param isAlike  whether they are all the same thing
 * @returns { price, low, high, count } in the unit of the rates, or null without usable offers.
 *          low and high are the range of the cheapest few, and count says how many these are. The
 *          price is their median, or the lowest if hardly any are on sale
 */
export function estimate(offers, total, rate, isAlike = false) {
  const prices = offers
    .map(({ amount, currency }) => amount * rate(currency))
    .filter((price) => price > 0)
    .sort((a, b) => a - b)
    .slice(0, howManyCheap(total, isAlike));
  if (!prices.length) return null;
  const middle = total < MANY ? 0 : (prices.length - 1) / 2;
  return { price: (prices[Math.floor(middle)] + prices[Math.ceil(middle)]) / 2, low: prices[0], high: prices.at(-1), count: prices.length };
}

/**
 * The value if only one or two offers match. The cheapest of these is mostly still there because it
 * costs too much, and the cheapest of those that come close lacks something. On made-up markets, the
 * one was typically 1.7 times as dear as the item, and the other 0.6 times.
 * @param match, other  what estimate() says about the two groups
 */
export const between = (match, other) => Math.sqrt(match.low * other.low);

/**
 * Whether somebody buys the item for its value. What was sold is published for the Currency Exchange
 * only, so for anything else the offers that are left have to tell. Buyers take those first that cost
 * no more than the item would, so what counts is how long these have been waiting:
 *   "high"    only for hours. Whatever was there before them is gone
 *   "low"     for days
 *   "medium"  for something in between
 *   null      too few offers to tell
 * On made-up markets, 46% of the items with a high demand sold within a day, 20% of those with a
 * medium and 12% of those with a low one. There is no telling how many were sold: guesses from the
 * same offers were no better than always naming the same number.
 * @param offers  as for estimate(), which gives the price, and with { listedAt }
 * @returns { level, proof } with the offer that has been waiting for the longest time if it's low,
 *          otherwise { level, newest, oldest } with the times when they were listed
 */
export function demandAt(price, offers, rate, now = Date.now()) {
  const cheaper = offers.filter(({ amount, currency }) => {
    const theirs = amount * rate(currency);
    return theirs > 0 && theirs <= price;
  });
  if (!cheaper.length) return { level: null };
  const times = cheaper.map(({ listedAt }) => listedAt);
  // The geometric mean, so that two fresh ones aren't outweighed by a third that has been forgotten.
  const typical = Math.exp(average(times.map((time) => Math.log(Math.max(now - time, 0) + HOUR / 2))));
  if (typical > LONG) return { level: 'low', proof: cheaper.reduce((a, b) => (b.listedAt < a.listedAt ? b : a)) };
  if (offers.length < CHEAPEST) return { level: null };
  return { level: typical < SOON ? 'high' : 'medium', newest: Math.max(...times), oldest: Math.min(...times) };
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
