import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TooltipReader } from '../src/main/tooltip-reader.js';
import { readTooltip } from '../src/reader/index.js';
import { createLetterReader } from '../src/reader/letters.js';
import { findNames } from '../src/reader/tooltip.js';
import { kindOf, readItem } from '../src/trade/item.js';
import { Lexicon } from '../src/trade/lexicon.js';
import { drawGemTooltip, drawText, drawTooltip, drawWindow, resize, separate } from './helpers/draw.js';
import * as items from './items.js';

const { gem, rareRing, uniqueHelmet } = items;
const readLetters = createLetterReader(readFileSync(new URL('../assets/reader.bin', import.meta.url)));
const lexicon = new Lexicon(items.names);
const known = { itemIn: (lines) => readItem(lines, lexicon), kindOf: (text) => kindOf(text, lexicon) };
const find = (window, cursor, read = readLetters) => readTooltip(window, cursor, read, known);
const withoutConfidence = ({ lines }) => lines.map(({ confidence, ...line }) => line);
const texts = ({ lines }) => lines.map(({ text }) => text);

/** Nothing but some strokes in the dark, each given as [left, right, top, bottom]. */
function sketch(strokes, colourAt = () => [200, 200, 200]) {
  const p = { width: 600, height: 80, scale: 1, v: new Uint8Array(600 * 80), colourAt };
  for (const [left, right, top, bottom] of strokes) for (let y = top; y <= bottom; y++) p.v.fill(200, y * p.width + left, y * p.width + right + 1);
  return p;
}
const linesIn = (p, cursor) => findNames(p, cursor, []).map(({ left, right }) => [left, right]);
/** Upright strokes, 3 pixels wide, that start at the given places. */
const letters = (places, top = 20, bottom = 33) => places.map((x) => [x, x + 2, top, bottom]);

/** The game shows a tooltip above the cursor, or below it if there is no room. */
const below = ({ x, y, width, height }, scale = 1) => ({ x: (x + width / 2) * scale, y: (y + height + 30) * scale });
const above = ({ x, y, width }) => ({ x: x + width / 2, y: y - 30 });

for (const height of [900, 1080, 1440, 2160]) {
  test(`reads a tooltip in a window ${height} pixels high`, () => {
    const scale = height / 1080;
    const window = drawWindow(700);
    const drawn = drawTooltip(window, 80, 200, rareRing);
    const { box, lines } = find(resize(window, height), below(drawn, scale));

    assert.deepEqual(withoutConfidence({ lines }), rareRing.map(({ confidence, ...line }) => line));
    assert.ok(lines.every(({ confidence }) => confidence > 0.5), 'sure of each letter');
    // The panel is placed next to this box, in pixels of the screen.
    for (const side of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(box[side] - drawn[side] * scale) < 20 * scale, `${side}: ${box[side]}`);
  });
}

test('tells the colours of a unique item apart', () => {
  const window = drawWindow(800);
  const drawn = drawTooltip(window, 80, 200, uniqueHelmet);
  const lines = withoutConfidence(find(window, below(drawn)));
  assert.deepEqual(lines.map(({ colour }) => colour), uniqueHelmet.map(({ colour }) => colour));
  // The last two lines tell a story in slanted letters. Nothing depends on those.
  assert.deepEqual(lines.slice(0, 10), uniqueHelmet.slice(0, 10).map(({ confidence, ...line }) => line));
});

test('reads a gem, whose tooltip has no frame', () => {
  const window = drawWindow(900);
  const drawn = drawGemTooltip(window, 100, 300, gem);
  const read = find(window, below(drawn));
  // The tags in the second line aren't in capitals. The reader doesn't know small letters, and nothing depends on them.
  assert.deepEqual(texts(read).toSpliced(1, 1), texts({ lines: gem }).toSpliced(1, 1));
  assert.equal(read.lines[0].inFrame, true);
  // Pale is the nearest name in the list for a tinted or white teal, both mean “gem” here.
  assert.ok(['gem', 'pale'].includes(read.lines[0].colour), read.lines[0].colour);
});

