// The thread that reads tooltips, so that the app stays responsive meanwhile.
// Takes { frame, cursor, names }, answers { result } or { error }. "names" are those of items that this
// thread hasn't heard of yet, or null.

import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { kindOf, readItem } from '../trade/item.js';
import { Lexicon } from '../trade/lexicon.js';
import { readTooltip } from './index.js';
import { createLetterReader } from './letters.js';

const readLetters = createLetterReader(readFileSync(workerData.weights));
const lexicon = new Lexicon(JSON.parse(readFileSync(workerData.names, 'utf8')));
const known = { itemIn: (lines) => readItem(lines, lexicon), kindOf: (text) => kindOf(text, lexicon) };

// The first runs of any code are slow, as the engine only optimises what it has seen in use.
// Better to spend that time now than when the player is waiting.
for (let i = 0; i < 12; i++) readLetters({ data: new Uint8Array(24 * 300).fill(90), width: 300 });

parentPort.on('message', ({ frame, cursor, names }) => {
  try {
    if (names) lexicon.learn(names);
    parentPort.postMessage({ result: readTooltip(frame, cursor, readLetters, known) });
  } catch (error) {
    parentPort.postMessage({ error: error.stack });
  }
});
