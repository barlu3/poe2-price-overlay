// From a screenshot to the text of the tooltip in it. Runs in a worker thread (worker.js), as it
// takes long enough to be felt if the app did nothing else meanwhile.

import { inkOf, nameColour } from './colour.js';
import { STANDARD_HEIGHT, standardise } from './picture.js';
import { cutStrip } from './strip.js';
import { aroundGem, belowTitle, findNames, findTooltips, isBeside, isNear } from './tooltip.js';

// How far from the cursor a tooltip can reach, in the pixels of a 1080 pixel high window.
const REACH = 1000;
// Lines are 22 pixels apart, or 30 and more with one of the thin separators in between.
const SECTION_GAP = 26;
// Items are up to four slots high, and the tooltip is right above or below them, or beside the cursor.
const TALLEST_ITEM = 240;
// How much text may be read in search of a name, in pixels along the lines. Most screens have less, and
// this much takes about a second.
const MOST_READ = 12000;
// Single strokes of the scenery can look like a letter or two. The shortest thing below a name is "Bow".
const SHORTEST_TEXT = 3;

/**
 * @param frame        { data, width, height } of the whole game window, 4 bytes per pixel (BGRA)
 * @param cursor       { x, y } in pixels of the frame
 * @param readLetters  from createLetterReader()
 * @param known        tells items from other text: { itemIn(lines), kindOf(text) }, for lines like those
 *                     below. See readItem() and kindOf() in ../trade/item.js
 * @returns { box, lines } or null if there is no tooltip. The box is in pixels of the frame, the
 *          lines are [{ text, confidence, colour, inFrame, startsSection }] from top to bottom
 */