// Skills, stash tabs and much else on the screen have teal letters as well.
for (const [where, x, y] of [['elsewhere', 60, 760], ['beside its name', 650, 308], ['right above it', 180, 262]]) {
  test(`finds a gem although there is more teal text ${where}`, () => {
    const window = drawWindow(1250);
    const drawn = drawGemTooltip(window, 100, 300, gem);
    drawText(window, x, y, ['adds 10(6-10) to 15(12-17) physical damage to attacks'], 'gem');
    assert.deepEqual(texts(find(window, below(drawn))).filter((text) => /^(herald|level|adds)/.test(text)), ['herald of thunder', 'level: 12']);
  });
}

// There are only pictures of some texts, so those stand in for the others.
const standIns = [...rareRing, ...uniqueHelmet].map(({ text }) => text);
const { rareBoots, waystone, currency, plainRing, magicBelt } = items;
for (const [name, lines] of Object.entries({ 'a unique': uniqueHelmet, 'rare boots': rareBoots, 'a waystone': waystone, currency, 'a plain ring': plainRing, 'a magic belt': magicBelt })) {
  test(`finds ${name} without recognising the frame`, () => {
    const window = drawWindow(700);
    const drawn = drawTooltip(window, 80, 200, lines.map((line, i) => ({ ...line, text: standIns[i] })), { isFramed: false });
    const read = (strip) => {
      const { text, confidence } = readLetters(strip);
      return { text: lines[standIns.indexOf(text)]?.text ?? text, confidence };
    };
    assert.deepEqual(readItem(find(window, below(drawn), read).lines, lexicon), readItem(lines, lexicon));
  });
}

for (const isFramed of [true, false]) {
  test(`takes the hovered item, not the equipped one next to it, ${isFramed ? 'with' : 'without'} frames`, () => {
    // This is what holding Shift shows. The longer one reaches further down than the cursor is.
    const [short, long] = [rareRing.slice(0, 4), uniqueHelmet.slice(0, 10)];
    for (const [first, second] of [[short, long], [long, short]]) {
      const window = drawWindow(1000);
      const left = drawTooltip(window, 40, 300, first, { isFramed });
      const right = drawTooltip(window, 46 + left.width, 300, second, { isFramed });
      const at = ({ x, y }, aside) => ({ x: x + aside, y });
      assert.equal(texts(find(window, at(below(left), 40)))[0], first[0].text);
      assert.equal(texts(find(window, at(below(right), -40)))[0], second[0].text);
    }
  });
}

test('takes the hovered gem, not the name of another one right above its tooltip', () => {
  // At the first place, this gem's icon and level could just as well belong to the other name. At the second
  // one, a part of its own name could, from the "of" on.
  for (const [x, content] of [[146, gem], [280, [gem[0], gem[2]]]]) {
    const window = drawWindow(900);
    drawText(window, x, 264, ['herald of thunder'], 'gem');
    const drawn = drawGemTooltip(window, 100, 300, content);
    const { box, lines } = find(window, { x: 300, y: 240 });
    assert.ok(Math.abs(box.y - drawn.y) < 20, `box at ${box.y}`);
    assert.ok(texts({ lines }).includes('level: 12'));
  }
});

test('reads all of a gem although something behind its name looks like a frame', () => {
  const window = drawWindow(900);
  const drawn = drawGemTooltip(window, 100, 300, gem, { looksFramed: true });
  assert.ok(texts(find(window, below(drawn))).includes('level: 12'));
});

test('takes the hovered gem, not the item next to it', () => {
  const window = drawWindow(1000);
  drawTooltip(window, 40, 300, rareRing.slice(0, 4));
  assert.equal(texts(find(window, below(drawGemTooltip(window, 440, 300, gem))))[0], 'herald of thunder');
});

