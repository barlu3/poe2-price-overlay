import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TooltipReader } from '../src/main/tooltip-reader.js';
import { readTooltip } from '../src/reader/index.js';
import { createLetterReader } from '../src/reader/letters.js';
import { drawGemTooltip, drawTooltip, drawWindow, resize, separate } from './helpers/draw.js';
import { gem, rareRing, uniqueHelmet } from './items.js';

const readLetters = createLetterReader(readFileSync(new URL('../assets/reader.bin', import.meta.url)));
const withoutConfidence = ({ lines }) => lines.map(({ confidence, ...line }) => line);
const texts = ({ lines }) => lines.map(({ text }) => text);

/** The game shows a tooltip above the cursor. */
const below = ({ x, y, width, height }, scale = 1) => ({ x: (x + width / 2) * scale, y: (y + height + 30) * scale });

for (const height of [900, 1080, 1440, 2160]) {
  test(`reads a tooltip in a window ${height} pixels high`, () => {
    const scale = height / 1080;
    const window = drawWindow(700);
    const drawn = drawTooltip(window, 80, 200, rareRing);
    const { box, lines } = readTooltip(resize(window, height), below(drawn, scale), readLetters);

    assert.deepEqual(withoutConfidence({ lines }), rareRing.map(({ confidence, ...line }) => line));
    assert.ok(lines.every(({ confidence }) => confidence > 0.5), 'sure of each letter');
    // The panel is placed next to this box, in pixels of the screen.
    for (const side of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(box[side] - drawn[side] * scale) < 20 * scale, `${side}: ${box[side]}`);
  });
}

test('tells the colours of a unique item apart', () => {
  const window = drawWindow(800);
  const drawn = drawTooltip(window, 80, 200, uniqueHelmet);
  const lines = withoutConfidence(readTooltip(window, below(drawn), readLetters));
  assert.deepEqual(lines.map(({ colour }) => colour), uniqueHelmet.map(({ colour }) => colour));
  // The last two lines tell a story in slanted letters. Nothing depends on those.
  assert.deepEqual(lines.slice(0, 10), uniqueHelmet.slice(0, 10).map(({ confidence, ...line }) => line));
});

test('reads a gem, whose tooltip has no frame', () => {
  const window = drawWindow(900);
  const drawn = drawGemTooltip(window, 100, 300, gem);
  const read = readTooltip(window, below(drawn), readLetters);
  assert.deepEqual(texts(read).filter((text) => /^(herald|level|quality)/.test(text)), ['herald of thunder', 'level: 12', 'quality: +20%']);
  assert.equal(read.lines[0].inFrame, true);
  // Pale is the nearest name in the list for a tinted or white teal, both mean “gem” here.
  assert.ok(['gem', 'pale'].includes(read.lines[0].colour), read.lines[0].colour);
});

test('takes the hovered item, not the equipped one next to it', () => {
  // This is what holding Shift shows.
  const window = drawWindow(1300);
  const ring = drawTooltip(window, 40, 300, rareRing);
  const helmet = drawTooltip(window, 640, 120, uniqueHelmet);
  assert.equal(texts(readTooltip(window, below(ring), readLetters))[0], 'cataclysm turn');
  assert.equal(texts(readTooltip(window, below(helmet), readLetters))[0], "atziri's disdain");
});

test('reads nothing where there is no tooltip', () => {
  const window = drawWindow(700);
  assert.equal(readTooltip(window, { x: 350, y: 600 }, readLetters), null);

  // Two separators, as far apart as the edges of a frame
  for (let y = 300; y < 420; y++) window.data.fill(12, (y * 700 + 100) * 4, (y * 700 + 600) * 4);
  separate(window, 350, 320);
  separate(window, 350, 374);
  assert.equal(readTooltip(window, { x: 350, y: 600 }, readLetters), null);
});

test('works at the edges of the window', () => {
  const window = drawWindow(700);
  drawTooltip(window, 0, 0, rareRing);
  for (const cursor of [{ x: 0, y: 1079 }, { x: 699.6, y: 1079.4 }, { x: 250.3, y: 0 }]) {
    assert.equal(texts(readTooltip(window, cursor, readLetters))[1], 'ruby ring', JSON.stringify(cursor));
  }
});

test('reads in a thread of its own, one answer per picture', async (t) => {
  // The thread doesn't keep a process running, and here nothing else does either.
  const alive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(alive));
  const reader = new TooltipReader();
  const [first, second] = [drawWindow(700), drawWindow(800)];
  const ring = drawTooltip(first, 80, 200, rareRing);
  const helmet = drawTooltip(second, 80, 200, uniqueHelmet);
  const [one, two, broken] = await Promise.allSettled([
    reader.read(first, below(ring)),
    reader.read(second, below(helmet)),
    reader.read(first, null),
  ]);
  assert.equal(texts(one.value)[0], 'cataclysm turn');
  assert.equal(texts(two.value)[0], "atziri's disdain");
  assert.equal(broken.status, 'rejected');
  // and it is still there afterwards
  assert.equal(texts(await reader.read(first, below(ring)))[0], 'cataclysm turn');
});
