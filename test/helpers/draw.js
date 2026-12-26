// Draws what a screenshot of the game with an item's tooltip looks like. The lines of text are cut
// out of real screenshots (pictures/lines.png, 24 rows each), the rest follows what was measured
// in them: how bright each row of a frame is, and how far apart the lines are.

import { readFileSync } from 'node:fs';
import { readPng } from './png.js';

const file = (name) => new URL(`../pictures/${name}`, import.meta.url);
const sheet = readPng(file('lines.png'));
const index = JSON.parse(readFileSync(file('lines.json'), 'utf8'));

const COLOURS = {
  neutral: [255, 255, 250],
  magic: [140, 140, 255],
  pale: [184, 218, 241],
  rare: [255, 250, 110],
  unique: [255, 128, 32],
  currency: [255, 237, 194],
  red: [235, 0, 0],
  gem: [43, 255, 245],
};
const FRAMES = { neutral: [200, 200, 190], magic: [140, 140, 255], rare: [255, 220, 110], unique: [255, 140, 80] };
// Brightness of the rows at the top and bottom edge of a frame.
const TOP = [162, 38, 248, 128, 144, 8];
const BOTTOM = [29, 120, 108, 69, 7, 115];

/** An empty window of the game, with something to see everywhere. */
export function drawWindow(width = 1000, height = 1080) {
  const window = { width, height, data: Buffer.alloc(width * height * 4, 255) };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const light = 110 + 50 * Math.sin(x / 17) + 45 * Math.sin(y / 13 + x / 90) + ((x * 7 + y * 13) % 23);
      paint(window, x, y, [light, light * 0.8, light * 0.6]);
    }
  }
  return window;
}

/**
 * @param lines     as in ../items.js, with texts that are on the sheet
 * @param isFramed  false for a tooltip whose frame can't be recognised
 * @param width     otherwise as wide as the longest line needs
 * @returns { x, y, width, height } of the tooltip
 */
export function drawTooltip(window, x, y, lines, { isFramed = true, width = Math.max(...lines.map(({ text }) => widthOf(text))) + 42 } = {}) {
  const title = lines.filter(({ inFrame }) => inFrame);
  const tall = title.length === 1 ? 36 : 58;
  const middle = Math.round(x + width / 2);
  const places = [];
  let baseline = y + tall + 24;
  title.forEach((line, i) => places.push({ ...line, baseline: y + 25 + i * 22 }));
  lines.slice(title.length).forEach((line, i) => {
    if (i) baseline += line.startsSection ? 31 : 22;
    places.push({ ...line, baseline });
  });
  const height = baseline + 12 - y;

  // The body lets the scenery shine through, the frame doesn't.
  for (let row = isFramed ? y + tall : y; row < y + height; row++) for (let at = x; at < x + width; at++) dim(window, at, row, 0.18);
  if (isFramed) drawFrame(window, x, y, width, tall, FRAMES[title[0].colour]);
  for (const line of places) {
    if (line.startsSection && !line.inFrame && line !== places[title.length]) separate(window, middle, line.baseline - 24);
    write(window, middle, line.baseline, line);
  }
  return { x, y, width, height };
}

/** Lines at the top and bottom with darkness in between, and a diamond at both ends, where the real ones have ornaments. */
function drawFrame(window, x, y, width, tall, colour, ends = 38) {
  for (let row = 0; row < tall; row++) {
    const fromEnd = tall - row;
    const light = TOP[row] ?? (fromEnd <= BOTTOM.length ? BOTTOM[BOTTOM.length - fromEnd] : 18);
    for (let at = 0; at < width; at++) {
      const fromSide = Math.min(at, width - 1 - at);
      const ring = Math.abs(fromSide - 18) + Math.abs(row - tall / 2) * 0.7;
      const strength = fromSide < ends ? 120 + 100 * Math.sin(ring / 2.5) : light;
      paint(window, x + at, y + row, colour.map((part) => (part * strength) / 255));
    }
  }
}

/**
 * A gem has no frame, but an icon, and its text starts at the left.
 * @param looksFramed  whether what is behind its name happens to look like a frame
 */
export function drawGemTooltip(window, x, y, [title, ...lines], { looksFramed = false } = {}) {
  const height = 200;
  for (let row = y; row < y + height; row++) for (let at = x; at < x + 520; at++) dim(window, at, row, 0.18);
  for (let row = 8; row < 55; row++) for (let at = 8; at < 55; at++) paint(window, x + at, y + row, [40, 60, 90 + ((row * at) % 160)]);
  const middle = x + 64 + widthOf(title.text) / 2;
  if (looksFramed) drawFrame(window, x + 10, y + 3, 2 * (middle - x - 10), 36, FRAMES.neutral, 0);
  write(window, middle, y + 28, { ...title, colour: 'gem' }, 1.086);
  let baseline = y + 58;
  for (const line of lines) {
    baseline += line.startsSection ? 28 : 24;
    write(window, x + 8 + widthOf(line.text) / 2, baseline, line);
  }
  return { x, y, width: 520, height };
}