export function readTooltip(frame, cursor, readLetters, known) {
  // With the cursor outside the window, nothing in it is hovered.
  if (cursor.x < 0 || cursor.y < 0 || cursor.x > frame.width || cursor.y > frame.height) return null;
  const scale = frame.height / STANDARD_HEIGHT;
  const left = Math.max(0, Math.round(cursor.x - REACH * scale));
  const right = Math.min(frame.width, Math.round(cursor.x + REACH * scale));
  const picture = standardise(frame, { x: left, y: 0, width: right - left, height: frame.height }, scale);
  // Whole pixels, as the search counts from there.
  const at = { x: Math.round((cursor.x - left) / scale), y: Math.round(cursor.y / scale) };

  // Reading takes by far the most time, so nothing is read twice, and only what is needed.
  let amount = 0;
  const texts = new Map();
  const kinds = remember(known.kindOf);
  const kindOf = (line) => kinds(read(line).text);
  const itemIn = remember((tooltip) => known.itemIn(readLines(headOf(tooltip))));

  const tooltips = findTooltips(picture, at).filter((one) => !isGem(one));
  const found = choose();
  return found ? { box: boxOf(found), lines: readLines(found.lines) } : null;

  function choose() {
    const near = tooltips.filter((one) => isNear(one, at));
    const described = near.find(isDescription);
    const unknown = near.find(isUnknown);
    if (described) {
      // The nearer one may be the title of a window. But if both are side by side, it is the hovered item,
      // and the game shows the equipped one for comparison.
      const isEquipped = unknown && near.indexOf(unknown) < near.indexOf(described) && isBeside(unknown, described);
      return isEquipped ? unknown : described;
    }
    const names = near.filter(itemIn);
    for (const line of findNames(picture, at, tooltips.filter(isDescription))) {
      if (amount > MOST_READ) break;
      const tooltip = below(line);
      if (tooltip && isDescription(tooltip)) return tooltip;
      if (tooltip) names.push(tooltip);
    }
    // If the app doesn't know the hovered item, other names on the screen would only be wrong.
    return unknown ?? names[0] ?? tooltips.find(itemIn);
  }

  /**
   * Labels, lists and the titles of windows have names as well, and some have a frame. In the tooltip of
   * an item, the kind of item is below, or at least no other name.
   */
  function isDescription(tooltip) {
    const kind = kindBelow(tooltip);
    return kind === 'class' || (kind === null && itemIn(tooltip) !== null);
  }

  /** Something in a frame that is where the hovered item's tooltip has to be, but no name in any list. */
  function isUnknown(tooltip) {
    return kindBelow(tooltip) === null && Math.max(tooltip.top - at.y, at.y - tooltip.bottom) < TALLEST_ITEM;
  }

  /** Gems have no frame. What looks like one around the name of a gem is only a part of its description. */
  function isGem(tooltip) {
    return kindBelow(tooltip) !== 'class' && kindOf(tooltip.lines[0]) === 'gem';
  }

  /** What the first line below the name is, or undefined if there is none. */
  function kindBelow({ lines }) {
    const first = lines.find((line) => !line.inFrame && read(line).text.length >= SHORTEST_TEXT);
    return first && kindOf(first);
  }

  /** The lines that say what something is: those in the frame, and the first one below that has any text. */
  function headOf({ lines }) {
    const end = lines.findIndex((line) => !line.inFrame && read(line).text);
    return end < 0 ? lines : lines.slice(0, end + 1);
  }

  /** The tooltip without a frame that has this line as its name, or null. */
  function below(line) {
    const kind = kindOf(line);
    if (kind === 'gem') {
      const tooltip = aroundGem(picture, line);
      if (!tooltip || !isNear(tooltip, at)) return null;
      // In a list, or right above the tooltip of another gem, the text below belongs to the next name. It can
      // even be a part of that name, from its second word on.
      const first = tooltip.lines[1];
      const isWhole = (one) => Math.abs(one.baseline - first?.baseline) < 3 && one.left < first.left - 3;
      const next = [...line.neighbours.filter((one) => one.baseline > line.baseline), ...line.under.filter(isWhole)].find(kindOf);
      if (next && !(first?.bottom < next.top)) return null;
      return isDescription(tooltip) || (line.isHeading && !line.neighbours.some(kindOf)) ? tooltip : null;
    }
    // The name of a magic item is in no list, but "Boots" right below it says that it is one.
    const name = kind === 'class' && line.above && !kindOf(line.above) ? line.above : line;
    if (name === line && kind !== 'item') return null;
    const titles = [[name]];
    if (name.other) {
      const both = [name, name.other].sort((a, b) => a.baseline - b.baseline);
      // The base of a unique alone would be read as an unidentified one, so its name has to be known as
      // well. Otherwise the other line may be anything that happens to stand there.
      if (both.every((one) => colourOf(one) === 'unique')) titles.pop();
      titles.unshift(both);
    }
    const tooltips = titles.map((title) => belowTitle(picture, title, at));
    return tooltips.find((one) => one && isNear(one, at) && kindBelow(one) === 'class' && itemIn(one)) ?? null;
  }

  function readLines(lines) {
    return lines
      .map((line, i) => ({
        ...read(line),
        colour: colourOf(line),
        inFrame: line.inFrame,
        startsSection: i === 0 || lines[i - 1].inFrame !== line.inFrame || line.baseline - lines[i - 1].baseline > SECTION_GAP,
      }))
      .filter((line) => line.text);
  }

  function read(line) {
    const { left, right, baseline, size } = line;
    const place = [left, right, baseline, size].join();
    if (!texts.has(place)) {
      texts.set(place, readLetters(cutStrip(picture, line)));
      amount += right - left;
    }
    return texts.get(place);
  }

  function colourOf(line) {
    return nameColour(inkOf(picture, line).shares);
  }

  function boxOf(tooltip) {
    return {
      x: left + tooltip.left * scale,
      y: tooltip.top * scale,
      width: (tooltip.right - tooltip.left) * scale,
      height: (tooltip.bottom - tooltip.top) * scale,
    };
  }
}

/** The same function, but it works out each result only once. */
function remember(work) {
  const results = new Map();
  return (key) => {
    if (!results.has(key)) results.set(key, work(key));
    return results.get(key);
  };
}
