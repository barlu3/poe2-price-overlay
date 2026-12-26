// Finds the item tooltip in a standardised picture (see picture.js) and splits it into lines.
//
// The frame around an item's name is the landmark. It is opaque and as wide as the tooltip. Its
// colours and ornaments differ for each rarity, but the rows between the ornaments always follow
// the same pattern:
//
//   top     bright line, darker row, bright band, dark inside
//   bottom  dark inside, bright band, darker row, bright line
//
// Everything below the frame is see-through, so whatever the tooltip covers shows up faintly
// between the text.
//
// Gems have no frame, and that of another item may be covered, or look different one day. Then any
// line of text on the screen may be the name. Which one is can only be told by reading them, so this
// file finds what is worth reading, and index.js picks the right one.

import { inkOf } from './colour.js';

// Rows from the first to the last line of the frame: a name alone, or a name with a base below it.
const FRAME_HEIGHTS = [33, 34, 35, 36, 37, 54, 55, 56, 57, 58, 59];
const MIN_WIDTH = 100;
// The lines of a frame are equally bright from end to end. Other things with a similar pattern
// aren't: separators fade out, and the slots of the skill bar have gaps between them.
const SAME = 0.82;
// How much brighter the bands are than the inside, top and bottom together.
const CONTRAST = 100;

// Text is at least this bright in its strongest colour. What shows through the tooltip is darker.
// In small windows the thin strokes of grey text lose brightness.
const TEXT = 100;
const SMALL_TEXT = 75;
const SMALL = 0.8;
// Next to a letter it is darker than this part of it.
const DARK = 0.55;
// Wider than any space between two words. Those of a name are up to 13 pixels apart, others up to 12.
const WIDE_GAP = 15;
// The longest bar in a letter, such as the foot of an L or the top of a T, in columns.
const LONGEST_BAR = 16;
// Beyond a gap wider than this may be something other than a letter. The icon of a gem is hardly further
// from its name than that, but it goes on below the letters, where text has nothing but descenders and
// dotted lines. So at least this much more of the rows there is lit than on the other side of the gap.
const WORD_GAP = 5;
const ROWS_BELOW = 8;
const LIT = 55;
const ICON = 0.25;
// All letters of a name have the same colour, and the parts of an icon mostly have others. So what is on both
// sides of the gap is compared, up to this many columns of it, by the shares of red, green and blue. Other text
// can have two colours as well, so there mustn't be more on the left than an icon and the edge of the tooltip.
const COLOURED = 20;
const OTHER_COLOUR = 0.3;
const WIDEST_ICON = 80;
// The first letter of a word stands out above the others by this many rows.
const TALLER = 3;
// The largest distance between two lines of one tooltip, across a separator, and from its title to the
// line below.
const MAX_GAP = 60;
// The ends of the frame are decorated, differently for each rarity. Only the plain part between
// them is found, so the tooltip is wider than that by up to this much on each side.
const ENDS = 50;
const USUAL_ENDS = 32;
// How far the decoration reaches into the plain part.
const ORNAMENT = 45;
// It can also hide more of one end than of the other, so the text isn't exactly in the middle of what
// was found. The lines of one tooltip agree on their centre much better than that.
const OFF_CENTRE = 20;
const SAME_CENTRE = 2;
// Names are written larger than the rest: 23 pixels, 20.7 for gems, against 19 for normal text.
const NAME_SIZE = 1.207;
// For a name that can be either, something in between. The reader doesn't need it to be exact.
const ANY_SIZE = 1.14;
// From the left edge of a gem's text to its name, with the icon in between. There are only pictures of
// skill gems, so that of other gems may be a little smaller.
const GEM_ICON = 56;
const LEAST_ICON = 44;
const GEM_WIDTH = 640;
// Level and quality are within this many rows below a gem's name, and start this close to its edge.
const GEM_FACTS = 170;
const GEM_FACTS_START = 70;
// A line may start this much further right than the edge. In front of its first letter is some space.
const GEM_EDGE = 12;
// What the gem does is written below that, in lines about this wide or wider. Those of lists aren't.
const GEM_TEXT = 210;
const GEM_TEXT_WIDTH = 320;
// Where a tooltip isn't above or below the item, it is beside it, and items are up to two slots wide.
const NEAR = 150;
// Names without a frame are looked for in columns this wide, two at a time.
const COLUMN = 32;
// Rows that the letters of a line fill, for any size of text.
const LEAST_ROWS = 9;
const MOST_ROWS = 22;
// Pixels that a name takes up. The longest one has 44 letters.
const SHORTEST_NAME = 16;
const LONGEST_NAME = 520;
// How far a name can be off to the side of the cursor. That of a gem is at the left end.
const NAME_LEFT = 250;
const NAME_RIGHT = 450;
// The two lines in a frame are 22 pixels apart. The first one below the frame is 33 to 38 away, and so
// is any other line that comes after a separator.
const TITLE_GAP = 26;
const BLOCK_GAP = 40;
// The names in a list with icons are up to this far apart.
const LIST_GAP = 110;
const ALIGNED = 3;

