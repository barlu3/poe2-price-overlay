// Hands screenshots to the reading thread and waits for the answer.

import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { namesIn } from '../trade/lexicon.js';

const WORKER = new URL('../reader/worker.js', import.meta.url);
const asset = (name) => fileURLToPath(new URL(`../../assets/${name}`, import.meta.url));
const FILES = { weights: asset('reader.bin'), names: asset('names.json') };

export class TooltipReader {
  #worker = null;
  #current = null; // the picture that is being read: { frame, cursor, dataset, resolve, reject }
  #next = null; // the one after it
  #learnedFrom = null; // the prices that the thread has the names of

  /** Starts the thread ahead of time, so the first item doesn't have to wait for it. */
  start() {
    if (this.#worker) return;
    this.#worker = new Worker(WORKER, { workerData: FILES });
    this.#learnedFrom = null;
    this.#worker.on('message', ({ result, error }) => {
      const { resolve, reject } = this.#current;
      this.#current = null;
      if (error) reject(new Error(error));
      else resolve(result);
      this.#send();
    });
    this.#worker.on('error', (error) => {
      this.#worker = null; // the next picture starts a new one
      for (const one of [this.#current, this.#next]) one?.reject(error);
      this.#current = this.#next = null;
    });
    // The thread must not keep the app from ending. Only counts after the listeners are added.
    this.#worker.unref();
  }

  /**
   * @param frame    { data, width, height }, 4 bytes per pixel
   * @param cursor   { x, y } in pixels of the frame
   * @param dataset  the prices from poe2scout, or null. It may know newer names than names.json
   * @returns what readTooltip() in ../reader/index.js does. Also null if there is a newer picture before
   *          the thread gets to this one: the player has moved on, and shouldn't have to wait for it
   */
  read(frame, cursor, dataset = null) {
    this.start();
    this.#next?.resolve(null);
    return new Promise((resolve, reject) => {
      // A copy that can be handed over. Memory that came from a native module can't always be.
      this.#next = { frame: { ...frame, data: new Uint8Array(frame.data) }, cursor, dataset, resolve, reject };
      this.#send();
    });
  }

  #send() {
    if (this.#current || !this.#next) return;
    this.#current = this.#next;
    this.#next = null;
    const { frame, cursor, dataset } = this.#current;
    const names = dataset && dataset !== this.#learnedFrom ? namesIn(dataset) : null;
    if (names) this.#learnedFrom = dataset;
    this.#worker.postMessage({ frame, cursor, names }, [frame.data.buffer]);
  }
}