test('reads a tooltip to its end with the cursor beside it', () => {
  // That is where the game puts it if there is no room above or below the item.
  const window = drawWindow(900);
  const drawn = drawTooltip(window, 80, 300, rareRing);
  for (const x of [drawn.x - 40, drawn.x - 1, drawn.x + drawn.width + 1, drawn.x + drawn.width + 40]) {
    assert.deepEqual(texts(find(window, { x, y: drawn.y + 150 })), texts({ lines: rareRing }), `cursor at ${x}`);
  }
});

test('the foot of an L belongs to the letter, and the space after it isn’t wider for that', () => {
  const name = sketch([...letters([100, 108, 116, 124, 146, 154, 162, 170]), [124, 135, 31, 33]]);
  assert.deepEqual(linesIn(name, { x: 130, y: 50 }), [[100, 172]]);
});

test('what may be the end of a name is tried with it first, what may be an icon without it', () => {
  const icon = letters([60, 68, 76, 84], 10, 60);
  const tail = letters([162], 20, 41); // like the y in "Window of Opportunity II"
  const name = sketch([...icon, ...letters([100, 108, 116, 124, 140, 148, 156]), ...tail, ...letters([177, 184])]);
  assert.deepEqual(linesIn(name, { x: 130, y: 70 }), [[100, 186], [60, 186], [100, 164]]);
});

test('an icon that doesn’t go on below the letters is told by its colour', () => {
  const strokes = [...letters([60, 68, 76, 84], 16, 33), ...letters([98, 106, 114, 122, 130])];
  const name = sketch(strokes, (x) => (x < 90 ? [200, 150, 90] : [120, 200, 196]));
  // Also if the middle of both together is nearer to the cursor than that of the name alone
  for (const x of [60, 130]) assert.deepEqual(linesIn(name, { x, y: 70 }), [[98, 132], [60, 132], [60, 86]], `cursor at ${x}`);
});

test('the bars of T and H are one, so there is no gap between the letters', () => {
  const icon = letters([60, 65, 70, 75, 80, 85, 90], 10, 60);
  const th = [[101, 121, 17, 18], [107, 109, 17, 33], ...letters([118, 128]), [118, 130, 26, 27]];
  assert.deepEqual(linesIn(sketch([...icon, ...th, ...letters([136, 144, 152])]), { x: 130, y: 70 })[0], [107, 154]);
});

test('text right below a description doesn’t cut off its name', () => {
  const window = drawWindow(700);
  const ring = [...rareRing.slice(0, 3), rareRing[5]];
  const drawn = drawTooltip(window, 100, 200, ring);
  // More lines than the ring has, and not quite below its middle
  drawText(window, 152, drawn.y + drawn.height, Array(6).fill('requires: level 40, 74 int'));
  assert.deepEqual(texts(find(window, above(drawn))).slice(0, 4), texts({ lines: ring }));
});

test('reads an item of whose frame only a part stands out', () => {
  // The scenery above it hides one end, more or less of it depending on the place.
  for (const [x, aside] of [[67, 170], [123, 158]]) {
    const window = drawWindow(700);
    const ring = [{ ...rareRing[1], colour: 'neutral' }, rareRing[2], rareRing[4], rareRing[5]];
    const drawn = drawTooltip(window, x, 200, ring);
    // Crosses the middle of that part, but not the middle of the ring's text
    drawText(window, x + aside, drawn.y + drawn.height, ['requires: level 40, 74 int']);
    assert.deepEqual(texts(find(window, above(drawn))), texts({ lines: ring }));
  }
});

test('an item it doesn’t know isn’t taken for one that it does', () => {
  const window = drawWindow(700);
  const unknown = [{ ...uniqueHelmet[0], text: 'cataclysm turn' }, ...uniqueHelmet.slice(1, 5)];
  const drawn = drawTooltip(window, 60, 300, unknown, { width: 400 });
  drawGemTooltip(window, 60, 550, gem);
  assert.deepEqual(texts(find(window, below(drawn))), texts({ lines: unknown }));
});