/**
 * The tooltips that have a frame.
 * @param p       picture from standardise()
 * @param cursor  { x, y } in that picture
 * @returns [{ left, right, top, bottom, lines }], the hovered item's first. Lines are { left, right,
 *          top, bottom, baseline, inFrame, size }, from top to bottom
 */
export function findTooltips(p, cursor) {
  const tooltips = [];
  for (const frame of findFrames(p)) {
    // Two separators can look like a small frame, but a tooltip never holds another one.
    if (tooltips.some((one) => frame.left > one.left && frame.right < one.right && frame.top > one.top && frame.top < one.bottom)) continue;
    const tooltip = readFrame(p, frame, cursor);
    if (tooltip) tooltips.push(tooltip);
  }
  // Holding Shift shows the equipped item's tooltip as well. The hovered item's own one is above
  // or below the cursor, so being off to the side counts more than being far up or down.
  const distance = (one) => 4 * aside(one, cursor) + Math.max(one.top - cursor.y, cursor.y - one.bottom, 0);
  return tooltips.sort((a, b) => distance(a) - distance(b));
}

/**
 * Lines of text that may say what the hovered item is, for a tooltip without a frame. The screen is
 * full of text, but a tooltip is a block of aligned lines, and the first three of them say it: up to two
 * in the frame, and the kind of item below. So those of all blocks come first, beginning with the block
 * that is nearest to the cursor.
 * @param tooltips  those from findTooltips() that surely are some. What stands in them is no name of
 *                  anything else
 * @returns lines as above, each with the one "above" it in its block, the "other" one of the two that may
 *          be in a frame together, or null for both, the "neighbours" above and below that may be in the
 *          same list, those "under" it that begin further left, and "isHeading" if there is a text below as
 *          in the tooltip of a gem
 */
export function findNames(p, cursor, tooltips) {
  const area = { left: Math.max(cursor.x - 800, 5), right: Math.min(cursor.x + 800, p.width - 5), top: 0, bottom: p.height };
  const isFree = (line) => !tooltips.some((one) => line.right > one.left && line.left < one.right && line.bottom > one.top && line.top < one.bottom);
  const lines = findText(p, area)
    .filter(isFree)
    .sort((a, b) => a.baseline - b.baseline);
  const isAligned = (a, b, most = ALIGNED) => isCentred(a, b) || Math.abs(a.left - b.left) <= most;
  for (const line of lines) {
    const neighbours = lines.filter((one) => {
      const rows = Math.abs(one.baseline - line.baseline);
      return rows > LEAST_ROWS && rows <= LIST_GAP && isAligned(line, one, GEM_EDGE);
    });
    const under = lines.filter((one) => one.baseline > line.bottom && one.baseline <= line.baseline + LIST_GAP && one.left < line.left && one.right > line.left - GEM_ICON);
    const above = neighbours.findLast((one) => one.baseline < line.baseline && line.baseline - one.baseline <= BLOCK_GAP && isAligned(line, one)) ?? null;
    const block = above?.block ?? { ...line };
    const isUnder = ({ top, left, right }) => top > line.bottom && top < line.bottom + GEM_TEXT && left > line.left - NAME_LEFT && right < line.left + GEM_WIDTH;
    const isHeading = lines.some((one) => isUnder(one) && one.right - one.left >= GEM_TEXT_WIDTH);
    Object.assign(line, { neighbours, under, isHeading, above, block, place: above ? above.place + 1 : 0, other: null });
    block.left = Math.min(block.left, line.left);
    block.right = Math.max(block.right, line.right);
    block.bottom = line.bottom;
    if (above && line.baseline - above.baseline < TITLE_GAP) {
      line.other = above;
      above.other ??= line;
    }
  }
  // What is right above or below the cursor comes first. With Shift held, the game shows the equipped item
  // as well, beside the hovered one.
  const distance = ({ block }) =>
    4 * Math.max(block.left - NAME_LEFT - cursor.x, cursor.x - block.right - NAME_RIGHT, 0) +
    Math.max(block.top - cursor.y, cursor.y - block.bottom, 0) +
    Math.abs(centreOf(block) - cursor.x) / 2;
  for (const { origin, ...line } of lines) {
    origin.place = Math.min(origin.place ?? Infinity, line.place);
    origin.distance = Math.min(origin.distance ?? Infinity, distance(line));
  }
  const inOrder = ({ origin: a }, { origin: b }) => (a.place > 2) - (b.place > 2) || a.distance - b.distance || a.place - b.place;
  // Of the versions of a line, those with all that may be its end come first, or the "II" of a name could be
  // lost. On the left it is the other way round: what may be an icon there mostly is one.
  return lines
    .filter(({ left, right }) => right - left > SHORTEST_NAME && right - left < LONGEST_NAME)
    .sort((a, b) => inOrder(a, b) || b.right - a.right || b.left - a.left);
}

