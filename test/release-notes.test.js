import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { notesFor } from '../dev/release/notes.js';

test('a release says what is new in its own version', () => {
  const changelog = '# Changes\n\nAbout this file.\n\n## 1.10.0\n\n- Third\n\n## 1.1.0\n\n- Second\n- Also second\n\n### More\n\nText\n\n## 1.0.0\n- First\n';
  assert.match(notesFor('1.1.0', changelog), /^\*\*To install:.*\n\n## New in 1\.1\.0\n- Second\n- Also second\n\n### More\n\nText$/s);
  assert.match(notesFor('1.0.0', changelog.replaceAll('\n', '\r\n')), /## New in 1\.0\.0\n- First$/);
  assert.equal(notesFor('1.1', changelog), null);
  assert.equal(notesFor('2.0.0', '## 2.0.0\n\n## 1.0.0\n- First\n'), null, 'a heading alone says nothing');
});

test('the changelog knows this version', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(notesFor(version), 'the release button needs it');
});
