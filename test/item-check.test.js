import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { ItemCheck } from '../src/main/item-check.js';

const HERE = { x: 500, y: 300 };
const BESIDE = { x: 512, y: 308 }; // farther than a hand shakes, but still on the item
const THERE = { x: 900, y: 300 };
const BOX = { x: 100, y: 50, width: 400, height: 300 };

// Time only passes when a test says so. On a busy computer, real milliseconds can come out of order.
const clock = { now: 0, sleepers: [] };
const sleep = (ms) => new Promise((wake) => clock.sleepers.push({ at: clock.now + ms, wake }));
async function pass(ms) {
  const end = clock.now + ms;
  for (;;) {
    await new Promise(setImmediate); // until nothing is left that only waits for promises
    const [next] = clock.sleepers.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at);
    if (!next) break;
    clock.sleepers.splice(clock.sleepers.indexOf(next), 1);
    clock.now = next.at;
    next.wake();
  }
  clock.now = end;
}

const offer = (id) => ({ id: `offer ${id}`, page: `https://trade.example/offers/${id}` });

// What the game looks like with this item's tooltip in it
const looks = new Map();
const picture = (what) => {
  if (!looks.has(what)) looks.set(what, new Uint8Array(2000 * 1000 * 4).fill(what === 'black' ? 0 : 50 + 20 * looks.size));
  return { width: 2000, height: 1000, data: looks.get(what) };
};

/**
 * The real ItemCheck between stand-ins. "under" is what the reader finds under the cursor, and "looks"
 * is how that looks, if not as usual. A panel stays on the screen for as long as it "closesFor", and
 * "spoiled" counts the pictures with one in them. "canStay" is whether it can be left out of them.
 */
