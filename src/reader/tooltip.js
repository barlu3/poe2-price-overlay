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
// Wider than any space between two words of normal size.
const WIDE_GAP = 14;
// The largest distance between two lines of one tooltip, across a separator.
const MAX_GAP = 60;
// The ends of the frame are decorated, differently for each rarity. Only the plain part between
// them is found, so the tooltip is wider than that by up to this much on each side.
const ENDS = 50;
const USUAL_ENDS = 32;
// How far the decoration reaches into the plain part.
const ORNAMENT = 45;
// Names are written larger than the rest: 23 pixels, 20.7 for gems, against 19 for normal text.
const NAME_SIZE = 1.207;
const GEM_NAME_SIZE = 1.086;
// From the left edge of a gem's text to its name, with the icon in between.
const GEM_ICON = 56;
// Level and quality are within this many rows below a gem's name.
const GEM_FACTS = 170;

/**
 * @param p       picture from standardise()
 * @param cursor  { x, y } in that picture
 * @returns { left, right, top, bottom, lines } or null. Lines are { left, right, top, bottom,
 *          baseline, inFrame, size }, from top to bottom
 */
export function findTooltip(p, cursor) {
  const tooltips = [];
  for (const frame of findFrames(p)) {
    // Two separators can look like a small frame, but a tooltip never holds another one.
    if (tooltips.some((one) => frame.left > one.left && frame.right < one.right && frame.top > one.top && frame.top < one.bottom)) continue;
    const tooltip = readFrame(p, frame, cursor);
    if (tooltip) tooltips.push(tooltip);
  }
  if (!tooltips.length) return findGemTooltip(p, cursor);
  // Holding Shift shows the equipped item's tooltip as well. The hovered item's own one is above
  // or below the cursor, so being off to the side counts more than being far up or down.
  const distance = ({ left, right, top, bottom }) =>
    4 * Math.max(left - cursor.x, cursor.x - right, 0) + Math.max(top - cursor.y, cursor.y - bottom, 0);
  return tooltips.sort((a, b) => distance(a) - distance(b))[0];
}

/** The tooltip that belongs to a frame, or null if there is no name in it and it is something else. */
function readFrame(p, frame, cursor) {
  // Text is centred. Anything else in a row (a tier label, artwork showing through) is not.
  const middle = (frame.left + frame.right) / 2;
  const offCentre = (span) => Math.max(span.left - middle, middle - span.right, 0);
  const pick = (spans) => {
    const best = spans.sort((a, b) => offCentre(a) - offCentre(b))[0];
    return best && offCentre(best) === 0 ? best : null;
  };

  // A tooltip never covers the cursor, so with the cursor below it, it ends before that.
  const isAbove = cursor.y > frame.bottom && cursor.x > frame.left - 40 && cursor.x < frame.right + 40;
  const limit = { left: Math.max(frame.left - ENDS, 4), right: Math.min(frame.right + ENDS, p.width - 5) };
  const { left, right, top } = frame;
  const title = findLines(p, { left: left + ORNAMENT, right: right - ORNAMENT, top: top + 7, bottom: frame.bottom - 6 }, pick, { size: NAME_SIZE, limit });
  if (!title.length) return null;
  const body = findLines(p, { left, right, top: frame.bottom + 3, bottom: isAbove ? Math.min(cursor.y, p.height) : p.height }, pick, { limit });
  const lines = [...title.map((line) => ({ ...line, inFrame: true })), ...body.map((line) => ({ ...line, inFrame: false }))];
  trim(lines);
  return {
    left: Math.max(left - USUAL_ENDS, 0),
    right: Math.min(right + USUAL_ENDS, p.width),
    top,
    bottom: lines.at(-1)?.bottom ?? frame.bottom,
    lines,
  };
}

/** All lines share one centre, so what sticks out on one side only isn't part of the text. */
function trim(lines) {
  const centres = lines.map(({ left, right }) => (left + right) / 2).sort((a, b) => a - b);
  const centre = centres[centres.length >> 1];
  for (const line of lines) {
    const half = Math.min(centre - line.left, line.right - centre) + 3;
    line.left = Math.max(line.left, Math.ceil(centre - half));
    line.right = Math.min(line.right, Math.floor(centre + half));
  }
}

/**
 * Skill gems have no frame. Their name is written in teal next to an icon, and the lines that
 * matter for the price (level, quality) start below that icon.
 */