/** Whether a tooltip is where the game shows that of the item under the cursor. */
export const isNear = (tooltip, cursor) => aside(tooltip, cursor) < NEAR;

/** Whether two tooltips stand next to each other, as the game shows the equipped item for comparison. */
export const isBeside = (a, b) => a.top < b.bottom && b.top < a.bottom && Math.min(a.right, b.right) - Math.max(a.left, b.left) <= 2 * USUAL_ENDS;

/** How far the cursor is to the left or right of a tooltip. */
const aside = ({ left, right }, { x }) => Math.max(left - x, x - right, 0);

const centreOf = ({ left, right }) => (left + right) / 2;
const isCentred = (a, b) => Math.abs(centreOf(a) - centreOf(b)) <= ALIGNED;

/** The tooltip that belongs to a frame, or null if there is no name in it and it is something else. */
function readFrame(p, frame, cursor) {
  // Text is centred. Anything else in a row (a tier label, artwork showing through) is not.
  const middle = (frame.left + frame.right) / 2;
  const offCentre = (span) => Math.max(span.left - middle, middle - span.right, 0);
  const pick = (spans) => {
    const best = spans.sort((a, b) => offCentre(a) - offCentre(b))[0];
    return best && offCentre(best) === 0 ? best : null;
  };

  const { left, right, top } = frame;
  // A tooltip never covers the cursor, so with the cursor below it, it ends before that. Only at the edge
  // of the window can a cursor below it be further out than the part that was found.
  const isAbove = cursor.y > frame.bottom && (cursor.x > left || left < ENDS) && (cursor.x < right || right > p.width - ENDS);
  const limit = { left: Math.max(left - ENDS, 4), right: Math.min(right + ENDS, p.width - 5) };
  const title = findLines(p, { left: left + ORNAMENT, right: right - ORNAMENT, top: top + 7, bottom: frame.bottom - 6 }, pick, { size: NAME_SIZE, limit });
  // A name is in the middle of its frame. If none is, only a part of the frame was found, and maybe not
  // all of the name either.
  if (title.every((line) => Math.abs(centreOf(line) - middle) >= OFF_CENTRE)) return null;
  const body = findLines(p, { left, right, top: frame.bottom + 3, bottom: isAbove ? Math.min(cursor.y, p.height) : p.height }, pick, { limit });
  const lines = centred(title, body, middle);
  if (!lines[0].inFrame) return null;
  return {
    left: Math.max(left - USUAL_ENDS, 0),
    right: Math.min(right + USUAL_ENDS, p.width),
    top,
    bottom: lines.at(-1).bottom,
    lines,
  };
}

/**
 * The lines of a tooltip. They all share one centre, so what sticks out on one side only isn't part of
 * the text, and neither is what stands beside it.
 * @param middle  roughly where that centre is
 */
