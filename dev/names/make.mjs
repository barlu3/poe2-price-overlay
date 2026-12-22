// Makes assets/names.json, the names of all items and modifiers, from the lists that come with
// Exiled Exchange 2. See README.md in this folder.
//
//   node dev/names/make.mjs <folder with items.ndjson, stats.ndjson and LICENSE>

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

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
const stats = {};
for (const row of rows('stats.ndjson')) {
  for (const { ref, trade } of row.stats ?? [row]) {
    const ids = Object.values(trade?.ids ?? {}).flat();
    if (ids.length && isReal(ref)) stats[ref] = sorted([...(stats[ref] ?? []), ...ids]);
  }
}

// What the trade site calls the currencies that offers are made in.
const currencies = Object.fromEntries(items.filter(({ tradeTag }) => tradeTag).map(({ tradeTag, name }) => [tradeTag, name]));

const names = { types: named('ITEM'), gems: named('GEM'), uniques, stats, currencies };
const text = Object.entries(names).map(([key, value]) => `"${key}": ${oneEntryPerLine(value)}`);
writeFileSync(path.join(assets, 'names.json'), `{\n${text.join(',\n')}\n}\n`);
writeFileSync(path.join(assets, 'names-license.txt'), `names.json is made from the item and modifier lists of Exiled Exchange 2\nhttps://github.com/Kvan7/Exiled-Exchange-2\n\n${read('LICENSE')}`);

console.log(Object.entries(names).map(([key, value]) => `${key}: ${Object.keys(value).length}`).join(', '));

/** So that a change to the file shows which names are new. */
function oneEntryPerLine(value) {
  if (Array.isArray(value)) return `[\n${value.map((one) => JSON.stringify(one)).join(',\n')}\n]`;
  return `{\n${Object.entries(value).map(([key, one]) => `${JSON.stringify(key)}: ${JSON.stringify(one)}`).join(',\n')}\n}`;
}
