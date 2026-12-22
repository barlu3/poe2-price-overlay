// The item names and modifiers the trade site knows, and a search that forgives reading errors.
//
// A misread letter is harmless: "Fire Resistapce" can only be one thing. A misread number is not,
// because every number is plausible. So letters may differ from the known text, numbers are never
// touched, and a line that is too far from everything known counts as unreadable.

// Letters that may be wrong, as a share of the text.
const TOLERANCE = 0.16;

// "58", "+58", "1.45", and "36(30-39)" as the game writes it while Alt is held
const NUMBER = /([+-]?\d+(?:\.\d+)?)(?:\(-?[\d.]+(?:-|–)-?[\d.]+\))?/g;

export const plain = (text) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[’`]/g, "'")
    .replace(/[–—]/g, '-')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export class Lexicon {
  #uniques = new Map(); // name -> [{ name, type }], as a few uniques exist on several bases
  #types = new Map();
  #stats = new Map(); // text with # for numbers -> [{ literals, stats: [{ id, kind }] }]

  /**
   * @param items  "result" of the trade site's item list: [{ id, entries: [{ name?, type, flags? }] }]
   * @param stats  "result" of its modifier list: [{ id, entries: [{ id, text, type }] }]
   */
  constructor({ items, stats }) {
    for (const { id: group, entries } of items) {
      for (const { name, type, disc } of entries) {
        if (name) push(this.#uniques, plain(name), { name, type, group, disc });
        else if (!this.#types.has(plain(type))) this.#types.set(plain(type), { type, group, disc });
      }
    }
    for (const { entries } of stats) {
      for (const { id, text, type: kind } of entries) {
        const { key, numbers } = template(text);
        const forms = this.#stats.get(key) ?? this.#stats.set(key, []).get(key);
        const same = forms.find((form) => String(form.literals) === String(numbers));
        if (same) same.stats.push({ id, kind });
        else forms.push({ text, literals: numbers, stats: [{ id, kind }] });
      }
    }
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

  /** @returns { type, group } of the item type with this name, or null */
  findType(text) {
    return this.#closestType(plain(text ?? ''))?.value ?? null;
  }

  /** "Waystone (Tier 15)" is one letter away from "(Tier 16)", so numbers have to be the same. */
  #closestType(text) {
    const read = tellApart(text);
    const numbers = String(read.match(/\d+/g));
    return closest(this.#types, read, (_, key) => String(key.match(/\d+/g)) === numbers);
  }

  /** The item type inside a magic item's name, such as "Ruby Ring" in "Flaming Ruby Ring of the Lynx". */
  findTypeInside(text) {
    const words = plain(text).split(' ');
    for (let size = words.length; size > 0; size--) {
      for (let from = 0; from + size <= words.length; from++) {
        const found = this.#types.get(words.slice(from, from + size).join(' '));
        if (found) return found;
      }
    }
    // Nothing fits exactly, so allow reading errors.
    let best = null;
    for (let size = Math.min(words.length, 5); size > 0; size--) {
      for (let from = 0; from + size <= words.length; from++) {
        const found = this.#closestType(words.slice(from, from + size).join(' '));
        if (found && (!best || found.errors < best.errors)) best = found;
      }
      if (best) return best.value;
    }
    return null;
  }

  /**
   * @returns { text, stats: [{ id, kind }], values, isExact } for a line such as
   *          "+58 to maximum Mana", or null
   */
  findStat(line) {
    const { key, numbers } = template(line);
    const direct = this.#lookUp(key, numbers);
    if (direct) return direct;
    // The list only has the "increased" form. "10% reduced" is -10% there.
    for (const [shown, listed] of [['reduced', 'increased'], ['less', 'more'], ['increased', 'reduced'], ['more', 'less']]) {
      if (!key.includes(` ${shown} `)) continue;
      const opposite = this.#lookUp(key.replace(` ${shown} `, ` ${listed} `), numbers);
      if (opposite) return { ...opposite, values: opposite.values.map((value) => -value) };
    }
    return null;
  }

  #lookUp(key, numbers) {
    const found = closest(this.#stats, key, (forms) => pickForm(forms, numbers));
    if (!found) return null;
    const { text, literals, stats } = pickForm(found.value, numbers);
    return { text, stats, isExact: found.errors === 0, values: numbers.filter((_, i) => literals[i] === null) };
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
function tellApart(text) {
  return text
    .replace(/(?<=[\d.+(-])o(?![a-z])/g, '0')
    .replace(/(?<=[\d.+(-])[il](?![a-z])/g, '1')
    .replace(/(?<=[a-z])0|0(?=[a-z]{2})/g, 'o')
    .replace(/(?<=[a-z])1(?=[a-z ]|$)/g, 'l');
}

function push(map, key, value) {
  if (map.has(key)) map.get(key).push(value);
  else map.set(key, [value]);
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