function centred(title, body, middle) {
  const lines = [...title.map((line) => ({ ...line, inFrame: true })), ...body.map((line) => ({ ...line, inFrame: false }))];
  const centres = lines.map(centreOf);
  const isSame = (a, b) => Math.abs(a - b) <= SAME_CENTRE;
  // Below the tooltip there may be other text, with a centre of its own. So the higher up a line is,
  // the more it counts.
  const shared = (centre) => centres.reduce((sum, one, i) => sum + (isSame(one, centre) ? 1 / (i + 2) : 0), 0);
  const [best = middle] = centres.filter((one) => Math.abs(one - middle) < OFF_CENTRE).sort((a, b) => shared(b) - shared(a));
  const same = centres.filter((one) => isSame(one, best)).sort((a, b) => a - b);
  const centre = same[same.length >> 1] ?? best;
  return lines
    .filter(({ left, right }) => left < centre && right > centre)
    .map((line) => {
      const half = Math.min(centre - line.left, line.right - centre) + 3;
      return { ...line, left: Math.max(line.left, Math.ceil(centre - half)), right: Math.min(line.right, Math.floor(centre + half)) };
    });
}

/**
 * The tooltip around the name of a gem, or null if there is no room for its icon. The lines that matter
 * for the price (level, quality) start below that icon.
 */
export function aroundGem(p, name) {
  if (name.left < LEAST_ICON) return null;
  const left = Math.max(name.left - GEM_ICON, 8);
  // Further right is a picture of the skill, which is as high as all of these lines together.
  const area = { left: left - 6, right: left + GEM_FACTS_START, top: name.bottom + 4, bottom: Math.min(name.bottom + GEM_FACTS, p.height) };
  const limit = { left: area.left, right: Math.min(left + 500, p.width - 5) };
  let foreign = 0;
  const pick = ([first], { top, bottom }) => {
    if (top === area.top || bottom - top > MOST_ROWS) return null; // the lower part of the icon, or something else's
    if (first.left < left - 3) foreign++;
    return first.left >= left - 3 && first.left < left + GEM_EDGE ? first : null;
  };
  const below = findLines(p, area, pick, { limit });
  // Text that starts further to the left isn't in the same tooltip as this name.
  const lines = below.length > foreign ? below : [];
  return {
    left,
    right: Math.min(left + GEM_WIDTH, p.width),
    top: name.top - 14,
    bottom: lines.at(-1)?.bottom ?? name.bottom,
    lines: [{ ...name, inFrame: true }, ...lines.map((line) => ({ ...line, inFrame: false }))],
  };
}

/**
 * The tooltip below the name of anything else. Its frame wasn't recognised, but its lines still have the
 * same centre. Null if what is below isn't in line with the name.
 * @param title  one or two lines from findNames()
 */
export function belowTitle(p, title, cursor) {
  const { block, bottom } = title.at(-1);
  const middle = Math.round(centreOf(title.at(-1)));
  const area = { left: Math.max(middle - COLUMN, 5), right: Math.min(middle + COLUMN, p.width - 5) };
  const limit = { left: Math.max(middle - 400, 5), right: Math.min(middle + 400, p.width - 5) };
  const pick = (spans) => spans.find((span) => span.left < middle && span.right > middle);
  const isAbove = cursor.y > bottom && cursor.x > block.left - 40 && cursor.x < block.right + 40;
  const body = findLines(p, { ...area, top: bottom + 8, bottom: isAbove ? Math.min(cursor.y, p.height) : p.height }, pick, { limit });
  // In a list, the next name may only share its last word with this centre, and "Ring" says too much.
  if (!body.length || !title.some((line) => isCentred(line, body[0]))) return null;
  const lines = centred(title, body, middle);
  if (!lines[0].inFrame) return null;
  return {
    left: Math.max(Math.min(...lines.map((line) => line.left)) - USUAL_ENDS, 0),
    right: Math.min(Math.max(...lines.map((line) => line.right)) + USUAL_ENDS, p.width),
    top: title[0].top - 10,
    bottom: lines.at(-1).bottom,
    lines,
  };
}

