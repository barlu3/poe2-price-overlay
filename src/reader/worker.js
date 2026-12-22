// The thread that reads tooltips, so that the app stays responsive meanwhile.
// Takes { id, frame, cursor }, answers { id, result } or { id, error }.

import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { readTooltip } from './index.js';
import { createLetterReader } from './letters.js';

const readLetters = createLetterReader(readFileSync(workerData.weights));

// The first runs of any code are slow, as the engine only optimises what it has seen in use.
// Better to spend that time now than when the player is waiting.
for (let i = 0; i < 12; i++) readLetters({ data: new Uint8Array(24 * 300).fill(90), width: 300 });

parentPort.on('message', ({ id, frame, cursor }) => {
  try {
    parentPort.postMessage({ id, result: readTooltip(frame, cursor, readLetters) });
  } catch (error) {
    parentPort.postMessage({ id, error: error.stack });
  }
});
