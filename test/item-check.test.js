import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { ItemCheck } from '../src/main/item-check.js';

const HERE = { x: 500, y: 300 };
const BESIDE = { x: 512, y: 308 }; // farther than a hand shakes, but still on the item
const THERE = { x: 900, y: 300 };
const BOX = { x: 100, y: 50, width: 400, height: 300 };

/** The real ItemCheck between stand-ins. "under" is what the reader finds under the cursor. */
function setUp({ under = 'Mageblood', league = 'Test League', readsFor = 0 } = {}) {
  const world = { under, readsFor, pictures: 0, shown: [], opened: [], log: [], hasLeft: false, isBlack: false };

  const overlay = Object.assign(new EventEmitter(), {
    mode: 'hidden',
    hasLeft: () => world.hasLeft,
    showCheck(bounds, cursor, box, content) {
      overlay.mode = 'check';
      world.shown.push({ box, ...content });
    },
    updateCheck(content) {
      if (overlay.mode === 'check') world.shown.push(content);
    },
    showOpening() {
      overlay.mode = 'opening';
    },
    async hide() {
      const { mode } = overlay;
      overlay.mode = 'hidden';
      if (mode === 'check') overlay.emit('checkClosed');
    },
  });
  const game = {
    bounds: { x: 0, y: 0, width: 1000, height: 500 },
    hasFocus: true,
    toPicture: (point) => point,
    takePicture() {
      world.pictures++;
      return { width: 2000, height: 1000, data: new Uint8Array(40_000).fill(world.isBlack ? 0 : 99) };
    },
  };
  const reader = {
    async read() {
      const { under: name } = world;
      await sleep(world.readsFor);
      if (name === 'a crash') throw new Error('the reader broke');
      return name && { box: BOX, lines: [{ text: name, inFrame: true }] };
    },
  };
  const check = {
    identify: ([{ text }]) => (text === 'Gibberish' ? null : { name: text, properties: {} }),
    async run({ name }, { signal, onStep }) {
      if (name === 'Divine Orb') return onStep({ traded: { price: 300 } });
      onStep({ kind: 'same', page: `https://trade.example/${name}` });
      if (name !== 'Slow') return;
      await sleep(20);
      onStep({ kind: 'same', page: `https://trade.example/${name}`, wasAborted: signal.aborted });
    },
  };
  const prices = { dataset: league && { league: { value: league } } };
  const itemCheck = new ItemCheck({ game, overlay, reader, prices, check, settings: { get: () => null }, log: (line) => world.log.push(line) });
  itemCheck.on('open', (page) => world.opened.push(page));
  const press = async (at, wait = 5) => {
    itemCheck.press(at);
    await sleep(wait);
  };
  return Object.assign(world, { overlay, game, press });
}

test('a press takes one picture and shows the item in it', async () => {
  const world = setUp();
  await world.press(HERE);
  assert.equal(world.pictures, 1);
  assert.equal(world.shown.length, 1);
  assert.deepEqual([world.shown[0].item.name, world.shown[0].league], ['Mageblood', 'Test League']);
  // The picture has twice the pixels of the window.
  assert.deepEqual(world.shown[0].box, { x: 50, y: 25, width: 200, height: 150 });
  assert.deepEqual(world.opened, []);
});

test('a second press opens its offers, without another picture', async () => {
  const world = setUp();
  await world.press(HERE);
  await world.press({ x: HERE.x + 3, y: HERE.y - 2 });
  assert.deepEqual(world.opened, ['https://trade.example/Mageblood']);
  assert.equal(world.overlay.mode, 'opening');
  assert.equal(world.pictures, 1);

  // Back in the game, it starts all over.
  await world.overlay.hide();
  await world.press(HERE);
  assert.deepEqual([world.opened.length, world.shown.length, world.overlay.mode], [1, 2, 'check']);
});

test('a second press counts before the item has even been read', async () => {
  const world = setUp({ readsFor: 30 });
  await world.press(HERE, 10);
  await world.press(HERE, 60);
  assert.deepEqual(world.opened, ['https://trade.example/Mageblood']);
  assert.deepEqual([world.shown.length, world.pictures, world.overlay.mode], [1, 1, 'opening']);
});

test('and also after a small move, if it is still the same item', async () => {
  const world = setUp();
  await world.press(HERE);
  await world.press(BESIDE, 60);
  assert.deepEqual([world.opened.length, world.pictures, world.overlay.mode], [1, 2, 'opening']);
});

test('another item gets its own panel', async () => {
  const world = setUp();
  await world.press(HERE);
  world.under = 'Headhunter';
  await world.press(BESIDE, 60);
  assert.deepEqual(world.shown.map(({ item }) => item.name), ['Mageblood', 'Headhunter']);
  assert.deepEqual(world.opened, []);
});

test('a closed panel has to be opened again first', async () => {
  const world = setUp();
  await world.press(HERE);
  await world.overlay.hide();
  await world.press(HERE);
  assert.deepEqual([world.opened.length, world.shown.length], [0, 2]);
});

test('currency has no offers to open, so its panel just stays', async () => {
  const world = setUp({ under: 'Divine Orb' });
  await world.press(HERE);
  await world.press(HERE, 60);
  assert.deepEqual([world.opened.length, world.overlay.mode], [0, 'check']);
});

for (const [what, goOn, comeBack] of [
  ['moving to something else', (world) => (world.hasLeft = true), (world) => (world.hasLeft = false)],
  ['switching to another program', (world) => (world.game.hasFocus = false), (world) => (world.game.hasFocus = true)],
  ['opening the price table', (world) => (world.overlay.mode = 'table'), (world) => (world.overlay.mode = 'hidden')],
]) {
  test(`nothing pops up any more after ${what}`, async () => {
    const world = setUp({ readsFor: 20 });
    await world.press(HERE, 2);
    await world.press(HERE, 2);
    goOn(world);
    await sleep(40);
    assert.deepEqual([world.shown.length, world.opened.length], [0, 0]);
    comeBack(world);
    await world.press(HERE, 50);
    assert.equal(world.shown.length, 1, 'the next press works as usual');
  });
}

test('a press on another item replaces the one that is still being read', async () => {
  const world = setUp({ readsFor: 20 });
  await world.press(HERE, 2);
  await world.press(HERE, 2); // would open the browser
  world.under = 'Headhunter';
  await world.press(THERE, 60);
  assert.deepEqual(world.shown.map(({ item }) => item.name), ['Headhunter']);
  assert.deepEqual(world.opened, []);
});

test('closing the panel stops the search', async () => {
  const world = setUp({ under: 'Slow' });
  await world.press(HERE);
  await world.overlay.hide();
  await sleep(40);
  assert.equal(world.shown.length, 1);
});

test('says what went wrong, and looks again on the next press', async () => {
  for (const [under, words] of [
    [null, /No item found here/],
    ['Gibberish', /“Gibberish” isn’t an item this app knows/],
    ['a crash', /Something went wrong/],
  ]) {
    const world = setUp({ under });
    await world.press(HERE);
    assert.match(world.shown[0].problem, words);
    assert.equal(world.log.length, 1);
    world.under = 'Mageblood';
    await world.press(HERE, 60);
    assert.deepEqual([world.shown.at(-1).item.name, world.opened.length], ['Mageblood', 0]);
  }
  const dark = setUp();
  dark.isBlack = true;
  await dark.press(HERE);
  assert.match(dark.shown[0].problem, /Windowed Fullscreen/);

  const early = setUp({ league: null });
  await early.press(HERE);
  assert.match(early.shown[0].problem, /league isn’t known yet/);
});