/** Everything in the picture that has the shape of a name frame, the clearest first. */
export function findFrames({ width, height, v }) {
  const row = (n) => n * width;
  const max = Math.max;
  // Lines of the frame are level. Three pixels to the left and right they have the same brightness.
  const even = (i, level) => Math.abs(v[i + 3] - v[i - 3]) < level * 0.4;
  // How much brighter the band is than the inside and the darker row next to it, or 0. The first
  // and last line are thinner than a pixel in small windows, so they only have to be visible.
  const opens = (i) => {
    const band = max(v[i + row(2)], v[i + row(3)], v[i + row(4)]);
    const inside = max(v[i + row(6)], v[i + row(7)]); // the letters of the name begin right below
    if (band - inside < 40 || v[i] < 40) return 0;
    if (band - Math.min(v[i + row(1)], v[i + row(2)]) < 15) return 0;
    return even(i, band) && even(i + row(3), band) ? band - inside : 0;
  };
  const closes = (i) => {
    const band = max(v[i - row(4)], v[i - row(3)], v[i - row(2)]);
    const inside = max(v[i - row(6)], v[i - row(7)]);
    if (band - inside < 40 || band - v[i - row(1)] < 15) return 0;
    return even(i - row(3), band) ? band - inside : 0;
  };

  const found = [];
  for (let y = 0; y < height - FRAME_HEIGHTS.at(-1); y++) {
    for (const [left, right] of runs(width, (x) => opens(row(y) + x) > 0)) {
      const above = level(left, right, (x) => opens(row(y) + x));
      if (above.share < SAME) continue;
      for (const tall of FRAME_HEIGHTS) {
        const below = level(left, right, (x) => closes(row(y + tall) + x));
        const contrast = above.usual + below.usual;
        if (below.share > SAME && contrast > CONTRAST) found.push({ left, right, top: y, bottom: y + tall, contrast });
      }
    }
  }
  // Neighbouring rows fit the same frame almost as well. Keep the clearest and widest of those that
  // overlap.
  const best = [];
  const quality = ({ left, right, contrast }) => contrast * (right - left);
  for (const one of found.sort((a, b) => quality(b) - quality(a))) {
    if (!best.some((other) => one.top < other.bottom && other.top < one.bottom && one.left < other.right && other.left < one.right)) best.push(one);
  }
  return best;
}

/** The usual value between two columns, and the share of columns that are close to it. */
function level(left, right, value) {
  const values = Array.from({ length: right - left + 1 }, (_, n) => value(left + n));
  const usual = [...values].sort((a, b) => a - b)[values.length >> 1];
  return { usual, share: values.filter((one) => Math.abs(one - usual) < usual * 0.25).length / values.length };
}

/** Stretches of a row where the test holds, bridging small gaps. */
function runs(width, test) {
  const list = [];
  let start = -1;
  let last = -1;
  for (let x = 4; x < width - 4; x++) {
    if (!test(x)) continue;
    if (start < 0 || x - last > 12) {
      if (last - start >= MIN_WIDTH) list.push([start, last]);
      start = x;
    }
    last = x;
  }
  if (start >= 0 && last - start >= MIN_WIDTH) list.push([start, last]);
  return list;
}

/**
 * Lines of text in an area. The area has to be within the tooltip, as nothing else is dark enough
 * to tell where a line begins and ends.
 * @param pick   chooses the text among the separate stretches of ink in some rows, or null for none
 * @param size   of the letters, relative to normal text
 * @param limit  { left, right } up to where text may continue outside the area
 */
function findLines(p, { left, right, top, bottom }, pick, { size = 1, limit = { left, right } } = {}) {
  const lines = [];
  const rows = amounts(p, strokes(p), { left, right, top, bottom });
  for (let y = 0; y < rows.length; y++) {
    if (rows[y] < 2) continue;
    let end = y;
    while (rows[end + 1] >= 2) end++;
    const band = { top: top + y, bottom: top + end };
    y = end;
    if (band.bottom - band.top < 7) continue;
    if (band.top - (lines.at(-1)?.bottom ?? top) > MAX_GAP) break;
    const span = pick(findSpans(band), band);
    if (span) lines.push({ ...band, ...span, baseline: findBaseline(p, { ...band, ...span }), size });
  }
  return lines;

  /** Stretches of text in a row, separated by gaps too wide for a space. */
  function findSpans(band) {
    const isLetter = letters(p, band);
    const spans = [];
    let last = -Infinity;
    for (let x = limit.left; x <= limit.right; x++) {
      if (!isLetter(x)) continue;
      if (x - last > WIDE_GAP) spans.push({ left: x, right: x });
      spans.at(-1).right = x;
      last = x;
    }
    return spans;
  }
}