function setUp({ under = 'Mageblood', league = 'Test League', readsFor = 0, closesFor = 0, offersInPanel = true, canStay = false } = {}) {
  const world = { under, looks: null, readsFor, pictures: 0, spoiled: 0, reads: 0, closed: 0, shown: [], opened: [], log: [], hasLeft: false, isBlack: false };

  let isOnScreen = false;
  let isLeftOut = false;
  let gone = Promise.resolve();
  const close = async () => {
    if (closesFor) await sleep(closesFor);
    if (overlay.mode === 'hidden') isOnScreen = false;
  };
  const overlay = Object.assign(new EventEmitter(), {
    mode: 'hidden',
    hasLeft: () => world.hasLeft,
    async clearFor(_cursor, take) {
      if (overlay.mode !== 'check' || !canStay) {
        await overlay.hide();
        return take();
      }
      await sleep(3);
      isLeftOut = true;
      const taken = take();
      isLeftOut = false;
      return taken;
    },
    showCheck(bounds, cursor, box, content) {
      overlay.mode = 'check';
      isOnScreen = true;
      world.shown.push({ box, ...content });
    },
    updateCheck(content) {
      if (['check', 'edit'].includes(overlay.mode)) world.shown.push(content);
    },
    showEditor() {
      overlay.mode = 'edit';
    },
    showOpening() {
      overlay.mode = 'opening';
    },
    hide() {
      const { mode } = overlay;
      if (mode === 'hidden') return gone;
      overlay.mode = 'hidden';
      world.closed++;
      if (['check', 'edit'].includes(mode)) overlay.emit('checkClosed');
      return (gone = close());
    },
  });
  const game = {
    bounds: { x: 0, y: 0, width: 1000, height: 500 },
    hasFocus: true,
    toPicture: (point) => point,
    takePicture() {
      world.pictures++;
      if (isOnScreen && !isLeftOut) world.spoiled++;
      return picture(world.isBlack ? 'black' : (world.looks ?? world.under));
    },
  };
  const reader = {
    async read() {
      const { under: name } = world;
      world.reads++;
      await sleep(world.readsFor);
      if (name === 'a crash') throw new Error('the reader broke');
      return name && { box: BOX, lines: [{ text: name, inFrame: true }] };
    },
  };
  const check = {
    pageFor: ({ name }, { min }, { league }) => `https://trade.example/${league}/${name}/${min}`,
    async searchEdited({ name }, { min }, { signal, onStep }) {
      onStep({ isEdited: true, isSearching: true });
      await sleep(20);
      onStep({ isEdited: true, isSearching: false, total: min, wasAborted: signal.aborted, found: [offer(min)] });
    },
    optionsFor: ({ name }) => ({ more: [`better ${name}`] }),
    async compare({ name }, alternatives, { signal, onStep }) {
      if (name === 'Headhunter') throw new Error('the comparison broke');
      const results = (gain) => alternatives.map(({ id }) => ({ id, gain }));
      onStep({ value: 5, results: results(null) });
      await sleep(20);
      onStep({ results: results(2), wasAborted: signal.aborted });
    },
    pageWith: ({ name }, changes, { league }) => `https://trade.example/${league}/${name}/${changes.join('+')}`,
    identify: ([{ text }]) => (text === 'Gibberish' ? null : { name: text, properties: {} }),
    async run({ name }, { signal, onStep }) {
      if (name === 'Divine Orb') return onStep({ traded: { price: 300 } });
      onStep({ kind: 'same', page: `https://trade.example/${name}`, found: [offer('first')] });
      if (name !== 'Slow') return;
      await sleep(20);
      onStep({ kind: 'same', page: `https://trade.example/${name}`, wasAborted: signal.aborted });
    },
  };
  const prices = { dataset: league && { league: { value: league } } };
  const itemCheck = new ItemCheck({ game, overlay, reader, prices, check, settings: { get: (name) => (name === 'offersInPanel' ? offersInPanel : null) }, log: (line) => world.log.push(line) });
  itemCheck.on('open', (page) => world.opened.push(page));
  const press = async (at, wait = 5) => {
    itemCheck.press(at);
    await pass(wait);
  };
  return Object.assign(world, { overlay, game, press, itemCheck });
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

test('a second press lets the player change the search, and a third one opens it', async () => {
  const world = setUp();
  await world.press(HERE);
  await world.press({ x: HERE.x + 3, y: HERE.y - 2 });
  assert.deepEqual([world.overlay.mode, world.pictures, world.opened], ['edit', 1, []]);
  await world.press(THERE); // the cursor is on the panel by now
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
  assert.deepEqual([world.shown.length, world.pictures, world.overlay.mode], [1, 1, 'edit']);
});

test('and also after a small move, if it is still the same item', async () => {
  const world = setUp();
  await world.press(HERE);
  await world.press(BESIDE, 60);
  assert.deepEqual([world.opened.length, world.pictures, world.overlay.mode], [0, 2, 'edit']);
});

test('the panel stays on the screen between the two presses, however the hand moves', async () => {
  const world = setUp({ canStay: true, readsFor: 30 });
  await world.press(HERE, 50);
  await world.press(BESIDE, 5);
  assert.deepEqual([world.overlay.mode, world.closed, world.shown.length], ['edit', 0, 1]);
  assert.deepEqual([world.pictures, world.spoiled, world.reads], [2, 0, 1], 'it looks the same, so there is no need to read it');
  await world.press(THERE);
  assert.deepEqual(world.opened, ['https://trade.example/Mageblood']);

  // The same thing in the next slot has its tooltip somewhere else, or something moves behind it.
  const moved = setUp({ canStay: true, readsFor: 30 });
  await moved.press(HERE, 50);
  moved.looks = 'Mageblood, a bit to the right';
  await moved.press(BESIDE, 20);
  assert.deepEqual([moved.overlay.mode, moved.closed], ['check', 0], 'still reading');
  await pass(30);
  assert.deepEqual([moved.overlay.mode, moved.closed, moved.shown.length, moved.reads], ['edit', 0, 1, 2]);
});

test('another item takes its place without the panel closing', async () => {
  const world = setUp({ canStay: true, under: 'Slow', readsFor: 10 });
  await world.press(HERE, 15);
  world.under = 'Headhunter';
  await world.press(BESIDE, 40);
  assert.deepEqual(world.shown.map(({ item }) => item.name), ['Slow', 'Headhunter'], 'nothing more about the first one after that');
  assert.deepEqual([world.overlay.mode, world.closed, world.spoiled], ['check', 0, 0]);
  await world.press(BESIDE);
  assert.equal(world.overlay.mode, 'edit');
  world.itemCheck.visit('offer first');
  assert.equal(world.opened.length, 1);
});

test('what is on its way for the panel still arrives while the next picture is read', async () => {
  const world = setUp({ canStay: true, under: 'Slow', readsFor: 40 });
  await world.press(HERE, 41);
  world.looks = 'Slow, a bit to the right';
  await world.press(BESIDE, 80);
  assert.deepEqual([world.shown.length, world.shown.at(-1).wasAborted, world.overlay.mode], [2, false, 'edit']);
});

test('pressing twice on the next item opens it for changes', async () => {
  const world = setUp({ canStay: true, readsFor: 30 });
  await world.press(HERE, 50);
  world.under = 'Headhunter';
  await world.press(BESIDE, 10);
  await world.press(BESIDE, 50);
  assert.deepEqual([world.shown.at(-1).item.name, world.overlay.mode, world.pictures], ['Headhunter', 'edit', 2]);
});

test('back on the first item, the one in between is forgotten', async () => {
  const world = setUp({ canStay: true, readsFor: 30 });
  await world.press(HERE, 50);
  world.under = 'Headhunter';
  await world.press(BESIDE, 10);
  await world.press(HERE, 50);
  assert.deepEqual([world.shown.length, world.shown[0].item.name, world.overlay.mode], [1, 'Mageblood', 'edit']);
});

test('leaving the item while it is read again closes the panel for good', async () => {
  const world = setUp({ canStay: true, readsFor: 30 });
  await world.press(HERE, 50);
  world.looks = 'something else';
  await world.press(BESIDE, 10);
  world.overlay.hide();
  await pass(60);
  assert.deepEqual([world.overlay.mode, world.shown.length], ['hidden', 1]);
  await world.press(BESIDE, 60);
  assert.deepEqual([world.overlay.mode, world.shown.length], ['check', 2], 'the next press works as usual');
});

test('an open panel changes to what went wrong with the next item, and back', async () => {
  const world = setUp({ canStay: true });
  await world.press(HERE);
  world.under = null;
  await world.press(BESIDE, 20);
  assert.match(world.shown.at(-1).problem, /No item found here/);
  world.under = 'Headhunter';
  await world.press(BESIDE, 20);
  assert.deepEqual([world.shown.at(-1).item.name, world.overlay.mode, world.closed], ['Headhunter', 'check', 0]);
});

test('what the player changed goes into the page and the search', async () => {
  const world = setUp();
  await world.press(HERE);
  await world.press(HERE);
  world.itemCheck.search({ min: 40 });
  await pass(5);
  world.itemCheck.search({ min: 50 }); // before the first one was answered
  await pass(50);
  assert.deepEqual(world.shown.slice(1).map(({ isSearching, total }) => [isSearching, total]), [[true, undefined], [true, undefined], [false, 50]]);
  assert.deepEqual([world.shown.at(-1).item.name, world.shown.at(-1).kind], ['Mageblood', 'same'], 'everything else is still there');
  world.itemCheck.change({ min: 60 });
  await world.press(THERE);
  assert.deepEqual(world.opened, ['https://trade.example/Test League/Mageblood/60']);
});

test('an offer in the panel leads to its own page', async () => {
  const world = setUp();
  await world.press(HERE);
  world.itemCheck.visit('offer first');
  assert.deepEqual(world.opened, [], 'the game still gets the clicks');
  await world.press(HERE);
  world.itemCheck.visit('offer second');
  assert.deepEqual(world.opened, [], 'there is none like that');
  world.itemCheck.visit('offer first');
  assert.deepEqual([world.opened, world.overlay.mode], [['https://trade.example/offers/first'], 'opening']);
  world.itemCheck.visit('offer first');
  assert.equal(world.opened.length, 1, 'once is enough');
});

test('so do those of the player’s own search, once they are there', async () => {
  const world = setUp();
  await world.press(HERE);
  await world.press(HERE);
  world.itemCheck.search({ min: 40 });
  await pass(40);
  world.itemCheck.visit('offer first');
  assert.deepEqual(world.opened, [], 'the list has changed');
  world.itemCheck.visit('offer 40');
  assert.deepEqual(world.opened, ['https://trade.example/offers/40']);
});

test('the app searches only if the player wants that, and only while the panel is open', async () => {
  const off = setUp({ offersInPanel: false });
  await off.press(HERE);
  await off.press(HERE);
  off.itemCheck.search({ min: 1 });
  await pass(30);
  assert.equal(off.shown.length, 1);

  const closed = setUp();
  await closed.press(HERE);
  await closed.press(HERE);
  closed.itemCheck.search({ min: 1 });
  await closed.overlay.hide();
  await pass(30);
  closed.itemCheck.search({ min: 1 });
  closed.itemCheck.open(null);
  assert.deepEqual([closed.shown.length, closed.opened.length], [2, 0]);
});

test('the player can ask what the item would be worth with other modifiers', async () => {
  const world = setUp({ under: 'Slow' });
  await world.press(HERE);
  world.itemCheck.showOptions();
  world.itemCheck.compare([{ id: 1 }]);
  await pass(5);
  assert.equal(world.shown.at(-1).whatIf, undefined, 'the panel isn’t for changes yet');
  await world.press(HERE, 50);
  world.itemCheck.showOptions();
  assert.deepEqual(world.shown.at(-1).whatIf, { options: { more: ['better Slow'] } });
  world.itemCheck.compare([{ id: 1 }]);
  await pass(5);
  world.itemCheck.compare([{ id: 2 }, { id: 3 }]); // before the first one was answered
  await pass(50);
  const { whatIf, page } = world.shown.at(-1);
  assert.deepEqual(whatIf, { options: { more: ['better Slow'] }, value: 5, results: [{ id: 2, gain: 2 }, { id: 3, gain: 2 }], wasAborted: false });
  assert.equal(page, 'https://trade.example/Slow', 'everything else is still there');
  world.itemCheck.openAlternative(['chaos', 'life']);
  assert.deepEqual([world.opened, world.overlay.mode], [['https://trade.example/Test League/Slow/chaos+life'], 'opening']);
});

test('a comparison needs live offers, and ends with the panel', async () => {
  const off = setUp({ offersInPanel: false });
  await off.press(HERE);
  await off.press(HERE);
  off.itemCheck.compare([{ id: 1 }]);
  await pass(30);
  assert.equal(off.shown.length, 1);
  off.itemCheck.openAlternative(['chaos']);
  assert.equal(off.opened.length, 1, 'the browser can still search');

  const closed = setUp();
  await closed.press(HERE);
  await closed.press(HERE);
  closed.itemCheck.compare([{ id: 1 }]);
  await pass(5);
  const { length } = closed.shown;
  await closed.overlay.hide();
  await pass(30);
  closed.itemCheck.showOptions();
  closed.itemCheck.openAlternative(['chaos']);
  assert.deepEqual([closed.shown.length, closed.opened.length], [length, 0]);

  const broken = setUp({ under: 'Headhunter' });
  await broken.press(HERE);
  await broken.press(HERE);
  broken.itemCheck.compare([{ id: 1 }]);
  await pass(5);
  assert.match(broken.shown.at(-1).whatIf.results[0].problem, /Something went wrong/);
  assert.match(broken.log.join(), /the comparison broke/);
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

test('the picture waits until the last panel is gone from the screen', async () => {
  for (const isOpen of [true, false]) {
    const world = setUp({ closesFor: 40 });
    await world.press(HERE);
    world.under = 'Headhunter';
    if (!isOpen) world.overlay.hide(); // as soon as the cursor leaves the item, just before the press
    await world.press(THERE, 39);
    assert.equal(world.pictures, 1, 'the panel is still there');
    await pass(5);
    assert.deepEqual([world.pictures, world.spoiled], [2, 0]);
    assert.deepEqual(world.shown.map(({ item }) => item.name), ['Mageblood', 'Headhunter']);
  }
});

test('more presses in the meantime don’t take more pictures', async () => {
  const world = setUp({ closesFor: 40 });
  await world.press(HERE);
  world.overlay.hide();
  await world.press(THERE); // the player goes on before the picture
  world.under = 'Headhunter';
  await world.press(HERE);
  await world.press(HERE, 60);
  assert.deepEqual([world.pictures, world.spoiled], [2, 0]);
  assert.deepEqual([world.shown.at(-1).item.name, world.overlay.mode], ['Headhunter', 'edit'], 'it was pressed twice there');
});

test('there is nothing to wait for if the panel has been gone for a while', async () => {
  const world = setUp({ closesFor: 40 });
  await world.press(HERE, 0);
  assert.equal(world.pictures, 1, 'none was ever shown');
  await pass(5);
  world.overlay.hide();
  await pass(40);
  await world.press(THERE, 0);
  assert.deepEqual([world.pictures, world.spoiled], [2, 0]);
});

test('no picture is taken of something else that opens before the panel is gone', async () => {
  const world = setUp({ closesFor: 20 });
  await world.press(HERE);
  world.overlay.hide();
  await world.press(THERE);
  world.overlay.mode = 'table';
  await pass(40);
  assert.equal(world.pictures, 1);
  world.overlay.mode = 'hidden';
  await world.press(THERE, 60);
  assert.deepEqual([world.pictures, world.shown.length], [2, 2], 'the next press works as usual');
});

test('currency has no offers to open, so its panel just stays', async () => {
  const world = setUp({ under: 'Divine Orb' });
  await world.press(HERE);
  await world.press(HERE, 60);
  assert.deepEqual([world.opened.length, world.overlay.mode], [0, 'check']);

  const staying = setUp({ under: 'Divine Orb', canStay: true });
  await staying.press(HERE);
  for (const at of [HERE, BESIDE]) await staying.press(at, 60);
  assert.deepEqual([staying.shown.length, staying.closed, staying.overlay.mode], [1, 0, 'check']);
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
    await pass(40);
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
  await pass(40);
  assert.equal(world.shown.length, 1);
});

test('says what went wrong, and looks again on the next press', async () => {
  for (const [under, words, logged] of [
    [null, /No item found here/, /^no item found with the cursor at 500,300 in 2000x1000$/],
    ['Gibberish', /“Gibberish” isn’t an item this app knows/, /^not a known item: Gibberish, read at 100,50 with the cursor at 500,300/],
    ['a crash', /Something went wrong/, /./],
  ]) {
    const world = setUp({ under });
    await world.press(HERE);
    assert.match(world.shown[0].problem, words);
    assert.equal(world.log.length, 1);
    assert.match(world.log[0], logged);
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
