import assert from 'node:assert/strict';
import test from 'node:test';
import { TapFilter, hotkeyFromEvent, hotkeyProblem, parseHotkey, toAccelerator } from '../src/shared/hotkey.js';

test('accepts sensible hotkeys and explains the rest', () => {
  for (const ok of ['Ctrl+G', 'Alt+D', 'Ctrl+Shift+1', 'F7', 'Shift+F2', 'Backquote']) assert.equal(hotkeyProblem(ok), null, ok);
  assert.match(hotkeyProblem('Ctrl+C'), /already used/);
  assert.match(hotkeyProblem('Alt+F4'), /already used/);
  assert.match(hotkeyProblem('G'), /need Ctrl or Alt/);
  assert.match(hotkeyProblem('Shift+G'), /need Ctrl or Alt/);
  for (const bad of ['', 'Ctrl', 'Ctrl+Escape', 'Ctrl+Ctrl+G', 'Hyper+G', undefined]) assert.match(hotkeyProblem(bad), /^Use a/, String(bad));
});

test('normalises modifier order and translates for Electron', () => {
  assert.deepEqual(parseHotkey('Shift+Ctrl+G'), { mods: ['Ctrl', 'Shift'], key: 'G' });
  assert.equal(toAccelerator('Ctrl+Backquote'), 'Ctrl+`');
});

test('reads a hotkey from a keydown event', () => {
  const event = (code, mods = {}) => ({ code, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
  assert.equal(hotkeyFromEvent(event('KeyG', { ctrlKey: true })), 'Ctrl+G');
  assert.equal(hotkeyFromEvent(event('Digit4', { altKey: true, shiftKey: true })), 'Alt+Shift+4');
  assert.equal(hotkeyFromEvent(event('F7')), 'F7');
  assert.equal(hotkeyFromEvent(event('ControlLeft', { ctrlKey: true })), null);
});

/** Replays trigger times (ms) through the filter and returns when each real tap was confirmed. */
async function replay(t, times) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const taps = [];
  const filter = new TapFilter();
  // One millisecond at a time: within a longer tick, callbacks would all see its end time.
  for (let now = 0; now <= times.at(-1) + 200; now++) {
    if (times.includes(now)) filter.trigger()?.then((tap) => tap && taps.push(Date.now()));
    await null;
    t.mock.timers.tick(1);
  }
  return taps;
}
/** What Windows sends while a key is held: once, a pause, then a steady stream. */
const held = (from, to) => {
  const times = [from];
  for (let time = from + 500; time < to; time += 33) times.push(time);
  return times;
};

test('a single tap acts immediately', async (t) => assert.deepEqual(await replay(t, [0]), [0]));
test('a deliberate double tap acts twice', async (t) => assert.deepEqual(await replay(t, [0, 300]), [0, 390]));
test('holding the key down acts once', async (t) => assert.deepEqual(await replay(t, held(0, 3000)), [0]));
test('tapping again after a hold still works', async (t) => {
  assert.deepEqual(await replay(t, [...held(0, 1500), 1800]), [0, 1890]);
});