/**
 * Lines of text anywhere, whatever else is in the same rows: icons, other text, or the coloured edge
 * of a stash tab. For that, it goes through the picture in narrow columns. In at least one of them a
 * line stands alone, with clean rows above and below it.
 */
function findText(p, { left, right, top, bottom }) {
  const isStroke = strokes(p);
  const columns = Math.floor((right - left) / COLUMN);
  const rows = Array.from({ length: columns }, (_, n) => amounts(p, isStroke, { left: left + n * COLUMN, right: left + (n + 1) * COLUMN - 1, top, bottom }));

  const lines = [];
  const parts = [];
  // Two columns at a time, so that no name falls between them.
  for (let n = 0; n + 1 < columns; n++) {
    const amount = (y) => (rows[n][y] ?? 0) + (rows[n + 1][y] ?? 0);
    for (let y = 0; y < bottom - top; y++) {
      if (amount(y) < 2) continue;
      let end = y;
      let sum = amount(y);
      while (amount(end + 1) >= 2) sum += amount(++end);
      const tall = end - y + 1;
      const around = amount(y - 3) + amount(y - 2) + amount(end + 2) + amount(end + 3);
      if (tall >= LEAST_ROWS && tall <= MOST_ROWS && around < 4 && sum >= tall * 4) add({ top: top + y, bottom: top + end }, left + (n + 1) * COLUMN);
      y = end;
    }
  }
  return lines;

  /**
   * Follows the text at a place to both ends, up to a wide gap. If there may be something else before that,
   * such as an icon, the line is added in several versions, all with the same "origin". Only reading them
   * can tell which one is right.
   */
  function add(band, place) {
    const isLetter = letters(p, band);
    let start = place;
    for (let away = 1; !isLetter(start) && away < COLUMN; away++) start = isLetter(place - away) ? place - away : place + away;
    if (parts.some((part) => start >= part.left && start <= part.right && Math.abs(band.bottom - part.bottom) < LEAST_ROWS)) return;
    const { isEdge, isOtherColour } = edges(p, { ...band, baseline: findBaseline(p, { ...band, left: place - COLUMN, right: place + COLUMN - 1 }) }, isLetter);
    const follow = (step, from, isOver) => {
      let last = from;
      for (let x = from; x > left && x < right && Math.abs(x - last) <= WIDE_GAP; x += step) {
        if (!isLetter(x)) continue;
        if (Math.abs(x - last) > WORD_GAP && isOver(Math.min(x, last), Math.max(x, last))) break;
        last = x;
      }
      return last;
    };
    const whole = { left: follow(-1, start, () => false), right: follow(1, start, () => false) };
    const isEnd = (before, after) => isEdge(before, after) || (before - whole.left < WIDEST_ICON && isOtherColour(before, after));
    const part = { ...band, left: follow(-1, start, isEnd), right: follow(1, start, isEnd) };
    parts.push(part);
    // The rows of an icon can make a line look like another one. But what ends at the same place is the same.
    const isSame = (line) => Math.abs(line.bottom - band.bottom) < LEAST_ROWS && [part, whole].some(({ right: end }) => Math.abs(line.right - end) <= ALIGNED);
    const origin = lines.find(isSame)?.origin ?? {};
    for (const version of [part, { ...part, right: whole.right }, { ...part, ...whole }]) {
      const isThere = lines.some((line) => line.left === version.left && line.right === version.right && Math.abs(band.bottom - line.bottom) < LEAST_ROWS);
      if (!isThere) lines.push({ ...version, baseline: findBaseline(p, version), size: ANY_SIZE, origin });
    }
  }
}

