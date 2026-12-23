// The game says what a line is through its colour: an orange name is a unique, a yellow one a
// rare, modifiers are blue, "Corrupted" is red.

/** The average colour of a line's letters, as shares of the strongest of red, green and blue. */
export function inkOf({ width, v, colourAt }, { left, right, top, bottom }) {
  let peak = 0;
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) peak = Math.max(peak, v[y * width + x]);
  const sum = [0, 0, 0];
  let count = 0;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (v[y * width + x] < peak * 0.85) continue; // the soft edges of letters mix with what is behind them
      colourAt(x, y).forEach((value, i) => (sum[i] += value));
      count++;
    }
  }
  const strongest = Math.max(...sum);
  return { level: strongest / count, shares: sum.map((value) => value / strongest) };
}

// What the game uses, as shares of the strongest colour. Measured in screenshots, apart from gem
// and quest, which are the values of the trade site.
const COLOURS = {
  neutral: [1, 1, 0.98], // white for normal items and values, grey for labels
  magic: [0.65, 0.65, 1], // magic items, and most modifiers
  pale: [0.92, 0.99, 1], // runes. Enchantments and crafted modifiers are [0.76, 0.9, 1], which is nearest to this as well
  rare: [1, 0.98, 0.42],
  unique: [1, 0.53, 0.14],
  currency: [1, 0.93, 0.76],
  gem: [0.17, 1, 0.96],
  quest: [0.29, 1, 0.25],
  red: [1, 0, 0], // "Corrupted", and requirements that are not met
};

/** The name of the nearest colour in the list above. */
export function nameColour(shares) {
  const difference = (colour) => Math.hypot(...colour.map((value, i) => value - shares[i]));
  return Object.keys(COLOURS).reduce((best, name) => (difference(COLOURS[name]) < difference(COLOURS[best]) ? name : best));
}
