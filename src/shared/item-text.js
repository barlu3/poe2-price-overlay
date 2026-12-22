// Path of Exile 2 puts a plain-text description on the clipboard when you press Ctrl+C over
// an item. This module turns that text into { name, stack, ... } and does nothing else, so it
// can be tested without the game running.
//
// Typical input:
//   Item Class: Stackable Currency
//   Rarity: Currency
//   Exalted Orb
//   --------
//   Stack Size: 7/20
//   --------
//   ...

const SEPARATOR = '--------';
const CLASS = 'Item Class: ';
const RARITY = 'Rarity: ';
const STACK = 'Stack Size: ';

/**
 * True for text the game copied. Used to tell a fresh item copy apart from whatever the
 * player already had on the clipboard. Some gems have no "Item Class" line, hence "Rarity".
 */
export function isItemText(text) {
  return text.startsWith(CLASS) || text.startsWith(RARITY);
}

/** @returns {null | {name: string, baseType: string|null, rarity: string|null, itemClass: string|null, stack: number}} */
export function parseItemText(raw) {
  if (!raw || !isItemText(raw)) return null;

  const text = raw
    .replaceAll('\u200b', '') // zero-width spaces stand in for gem icons
    .replace(/<<[^>]*>>/g, '') // markup the game sometimes leaves in names
    // Gear you lack the stats for gets this extra line plus a separator above its name.
    .replace(/^You cannot use this item\..*\r?\n-{8}\r?\n/m, '');
  const lines = text.split(/\r?\n/).map((line) => line.trim());

  const end = lines.indexOf(SEPARATOR);
  const head = end === -1 ? lines : lines.slice(0, end);
  let itemClass = null;
  let rarity = null;
  const names = [];
  for (const line of head) {
    if (line.startsWith(CLASS)) itemClass = line.slice(CLASS.length);
    else if (line.startsWith(RARITY)) rarity = line.slice(RARITY.length);
    else if (line) names.push(line);
  }
  if (!names.length) return null;

  return { name: names[0], baseType: names[1] ?? null, rarity, itemClass, stack: parseStack(lines) };
}

function parseStack(lines) {
  const line = lines.find((l) => l.startsWith(STACK));
  if (!line) return 1;
  // Large stacks carry a thousands separator that depends on the player's locale
  // ("2,448/40", "2.448/40", "2 448/40"), so keep only the digits.
  const count = Number(line.slice(STACK.length).split('/')[0].replace(/\D/g, ''));
  return count > 0 ? count : 1;
}
