import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Settings } from '../src/main/settings.js';

function tempFile(t, content) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'settings-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = path.join(dir, 'settings.json');
  if (content !== undefined) writeFileSync(file, content);
  return file;
}

test('starts with defaults and remembers changes', (t) => {
  const file = tempFile(t);
  const settings = new Settings(file);
  assert.equal(settings.get('hotkey'), 'Ctrl+G');
  settings.set('hotkey', 'F7');
  settings.set('league', 'Standard');
  const reopened = new Settings(file);
  assert.equal(reopened.get('hotkey'), 'F7');
  assert.equal(reopened.get('league'), 'Standard');
  assert.throws(() => settings.set('hotkey', 'Ctrl+C'), /Invalid/);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).hotkey, 'F7');
});

test('one bad value does not reset the rest', (t) => {
  const settings = new Settings(tempFile(t, '{"hotkey":"Ctrl+C","reference":"chaos","league":7}'));
  assert.equal(settings.get('hotkey'), 'Ctrl+G');
  assert.equal(settings.get('league'), null);
  assert.equal(settings.get('reference'), 'chaos');
});

test('the app only searches the trade site itself if the player said so', (t) => {
  const file = tempFile(t, '{"offersInPanel":"yes"}');
  const settings = new Settings(file);
  assert.equal(settings.get('offersInPanel'), false);
  settings.set('offersInPanel', true);
  assert.equal(new Settings(file).get('offersInPanel'), true);
});

test('nobody is signed in unless the app has done that', (t) => {
  assert.equal(new Settings(tempFile(t)).get('isSignedIn'), false);
  assert.equal(new Settings(tempFile(t, '{"isSignedIn":1}')).get('isSignedIn'), false);
  assert.equal(new Settings(tempFile(t, '{"isSignedIn":true}')).get('isSignedIn'), true);
});

test('an unreadable file falls back to defaults', (t) => {
  for (const content of ['{oops', 'null', '']) assert.equal(new Settings(tempFile(t, content)).get('hotkey'), 'Ctrl+G');
});

test('the two hotkeys are never the same', (t) => {
  const keys = (content) => {
    const settings = new Settings(tempFile(t, content));
    return [settings.get('hotkey'), settings.get('checkHotkey')];
  };
  assert.deepEqual(keys('{}'), ['Ctrl+G', 'Ctrl+D']);
  assert.deepEqual(keys('{"hotkey":"F7","checkHotkey":"F8"}'), ['F7', 'F8']);
  // Chosen before there was a second one
  assert.deepEqual(keys('{"hotkey":"Ctrl+D"}'), ['Ctrl+D', 'Ctrl+G']);
  assert.deepEqual(keys('{"hotkey":"F7","checkHotkey":"F7"}'), ['F7', 'Ctrl+D']);
  assert.deepEqual(keys('{"checkHotkey":"Ctrl+C"}'), ['Ctrl+G', 'Ctrl+D']);
});