test('an item it doesn’t know isn’t taken for the equipped one beside it', () => {
  const window = drawWindow(1000);
  const unknown = [{ ...rareRing[0], colour: 'neutral' }, uniqueHelmet[7]];
  const drawn = drawTooltip(window, 40, 300, unknown);
  drawTooltip(window, 46 + drawn.width, 300, uniqueHelmet.slice(0, 10));
  for (const x of [drawn.x + drawn.width - 40, below(drawn).x]) assert.equal(texts(find(window, { x, y: below(drawn).y }))[0], 'cataclysm turn');
});

test('a unique it doesn’t know isn’t taken for another one with the same base, even without a frame', () => {
  const window = drawWindow(700);
  const drawn = drawTooltip(window, 60, 300, [{ ...uniqueHelmet[0], text: 'cataclysm turn' }, ...uniqueHelmet.slice(1, 5)], { isFramed: false });
  assert.equal(find(window, below(drawn)), null);
});

test('finds an item below the title of a window', () => {
  // Some windows of the game have their title in the same kind of frame, and other text below it.
  const title = [{ ...rareRing[0], colour: 'neutral' }, uniqueHelmet[7]];
  const [empty, withGem, withRing] = [1, 2, 3].map(() => drawWindow(700));
  for (const window of [empty, withGem, withRing]) drawTooltip(window, 80, 100, title);
  const gems = drawGemTooltip(withGem, 80, 260, gem);
  const ring = drawTooltip(withRing, 80, 260, rareRing.slice(1, 4), { isFramed: false });
  assert.equal(texts(find(withGem, below(gems)))[0], 'herald of thunder');
  assert.equal(texts(find(withRing, below(ring)))[0], 'ruby ring');
  assert.equal(texts(find(empty, below(ring)))[0], 'cataclysm turn', 'said to be unknown if there is nothing else');
});

test('reads nothing where there is no tooltip', () => {
  const window = drawWindow(700);
  assert.equal(find(window, { x: 350, y: 600 }), null);

  // Two separators, as far apart as the edges of a frame
  for (let y = 300; y < 420; y++) window.data.fill(12, (y * 700 + 100) * 4, (y * 700 + 600) * 4);
  separate(window, 350, 320);
  separate(window, 350, 374);
  assert.equal(find(window, { x: 350, y: 600 }), null);
});

test('takes a description that is further away than the title of a window', () => {
  const window = drawWindow(700);
  drawTooltip(window, 80, 60, [{ ...rareRing[0], colour: 'neutral' }, uniqueHelmet[7]]);
  const { x } = above(drawTooltip(window, 80, 300, rareRing.slice(1, 4)));
  assert.equal(texts(find(window, { x, y: 190 }))[0], 'ruby ring');
});

test('a label or the title of a window is no item', () => {
  const window = drawWindow(900);
  drawText(window, 300, 400, ['ruby ring']);
  drawText(window, 280, 510, ['ring: item level 81', 'requires: level 55']); // too far below to belong to it
  drawTooltip(window, 200, 700, [rareRing[0]], { width: 400 });
  drawText(window, 300, 900, ['herald of thunder'], 'gem');
  for (const y of [380, 680, 880]) assert.equal(find(window, { x: 350, y }), null);
});

for (const [what, names, colour] of [['items', ['gold circlet', 'ruby ring', 'gold circlet'], 'neutral'], ['gems', Array(3).fill('herald of thunder'), 'gem']]) {
  test(`a list of ${what} is no item`, () => {
    const window = drawWindow(900);
    drawText(window, 300, 400, names, colour);
    for (const y of [380, 450]) assert.equal(find(window, { x: 350, y }), null);
  });
}