/** Two ways to tell that text may end at a gap, as there is an icon to the left of it, or the edge of a label. */
function edges(p, { top, bottom, baseline }, isLetter) {
  const { v, width } = p;
  // The bars of two letters can touch, as in "TH". Between their stems there is no gap then.
  const isInk = letters(p, { top: top - TALLER, bottom }, 2 * LONGEST_BAR);
  const isGap = (before, after) => {
    let empty = 0;
    for (let x = before + 1; x < after; x++) if (!isInk(x)) empty++;
    return empty >= WORD_GAP;
  };
  const isLit = (x, row) => v[(baseline + row) * width + Math.min(Math.max(x, 0), width - 1)] > LIT;
  const rows = Array.from({ length: ROWS_BELOW }, (_, n) => n + 1);
  const goesOn = (x) => rows.every((row) => isLit(x, row));
  const lightBelow = (from, step) => {
    let lit = 0;
    for (let n = 0; n < COLUMN; n++) for (const row of rows) if (isLit(from + n * step, row)) lit++;
    return lit / (COLUMN * ROWS_BELOW);
  };
  /** The colour of what is right beside a gap, up to the next one. */
  const colourFrom = (from, step) => {
    let last = from;
    for (let x = from; x >= 0 && x < width && Math.abs(x - from) < COLOURED && Math.abs(x - last) <= WORD_GAP; x += step) if (isLetter(x)) last = x;
    return inkOf(p, { left: Math.min(from, last), right: Math.max(from, last), top, bottom }).shares;
  };
  const isOther = (icon, text) => Math.hypot(...icon.map((share, i) => share - text[i])) > OTHER_COLOUR;
  return {
    isEdge: (before, after) => isGap(before, after) && (goesOn(before) || goesOn(after) || lightBelow(before, -1) - lightBelow(after, 1) > ICON),
    isOtherColour: (before, after) => isGap(before, after) && isOther(colourFrom(before, -1), colourFrom(after, 1)),
  };
}

/** Tells which columns of a line belong to a letter: those with a stroke, or a level bar as in an L or a T. */
function letters(p, { top, bottom }, longest = LONGEST_BAR) {
  const { v, width } = p;
  const isLight = isBright(p);
  const isBar = (i) => {
    const dark = v[i] * DARK;
    let [first, last] = [i, i];
    while (last - first < longest && v[first - 1] >= dark) first--;
    while (last - first < longest && v[last + 1] >= dark) last++;
    return last - first < longest;
  };
  return (x) => {
    for (let y = top; y <= bottom; y++) if (isLight(y * width + x) && isBar(y * width + x)) return true;
    return false;
  };
}

/** Whether a pixel belongs to a stroke: bright, and dark again within a few pixels on both sides. */
function strokes(p) {
  const { v } = p;
  const isLight = isBright(p);
  return (i) => {
    if (!isLight(i)) return false;
    const dark = v[i] * DARK;
    return (v[i - 2] < dark || v[i - 3] < dark || v[i - 4] < dark) && (v[i + 2] < dark || v[i + 3] < dark || v[i + 4] < dark);
  };
}

/** Whether a pixel is as bright as text. */
function isBright({ v, scale }) {
  const darkest = scale < SMALL ? SMALL_TEXT : TEXT;
  return (i) => v[i] >= darkest;
}

/** How many of those pixels each row of an area holds. */
function amounts({ width }, isStroke, { left, right, top, bottom }) {
  const list = new Uint16Array(Math.max(bottom - top, 0));
  for (let y = top; y < bottom; y++) for (let x = left; x <= right; x++) if (isStroke(y * width + x)) list[y - top]++;
  return list;
}

/**
 * The row all letters of a line stand on. The amount of text drops there more than anywhere else, apart
 * from the dotted underline some words have. That has a gap above it, a baseline has letters.
 */
function findBaseline(p, { left, right, top, bottom }) {
  // All that is bright counts, not only strokes: in "Arc", the bars of two letters are in the same row. So
  // are the lowest rows of an O, which may be below what was found of the line.
  const inks = amounts(p, isBright(p), { left, right, top, bottom: bottom + 4 });
  const last = bottom - top;
  const full = Math.max(...inks.subarray(0, last + 1)) * 0.3;
  let best = last; // if there are too few letters to tell
  let most = 0;
  for (let y = 7; y < inks.length - 1; y++) {
    if (inks.subarray(y - 7, y).some((amount) => amount < full)) continue;
    const drop = inks[y] - inks[y + 1];
    if (drop > most) [best, most] = [y, drop];
  }
  return top + best;
}
