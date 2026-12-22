// Makes assets/names.json, the names of all items and modifiers, from the lists that come with
// Exiled Exchange 2. See README.md in this folder.
//
//   node dev/names/make.mjs <folder with items.ndjson, stats.ndjson and LICENSE>

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Lexicon } from '../../src/trade/lexicon.js';

const from = process.argv[2];
const assets = path.join(import.meta.dirname, '../../assets');
const read = (file) => readFileSync(path.join(from, file), 'utf8');
const rows = (file) => read(file).trim().split('\n').map((line) => JSON.parse(line));
const sorted = (names) => [...new Set(names)].sort();

// Leftovers in the game's files that no player gets to see are marked as "do not translate".
const isReal = (text) => Boolean(text) && !/DNT|UNUSED/.test(text);
const items = rows('items.ndjson').filter(({ name }) => isReal(name));
const named = (namespace) => sorted(items.filter((item) => item.namespace === namespace).map(({ name }) => name));

const uniques = {};
for (const name of named('UNIQUE')) uniques[name] = sorted(items.filter((item) => item.namespace === 'UNIQUE' && item.name === name).map(({ unique }) => unique.base));

// One text often has several ids: "explicit.stat_1" when rolled, "rune.stat_1" when added by a rune.
// The texts are those of the trade site, and it counts in their terms: "20% reduced Flask Charges
// used" is +20 there, while "10% reduced Attack Speed" is -10 of "#% increased Attack Speed".
const stats = {};
const listed = rows('stats.ndjson')
  .flatMap((row) => row.stats ?? [row])
  .map(({ ref, matchers, trade }) => ({ ref, matchers, ids: Object.values(trade?.ids ?? {}).flat(), hasOptions: Boolean(trade?.option) }))
  .filter(({ ref, ids }) => ids.length && isReal(ref));
for (const { ref, ids } of listed) stats[ref] = sorted([...(stats[ref] ?? []), ...ids]);

// The game sometimes says it differently. "Bow Attacks fire # additional Arrows" reads "an additional
// Arrow" if it is one, and a negative "Gain # Life per enemy killed" reads "Lose". What the app can't
// find out by itself goes into the list, with the values the site has for it if they aren't those of
// the text, or with a factor of -1.
const wordings = {};
const lexicon = new Lexicon({ types: [], gems: [], uniques: {}, stats, wordings: {} });
const EXAMPLES = [12, 34, 56, 78, 90];
const count = (text) => text.split('#').length - 1;
for (const { ref, matchers, ids, hasOptions } of listed) {
  // Options are for choosing one of hundreds of skills or passives, and totals aren't on any item.
  if (hasOptions || ids.every((id) => id.startsWith('pseudo.'))) continue;
  const own = matchers.filter(({ string }) => string === ref);
  const isTurned = own.length > 0 && own.every(({ negate }) => negate);
  for (const { string, value, negate = false } of matchers) {
    const text = string.trim();
    if (!isReal(text) || text === ref || Object.hasOwn(wordings, text)) continue;
    const factor = negate === isTurned ? 1 : -1;
    // The site has no number for what is written without one, such as "Attacks Chain an additional time".
    const fixed = !count(ref) ? [] : !count(text) && value !== undefined ? [value * factor] : null;
    if (count(ref) !== (fixed ?? { length: count(text) }).length) continue;
    let i = 0;
    const found = lexicon.findStat(text.replace(/#/g, () => EXAMPLES[i++]));
    const values = fixed ?? EXAMPLES.slice(0, i).map((one) => one * factor);
    if (found?.isExact && String(found.values) === String(values)) continue;
    wordings[text] = { of: ref, ...(fixed ? { values: fixed } : factor < 0 && { factor }) };
  }
}

// What the trade site calls the currencies that offers are made in.
const currencies = Object.fromEntries(items.filter(({ tradeTag }) => tradeTag).map(({ tradeTag, name }) => [tradeTag, name]));

const names = { types: named('ITEM'), gems: named('GEM'), uniques, stats, wordings, currencies };
const text = Object.entries(names).map(([key, value]) => `"${key}": ${oneEntryPerLine(value)}`);
writeFileSync(path.join(assets, 'names.json'), `{\n${text.join(',\n')}\n}\n`);
writeFileSync(path.join(assets, 'names-license.txt'), `names.json is made from the item and modifier lists of Exiled Exchange 2\nhttps://github.com/Kvan7/Exiled-Exchange-2\n\n${read('LICENSE')}`);

console.log(Object.entries(names).map(([key, value]) => `${key}: ${Object.keys(value).length}`).join(', '));

/** So that a change to the file shows which names are new. */
function oneEntryPerLine(value) {
  if (Array.isArray(value)) return `[\n${value.map((one) => JSON.stringify(one)).join(',\n')}\n]`;
  return `{\n${Object.entries(value).map(([key, one]) => `${JSON.stringify(key)}: ${JSON.stringify(one)}`).join(',\n')}\n}`;
}
