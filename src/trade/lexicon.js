// The item names and modifiers that exist, and a search among them that forgives reading errors.
//
// A misread letter is harmless: "Fire Resistapce" can only be one thing. A misread number is not,
// because every number is plausible. So letters may differ from the known text, numbers are never
// touched, and a line that is too far from everything known counts as unreadable.

// Letters that may be wrong, as a share of the text.
const TOLERANCE = 0.16;

// The names of equipment have no more words than this.
const LONGEST_TYPE = 5;
// How many more letters have to fit to make up for a wrong one.
const LETTERS_PER_ERROR = 3;

// "58", "+58", "1.45", and "36(30-39)" as the game writes it while Alt is held
const NUMBER = /([+-]?\d+(?:\.\d+)?)(?:\(-?[\d.]+(?:-|–)-?[\d.]+\))?/g;
const WITH_RANGE = /[+-]?\d+(?:\.\d+)?\((-?[\d.]+)-(-?[\d.]+)\)/g;

export const plain = (text) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[’`]/g, "'")
    .replace(/[–—]/g, '-')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** The names in the prices from poe2scout, for learn(). They may be newer than those in names.json. */
export function namesIn({ items, uniques }) {
  const namesOf = (test) => items.filter(({ category }) => test(category === 'lineagesupportgems')).map(({ name }) => name);
  return {
    types: namesOf((isGem) => !isGem),
    gems: namesOf((isGem) => isGem),
    uniques: (uniques?.items ?? []).map(({ name, type }) => ({ name, type })),
  };
}

export class Lexicon {
  #uniques = new Map(); // name -> [{ name, type }], as many uniques exist on several bases
  #types = new Map(); // name -> { type, isGem }
  #stats = new Map(); // text with # for numbers -> [{ text, literals, stats: [{ id, kind }], values, factor }]
  #totals = new Map();
  #ids = new Set(); // of all modifiers that the trade site can search for

  /** @param names  the content of assets/names.json */
  constructor({ types, gems, uniques, stats, wordings }) {
    for (const type of types) this.#types.set(plain(type), { type, isGem: false });
    for (const type of gems) this.#types.set(plain(type), { type, isGem: true });
    for (const [name, bases] of Object.entries(uniques)) this.#uniques.set(plain(name), bases.map((type) => ({ name, type })));
    for (const [text, ids] of Object.entries(stats)) {
      const { key, numbers } = template(text);
      const forms = this.#stats.get(key) ?? this.#stats.set(key, []).get(key);
      const found = ids.map((id) => ({ id, kind: id.split('.')[0] }));
      for (const id of ids) this.#ids.add(id);
      const same = forms.find((form) => String(form.literals) === String(numbers));
      if (same) same.stats.push(...found);
      else forms.push({ text, literals: numbers, stats: found });
      const total = found.find(({ kind }) => kind === 'pseudo');
      if (total) this.#totals.set(text.replace('+#', '#'), total.id);
    }
    // Other ways the game says the same: { of: text, values: if they aren't those in the line, factor }
    for (const [wording, { of, ...rest }] of Object.entries(wordings)) {
      const { key, numbers } = template(wording);
      const { text, stats: ids } = this.#stats.get(template(of).key).find((form) => form.text === of);
      const forms = this.#stats.get(key) ?? this.#stats.set(key, []).get(key);
      forms.push({ text, literals: numbers, stats: ids, ...rest });
    }
  }

  /**
   * Adds names from another source that are not in the file, such as those of a new league.
   * @param types    ["Divine Orb"]
   * @param gems     ["Dialla's Desire"]
   * @param uniques  [{ name, type }]
   */
  learn({ types, gems, uniques }) {
    for (const [names, isGem] of [[types, false], [gems, true]]) {
      for (const type of names) if (!this.#types.has(plain(type))) this.#types.set(plain(type), { type, isGem });
    }
    for (const { name, type } of uniques) if (!this.#uniques.has(plain(name))) this.#uniques.set(plain(name), [{ name, type }]);
  }

  /** Whether the trade site has a modifier with this id. It refuses a search with one that it hasn't. */
  hasStat(id) {
    return this.#ids.has(id);
  }

  /** The id of one of the totals the trade site can add up, such as "# total maximum Life". */
  findTotal(text) {
    return this.#totals.get(text) ?? null;
  }

  /**
   * @param base  the item type below the name. Few uniques share one, so a badly read name can
   *              still be recognised by it
   * @returns [{ name, type }] of the unique with this name, or null
   */
  findUnique(text, base) {
    const found = closest(this.#uniques, plain(text));
    if (found) return found.value;
    const type = this.findType(base)?.type;
    if (!type) return null;
    return closest(this.#uniques, plain(text), (uniques) => uniques.some((unique) => unique.type === type), 0.4)?.value ?? null;
  }

  /** All uniques made from a base, for unidentified ones that only show the base. */
  uniquesOf(type) {
    return [...this.#uniques.values()].flat().filter((unique) => unique.type === type);
  }

  /** @returns { type, isGem } of the item type with this name, or null */
  findType(text) {
    return this.#closestType(plain(text ?? ''))?.value ?? null;
  }

  /** "Waystone (Tier 15)" is one letter away from "(Tier 16)", so numbers have to be the same. */
  #closestType(text) {
    const read = tellApart(text);
    const numbers = numbersIn(read);
    return closest(this.#types, read, (_, key) => numbersIn(key) === numbers);
  }

  /** The item type inside a magic item's name, such as "Ruby Ring" in "Flaming Ruby Ring of the Lynx". */
  findTypeInside(text) {
    const words = plain(text).split(' ');
    let best = null;
    for (let size = 1; size <= Math.min(words.length, LONGEST_TYPE); size++) {
      for (let from = 0; from + size <= words.length; from++) {
        const part = words.slice(from, from + size).join(' ');
        const found = this.#closestType(part);
        if (!found) continue;
        // The more letters fit, the better. "Ring" is an item as well, but not the one in "Rvby Ring".
        // Yet "Reinforced Imperial Greathelm" is no misread "Runeforged Imperial Greathelm".
        const score = part.length - found.errors * LETTERS_PER_ERROR;
        if (!best || score > best.score) best = { score, type: found.value };
      }
    }
    return best?.type ?? null;
  }

  /**
   * @returns { text, stats: [{ id, kind }], values, isExact } for a line such as
   *          "+58 to maximum Mana", or null
   */
  findStat(line) {
    const { key, numbers } = template(line);
    let best = this.#lookUp(key, numbers);
    // The list mostly has the "increased" form only. "10% reduced" is -10% there. The two words are
    // so alike that one can pass for a misreading of the other, so the closest entry counts.
    for (const [shown, listed] of [['reduced', 'increased'], ['less', 'more'], ['increased', 'reduced'], ['more', 'less']]) {
      if (best?.errors === 0 || !key.includes(` ${shown} `)) continue;
      const opposite = this.#lookUp(key.replace(` ${shown} `, ` ${listed} `), numbers);
      if (opposite && (!best || opposite.errors < best.errors)) best = { ...opposite, values: opposite.values.map((value) => -value) };
    }
    if (!best) return null;
    const { errors, ...stat } = best;
    return { ...stat, isExact: errors === 0 };
  }

  /** The same for the text of a modifier, such as "# to maximum Mana", and the numbers in it. */
  statOf(text, values) {
    const { stats } = this.#stats.get(template(text).key).find((form) => form.text === text);
    return { text, stats, values, isExact: true };
  }

  /** What can be rolled, if a line says so: [[30, 39]] for "+36(30-39) to maximum Life". Otherwise null. */
  findRanges(line) {
    const text = tellApart(plain(line));
    const [low, high] = ['$1', '$2'].map((end) => this.findStat(text.replace(WITH_RANGE, end)));
    if (!low || !high || String(low.values) === String(high.values)) return null;
    return low.values.map((value, i) => [value, high.values[i]].sort((a, b) => a - b));
  }

  #lookUp(key, numbers) {
    const found = closest(this.#stats, key, (forms) => pickForm(forms, numbers));
    if (!found) return null;
    const { text, literals, stats, factor = 1, values = numbers.filter((_, i) => literals[i] === null).map((number) => number * factor) } = pickForm(found.value, numbers);
    return { text, stats, errors: found.errors, values: [...values] };
  }
}

/** Some modifiers contain fixed numbers. Those must be the same in the line. */
function pickForm(forms, numbers) {
  const fits = forms.filter(({ literals }) => literals.length === numbers.length && literals.every((literal, i) => literal === null || literal === numbers[i]));
  const fixed = ({ literals }) => literals.filter((literal) => literal !== null).length;
  return fits.sort((a, b) => fixed(b) - fixed(a))[0];
}

/** "+36(30-39) to maximum Life" -> { key: "# to maximum life", numbers: [36] }. A # is kept as null. */
export function template(text) {
  const numbers = [];
  const key = tellApart(plain(text)).replace(new RegExp(`\\+?#|${NUMBER.source}`, 'g'), (match, number) => {
    numbers.push(number === undefined ? null : Number(number));
    return '#';
  });
  return { key, numbers };
}

