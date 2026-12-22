// Hands screenshots to the reading thread and waits for the answer.

import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

const WORKER = new URL('../reader/worker.js', import.meta.url);
const WEIGHTS = fileURLToPath(new URL('../../assets/reader.bin', import.meta.url));

export class TooltipReader {
  #worker = null;
  #waiting = new Map();
  #lastId = 0;

  /** Starts the thread ahead of time, so the first item doesn't have to wait for it. */
  start() {
    if (this.#worker) return;
    this.#worker = new Worker(WORKER, { workerData: { weights: WEIGHTS } });
    this.#worker.on('message', ({ id, result, error }) => {
      const { resolve, reject } = this.#waiting.get(id);
      this.#waiting.delete(id);
      if (error) reject(new Error(error));
      else resolve(result);
    });
    this.#worker.on('error', (error) => {
      this.#worker = null; // the next picture starts a new one
      for (const { reject } of this.#waiting.values()) reject(error);
      this.#waiting.clear();
    });
    // The thread must not keep the app from ending. Only counts after the listeners are added.
    this.#worker.unref();
  }

  /**
   * @param frame   { data, width, height }, 4 bytes per pixel
   * @param cursor  { x, y } in pixels of the frame
   * @returns what readTooltip() in ../reader/index.js does
   */
  read(frame, cursor) {
    this.start();
    const id = ++this.#lastId;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
      // A copy that can be handed over. Memory that came from a native module can't always be.
      const data = new Uint8Array(frame.data);
      this.#worker.postMessage({ id, cursor, frame: { ...frame, data } }, [data.buffer]);
    });
  }
}
