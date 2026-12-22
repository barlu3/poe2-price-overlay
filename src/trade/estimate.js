// What an item is worth, judging by what others ask for the same or a similar one.

// Enough to not depend on a single odd offer, few enough to stay at the cheap end, which is what
// a buyer would pick.
const CHEAPEST = 5;

/**
 * @param offers  [{ amount, currency }]
 * @param rate    gives what one unit of a currency is worth, or null if that isn't known
 * @returns { price, low, high, count } in the unit of the rates, or null without usable offers.
 *          The price is the median of the cheapest offers, low and high are their range
 */
export function estimate(offers, rate) {
  const prices = offers
    .map(({ amount, currency }) => amount * rate(currency))
    .filter((price) => price > 0)
    .sort((a, b) => a - b)
    .slice(0, CHEAPEST);
  if (!prices.length) return null;
  const middle = (prices.length - 1) / 2;
  const price = (prices[Math.floor(middle)] + prices[Math.ceil(middle)]) / 2;
  return { price, low: prices[0], high: prices.at(-1), count: prices.length };
}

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