/** The game's font draws 0 like a small o and 1 much like an i or l. What surrounds them decides. */
export function tellApart(text) {
  return text
    .replace(/(?<=[\d.+(-])o(?![a-z])/g, '0')
    .replace(/(?<=[\d.+(-])[il](?![a-z])|(?<![a-z])[il](?=\d)/g, '1')
    .replace(/(?<=[a-z])0|0(?=[a-z]{2})/g, 'o')
    .replace(/(?<=[a-z])1(?=[a-z ]|$)/g, 'l');
}

/** All numbers in a name, also a Roman one at its end, as in "Aftershock II". An I looks much like an l. */
function numbersIn(name) {
  return String(name.match(/\d+| [ivl]+$/g)).replaceAll('l', 'i');
}

/** The entry whose key is nearest to a text, unless even that one is too different. */
function closest(map, text, accept = () => true, tolerance = TOLERANCE) {
  const exact = map.get(text);
  if (exact && accept(exact, text)) return { value: exact, errors: 0 };
  let limit = Math.floor(text.length * tolerance);
  let best = null;
  for (const [key, value] of map) {
    if (Math.abs(key.length - text.length) > limit || !accept(value, key)) continue;
    const errors = distance(key, text, limit);
    if (errors <= limit && (!best || errors < best.errors)) {
      best = { value, errors };
      limit = errors; // only better ones from here on
    }
  }
  return best;
}

/** Letters to change, add or remove to get from one text to the other. Gives up above the limit. */
export function distance(a, b, limit = Infinity) {
  let before = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(before[j] + 1, row[j - 1] + 1, before[j - 1] + (a[i - 1] !== b[j - 1]));
      if (row[j] < least) least = row[j];
    }
    if (least > limit) return Infinity;
    before = row;
  }
  return before[b.length];
}
