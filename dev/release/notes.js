// What a release says: how to install it, and what CHANGELOG.md has about its version.
// Usage: node dev/release/notes.js <version>

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CHANGELOG = new URL('../../CHANGELOG.md', import.meta.url);
const INSTALLING =
  '**To install:** download `PoE2-Price-Overlay-Setup.exe` below and run it. It also updates an older version and keeps your settings. Windows may warn about an unknown publisher: **More info**, then **Run anyway**.';

/** @returns the notes, or null if the changelog has nothing about this version */
export function notesFor(version, changelog = readFileSync(CHANGELOG, 'utf8')) {
  const [, ...sections] = changelog.replaceAll('\r\n', '\n').split(/^## /m);
  const section = sections.find((text) => text.split('\n', 1)[0].trim() === version);
  const changes = section?.slice(section.indexOf('\n')).trim();
  return changes ? `${INSTALLING}\n\n## New in ${version}\n${changes}` : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const notes = notesFor(process.argv[2]);
  if (!notes) process.exit(1);
  console.log(notes);
}
