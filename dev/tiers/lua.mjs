// Reads the Lua files of Path of Building that hold nothing but a table, without running them.

/**
 * @param source  of a file that either returns a table, or fills one entry by entry:
 *                return { ["Strength1"] = { type = "Suffix", "+(5-8) to Strength", level = 1 } }
 *                itemBases["Metadata/..."] = { name = "Ruby Ring" }
 * @returns the same as an object. A table without any keys becomes a list. In others, what has no
 *          key goes into "lines"
 */
export function readTable(source) {
  let at = 0;
  const take = (pattern) => {
    for (const next of [/(?:\s|--[^\n]*)*/y, pattern]) {
      next.lastIndex = at;
      const found = next.exec(source);
      if (!found) return null;
      at = next.lastIndex;
      if (next === pattern) return found;
    }
  };
  const value = () => {
    const [text] = take(/"(?:[^"\\]|\\[^])*"/y) ?? [];
    if (text) return JSON.parse(text);
    const [word] = take(/-?\d[\d.]*|true|false|nil/y) ?? [];
    if (word) return word === 'nil' ? null : JSON.parse(word);
    if (take(/\{/y)) return table();
    throw new Error(`Not a plain value: ${source.slice(at, at + 60)}`);
  };
  const table = () => {
    const entries = {};
    const lines = [];
    while (!take(/\}/y)) {
      const [, quoted, number, plain] = take(/(?:\["((?:[^"\\]|\\[^])*)"\]|\[(\d+)\]|([A-Za-z_]\w*))\s*=/y) ?? [];
      const key = quoted ?? number ?? plain;
      if (key === undefined) lines.push(value());
      else entries[key] = value();
      take(/[,;]/y);
    }
    if (!Object.keys(entries).length) return lines;
    return lines.length ? { ...entries, lines } : entries;
  };

  const start = source.search(/^return\s*\{/m);
  if (start >= 0) {
    at = source.indexOf('{', start) + 1;
    return table();
  }
  const entries = {};
  for (const line of source.matchAll(/^\w+\["([^"]+)"\]\s*=\s*\{/gm)) {
    at = line.index + line[0].length;
    entries[line[1]] = table();
  }
  return entries;
}