function findGemTooltip(p, cursor) {
  const { width, height, v } = p;
  const isTeal = (i) => {
    if (v[i] < 110) return false;
    const [r, g, b] = p.colourAt(i % width, Math.floor(i / width));
    return b > g * 0.75 && b < g * 1.12 && r < g * 0.75;
  };
  const from = Math.max(cursor.x - 800, 0);
  const to = Math.min(cursor.x + 800, width);
  const counts = Array.from({ length: height }, (_, y) => {
    let count = 0;
    for (let x = from; x < to; x++) if (isTeal(y * width + x)) count++;
    return count;
  });
  // The letters of a name fill about 14 rows, and each of them well.
  let best = null;
  for (let y = 0; y < height; y++) {
    let end = y;
    let ink = 0;
    while (end < height && counts[end] >= 12) ink += counts[end++];
    if (end - y >= 9 && end - y <= 22 && ink > (best?.ink ?? 200)) best = { top: y, bottom: end - 1, ink };
    y = end;
  }
  if (!best) return null;

  const longest = (spans) => spans.sort((one, two) => two.right - two.left - (one.right - one.left))[0];
  const [name] = findLines(p, { left: from + 4, right: to - 5, top: best.top - 2, bottom: best.bottom + 3 }, longest, { size: GEM_NAME_SIZE, counted: isTeal });
  if (!name) return null;
  const left = Math.max(name.left - GEM_ICON, 4);
  const below = findLines(
    p,
    { left: left - 6, right: Math.min(left + 500, width - 5), top: name.bottom + 4, bottom: Math.min(name.bottom + GEM_FACTS, height) },
    (spans) => (spans[0]?.left < left + 12 ? spans[0] : null),
  );
  const right = Math.min(left + 640, width);
  const lines = [{ ...name, inFrame: true }, ...below.map((line) => ({ ...line, inFrame: false }))];
  return { left, right, top: name.top - 14, bottom: below.at(-1)?.bottom ?? name.bottom, lines };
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
 * @param pick     chooses the text among the separate stretches of ink in a row, or null for none
 * @param size     of the letters, relative to normal text
 * @param limit    { left, right } up to where text may continue outside the area
 * @param counted  which pixels count, for text in a known colour
 */
function findLines(p, { left, right, top, bottom }, pick, { size = 1, limit = { left, right }, counted = () => true } = {}) {
  const { width, v } = p;
  const darkest = p.scale < SMALL ? SMALL_TEXT : TEXT;
  const isStroke = (i) => {
    // Bright, and dark again within a few pixels on both sides.
    const level = v[i];
    if (level < darkest || !counted(i)) return false;
    const dark = level * 0.55;
    return (v[i - 2] < dark || v[i - 3] < dark || v[i - 4] < dark) && (v[i + 2] < dark || v[i + 3] < dark || v[i + 4] < dark);
  };
  /** How much text each row holds between two columns. */
  const amounts = (from, to, first, last) => {
    const list = new Uint16Array(Math.max(to - from, 0));
    for (let y = from; y < to; y++) for (let x = first; x <= last; x++) if (isStroke(y * width + x)) list[y - from]++;
    return list;
  };

  const lines = [];
  const rows = amounts(top, bottom, left, right);
  for (let y = 0; y < rows.length; y++) {
    if (rows[y] < 2) continue;
    let end = y;
    while (rows[end + 1] >= 2) end++;
    const band = { top: top + y, bottom: top + end };
    y = end;
    if (band.bottom - band.top < 7) continue;
    if (lines.length && band.top - lines.at(-1).bottom > MAX_GAP) break;
    const span = pick(findSpans(band));
    if (span) lines.push({ ...band, ...span, baseline: findBaseline(band, span), size });
  }
  return lines;

  /** Stretches of text in a row, separated by gaps too wide for a space. */
  function findSpans(band) {
    const spans = [];
    let last = -Infinity;
    for (let x = limit.left; x <= limit.right; x++) {
      let hit = false;
      for (let y = band.top; y <= band.bottom && !hit; y++) hit = isStroke(y * width + x);
      if (!hit) continue;
      if (x - last > WIDE_GAP * size) spans.push({ left: x, right: x });
      spans.at(-1).right = x;
      last = x;
    }
    return spans;
  }

  /**
   * The row all letters stand on. The amount of text drops there more than anywhere else, apart
   * from the dotted underline some words have. That has a gap above it, a baseline has letters.
   */
  function findBaseline(band, span) {
    const inks = amounts(band.top - 1, band.bottom + 3, span.left, span.right);
    const full = Math.max(...inks) * 0.3;
    let best = 0;
    for (let y = 7; y < inks.length - 1; y++) {
      if (inks.subarray(y - 7, y).some((amount) => amount < full)) continue;
      if (inks[y] - inks[y + 1] > inks[best] - inks[best + 1]) best = y;
    }
    return band.top - 1 + best;
  }
}