/** Text that belongs to no tooltip, such as a label or a list, whose lines are further apart. */
export function drawText(window, x, y, lines, colour = 'neutral') {
  const width = Math.max(...lines.map(widthOf)) + 16;
  for (let row = y; row < y + lines.length * 27 + 4; row++) for (let at = x; at < x + width; at++) dim(window, at, row, 0.1);
  lines.forEach((text, i) => write(window, x + 8 + widthOf(text) / 2, y + 20 + i * 27, { text, colour }));
}

/** The thin line between two sections, brightest in the middle. */
export function separate(window, middle, y, rows = [78, 195, 194, 78]) {
  rows.forEach((light, row) => {
    for (let off = -110; off <= 110; off++) {
      const strength = (light / 255) * (1 - Math.abs(off) / 110);
      paint(window, middle + off, y + row, [255 * strength, 200 * strength, 110 * strength]);
    }
  });
}

/** The same picture in a window of another height. */
export function resize(window, height) {
  const scale = window.height / height;
  if (scale === 1) return window;
  const out = { width: Math.floor(window.width / scale), height, data: Buffer.alloc(Math.floor(window.width / scale) * height * 4, 255) };
  const across = parts(out.width, scale, window.width);
  const down = parts(height, scale, window.height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < out.width; x++) {
      const sum = [0, 0, 0];
      for (const [row, a] of down[y]) for (const [column, b] of across[x]) for (let c = 0; c < 3; c++) sum[c] += window.data[(row * window.width + column) * 4 + c] * a * b;
      out.data.set(sum, (y * out.width + x) * 4);
    }
  }
  return out;
}

/** Which old pixels make up each new one: all it covers when shrinking, the two nearest otherwise. */
function parts(count, scale, limit) {
  return Array.from({ length: count }, (_, i) => {
    if (scale < 1) {
      const centre = Math.min(Math.max((i + 0.5) * scale - 0.5, 0), limit - 1);
      const first = Math.floor(centre);
      return [[first, 1 - (centre - first)], [Math.min(first + 1, limit - 1), centre - first]];
    }
    const list = [];
    for (let k = Math.floor(i * scale); k < (i + 1) * scale && k < limit; k++) {
      list.push([k, (Math.min(k + 1, (i + 1) * scale) - Math.max(k, i * scale)) / scale]);
    }
    return list;
  });
}

function widthOf(text) {
  return find(text).width;
}

function find(text) {
  const row = index.findIndex(([known]) => known === text);
  if (row < 0) throw new Error(`no picture of “${text}”`);
  return { top: row * 24, width: index[row][1] };
}

/** Writes a line around a middle, its letters standing on the baseline. Names are larger. */
function write(window, middle, baseline, { text, colour, inFrame }, size = inFrame ? 1.207 : 1) {
  const { top, width } = find(text);
  const at = (x, y) => (x < 0 || x >= width || y < 0 || y >= 24 ? 0 : sheet.data[((top + y) * sheet.width + x) * 4]);
  const left = Math.round(middle - (width * size) / 2);
  // Letters are 15 rows tall at most. What is above them on the sheet was behind them in the game.
  const rows = inFrame ? 2 : 6 * size; // below a name it would be the edge of the original frame
  for (let y = -Math.ceil(15 * size); y <= rows; y++) {
    for (let x = 0; x < width * size; x++) {
      const [px, py] = [x / size, 17 + y / size];
      const [x0, y0] = [Math.floor(px), Math.floor(py)];
      const [fx, fy] = [px - x0, py - y0];
      const light = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
      const cover = Math.min(1, light / 200);
      if (cover > 0.12) blend(window, left + x, baseline + y, COLOURS[colour], cover);
    }
  }
}

function paint({ data, width }, x, y, [r, g, b]) {
  data.set([b, g, r], (y * width + x) * 4);
}

function blend({ data, width }, x, y, [r, g, b], cover) {
  const i = (y * width + x) * 4;
  [b, g, r].forEach((value, c) => (data[i + c] = data[i + c] * (1 - cover) + value * cover));
}

function dim({ data, width }, x, y, share) {
  const i = (y * width + x) * 4;
  for (let c = 0; c < 3; c++) data[i + c] *= share;
}