test('the last word of the next name in a list doesn’t say what the first one is', () => {
  const window = drawWindow(900);
  drawText(window, 300, 400, ['gold circlet']);
  drawText(window, 290, 427, ['ruby ring']); // with "ring" right below the middle of the other name
  assert.equal(find(window, { x: 350, y: 380 }), null);
});

test('the name of an item in a frame is enough', () => {
  const window = drawWindow(700);
  const drawn = drawTooltip(window, 150, 400, [{ ...rareRing[1], colour: 'neutral' }], { width: 400 });
  assert.deepEqual(texts(find(window, below(drawn))), ['ruby ring']);
});

test('works at the edges of the window', () => {
  const window = drawWindow(700);
  drawTooltip(window, 0, 0, rareRing);
  for (const cursor of [{ x: 0, y: 1079 }, { x: 699.6, y: 1079.4 }, { x: 250.3, y: 0 }]) {
    assert.equal(texts(find(window, cursor))[1], 'ruby ring', JSON.stringify(cursor));
  }
});

test('hovers nothing with the cursor outside the window', () => {
  const window = drawWindow(700);
  drawTooltip(window, 0, 0, rareRing);
  for (const cursor of [{ x: -1, y: 50 }, { x: 5000, y: 50 }, { x: 250, y: 1100 }]) assert.equal(find(window, cursor), null);
});

test('gives up on a screen that is full of other text', () => {
  const window = drawWindow(1900);
  // Three columns, far enough apart to be separate lines. All of it would be some 50,000 pixels long.
  for (const x of [150, 680, 1210]) drawText(window, x, 20, Array(38).fill('adds 10(6-10) to 15(12-17) physical damage to attacks'));
  let amount = 0;
  const read = ({ width }) => {
    amount += width;
    return { text: 'something else', confidence: 1 };
  };
  assert.equal(find(window, { x: 950, y: 500 }, read), null);
  assert.ok(amount > 10_000 && amount < 15_000, `read ${amount} pixels of text`);
});

test('reads in a thread of its own, without pictures that are outdated when their turn comes', async (t) => {
  // The thread doesn't keep a process running, and here nothing else does either.
  const alive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(alive));
  const reader = new TooltipReader();
  const [first, second] = [drawWindow(700), drawWindow(800)];
  const ring = drawTooltip(first, 80, 200, rareRing);
  const helmet = drawTooltip(second, 80, 200, uniqueHelmet);
  const [one, outdated, newest] = await Promise.all([reader.read(first, below(ring)), reader.read(first, below(ring)), reader.read(second, below(helmet))]);
  assert.equal(texts(one)[0], 'cataclysm turn');
  assert.equal(outdated, null);
  assert.equal(texts(newest)[0], "atziri's disdain");
  await assert.rejects(reader.read(first, null));
  // and it is still there afterwards
  assert.equal(texts(await reader.read(first, below(ring)))[0], 'cataclysm turn');
});

test('knows new names as soon as they have a price', async (t) => {
  const alive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(alive));
  const threads = [];
  const add = (thread) => threads.push(thread);
  process.on('worker', add);
  t.after(() => process.off('worker', add));

  const reader = new TooltipReader();
  const dataset = { items: [{ name: 'Cataclysm Turn' }], uniques: null };
  const window = drawWindow(700);
  const drawn = drawTooltip(window, 80, 200, [{ ...rareRing[0], colour: 'currency' }, ...rareRing.slice(2, 6)], { isFramed: false });
  assert.equal(await reader.read(window, below(drawn)), null);
  assert.equal(texts(await reader.read(window, below(drawn), dataset))[0], 'cataclysm turn');

  // The thread ends if anything in it fails. The next one has to learn them again.
  threads[0].postMessage(null);
  await once(threads[0], 'error');
  assert.equal(texts(await reader.read(window, below(drawn), dataset))[0], 'cataclysm turn');
  assert.equal(threads.length, 2);
});
