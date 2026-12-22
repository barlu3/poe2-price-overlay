import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { ItemGrabber } from '../src/main/item-grabber.js';
import { parseHotkey } from '../src/shared/hotkey.js';

const itemText = (name) => `Item Class: Stackable Currency\r\nRarity: Currency\r\n${name}\r\n--------\r\nStack Size: 3/20\r\n`;

/** A game that copies `hovered` some time after seeing C pressed while Ctrl is down. */
function setup({ hovered = null, clipboardText = '', delay = 30, readDelay = 0, held = [] }) {
  const keys = new Set(held);
  const log = [];
  const clipboard = {
    text: clipboardText,
    writes: 0,
    // Electron's clipboard is asynchronous except for clear().
    readText: async () => { await sleep(readDelay); return clipboard.text; },
    writeText: async (text) => { clipboard.text = text; clipboard.writes++; },
    clear: () => { clipboard.text = ''; clipboard.writes++; },
  };
  const toggleKey = (key, direction) => {
    log.push(`${key} ${direction}`);
    if (direction === 'up') return keys.delete(key);
    keys.add(key);
    if (key === 'C' && keys.has('Ctrl') && !keys.has('Shift') && hovered) setTimeout(() => { clipboard.text = itemText(hovered); }, delay);
  };
  return { clipboard, keys, log, grabber: new ItemGrabber({ clipboard, toggleKey }) };
}

test('copies the hovered item and puts the clipboard back', async () => {
  const { grabber, clipboard, log } = setup({ hovered: 'Chaos Orb', clipboardText: 'my notes', held: ['Ctrl', 'G'] });
  const item = await grabber.grab(parseHotkey('Ctrl+G'));
  assert.equal(item.name, 'Chaos Orb');
  assert.equal(item.stack, 3);
  assert.equal(clipboard.text, 'my notes');
  assert.deepEqual(log, ['G up', 'C down', 'C up'], 'Ctrl stays under the player\'s control');
});

test('an item copied earlier is not reported again', async () => {
  const { grabber, clipboard } = setup({ clipboardText: itemText('Divine Orb'), held: ['Ctrl', 'G'] });
  assert.equal(await grabber.grab(parseHotkey('Ctrl+G')), null);
  assert.equal(clipboard.text, itemText('Divine Orb'), 'and it is still there afterwards');
});

test('nothing hovered leaves the clipboard untouched', async () => {
  const { grabber, clipboard } = setup({ clipboardText: 'my notes', held: ['Ctrl', 'G'] });
  assert.equal(await grabber.grab(parseHotkey('Ctrl+G')), null);
  assert.equal(clipboard.writes, 0);
});

test('waits for a game running at a low frame rate', async () => {
  const { grabber } = setup({ hovered: 'Chaos Orb', delay: 350, held: ['Ctrl', 'G'] });
  assert.equal((await grabber.grab(parseHotkey('Ctrl+G'))).name, 'Chaos Orb');
});

test('a slow clipboard never leads to C being pressed without Ctrl', async () => {
  const { grabber, keys, log } = setup({ hovered: 'Chaos Orb', readDelay: 60, held: ['Ctrl', 'G'] });
  setTimeout(() => ['Ctrl', 'G'].forEach((key) => keys.delete(key)), 50); // the player lets go
  assert.equal((await grabber.grab(parseHotkey('Ctrl+G'))).name, 'Chaos Orb');
  assert.deepEqual(log, ['G up', 'Ctrl down', 'C down', 'C up', 'Ctrl up']);
});

test('a clipboard locked by another program counts as empty', async () => {
  const { grabber, clipboard } = setup({ held: ['Ctrl', 'G'] });
  clipboard.readText = async () => { throw new Error('locked'); };
  assert.equal(await grabber.grab(parseHotkey('Ctrl+G')), null);
});

for (const [hotkey, held] of [['F7', ['F7']], ['Alt+D', ['Alt', 'D']], ['Shift+F2', ['Shift', 'F2']], ['Ctrl+Shift+D', ['Ctrl', 'Shift', 'D']]]) {
  test(`works with ${hotkey} and leaves no key stuck`, async () => {
    const { grabber, keys } = setup({ hovered: 'Chaos Orb', held });
    assert.equal((await grabber.grab(parseHotkey(hotkey))).name, 'Chaos Orb');
    // Only keys the player is physically holding may still be down.
    assert.ok([...keys].every((key) => held.includes(key)), [...keys].join());
  });
}

test('overlapping presses share one copy', async () => {
  const { grabber, log } = setup({ hovered: 'Chaos Orb', held: ['Ctrl', 'G'] });
  const [first, second] = await Promise.all([grabber.grab(parseHotkey('Ctrl+G')), grabber.grab(parseHotkey('Ctrl+G'))]);
  assert.equal(first, second);
  assert.equal(log.filter((entry) => entry === 'C down').length, 1);
});
