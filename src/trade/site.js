// Talks to the official trade site the way its own page does: a search returns the ids of the
// offers, a second request fetches what they are.
//
// The addresses are the ones https://www.pathofexile.com/trade2 uses itself. GGG doesn't document
// them for other programs, so they can change without notice.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Allowance } from './allowance.js';

const REALM = 'poe2';
const TIMEOUT = 10_000;
const DAY = 86_400_000;
// Looking at the same item again within this time shows the earlier answer.
const KEEP = 5 * 60_000;
// The site hands out at most this many offers per request.
const PER_REQUEST = 10;
// A wait up to this long isn't worth telling the player about.
const PATIENCE = 2_500;

/** Something the player should be told in words. "retryIn" is set when waiting will help. */
export class TradeError extends Error {
  constructor(message, retryIn = null) {
    super(message);
    this.retryIn = retryIn;
  }
}

export class TradeSite {
  #searches;
  #fetches;
  #cache = new Map();
  #lists = null;

  constructor({ fetch, base, userAgent, cacheDir, now = Date.now, sleep = delay }) {
    Object.assign(this, { fetch, base: base.replace(/\/+$/, ''), userAgent, cacheDir, now, sleep });
    this.#searches = new Allowance(now);
    this.#fetches = new Allowance(now);
  }

  /** The names, modifiers and currencies the site knows. They only change with a game update. */
  lists() {
    this.#lists ??= this.#loadLists().catch((error) => {
      this.#lists = null; // ask again next time
      throw error;
    });
    return this.#lists;
  }

  async #loadLists() {
    const file = path.join(this.cacheDir, 'trade-lists.json');
    const saved = await readFile(file, 'utf8').then(JSON.parse).catch(() => null);
    if (saved && this.now() - saved.savedAt < DAY) return saved;
    try {
      const [items, stats, currencies] = await Promise.all(
        ['items', 'stats', 'static'].map(async (name) => (await this.#send(null, `/api/trade2/data/${name}`)).result),
      );
      const lists = { savedAt: this.now(), items, stats, currencies };
      await mkdir(this.cacheDir, { recursive: true });
      await writeFile(file, JSON.stringify(lists));
      return lists;
    } catch (error) {
      if (saved) return saved; // yesterday's names are better than none
      throw error;
    }
  }

  /**
   * @param sort  { price: 'asc' } for the cheapest first, { indexed: 'desc' } for the newest first
   * @returns { id, ids, total }
   */
  search(league, query, sort, signal) {
    return this.#cached(JSON.stringify([league, query, sort]), async () => {
      const { id, result, total } = await this.#send(this.#searches, `/api/trade2/search/${REALM}/${encodeURIComponent(league)}`, {
        body: { query, sort },
        signal,
      });
      return { id, ids: result, total };
    });
  }

  /** The first offers of a search result, in its order. */
  offers({ id, ids }, count = PER_REQUEST, signal) {
    const wanted = ids.slice(0, Math.min(count, PER_REQUEST));
    if (!wanted.length) return Promise.resolve([]);
    return this.#cached(wanted.join(), async () => {
      const { result } = await this.#send(this.#fetches, `/api/trade2/fetch/${wanted.join(',')}?query=${id}&realm=${REALM}`, { signal });
      return result.filter((entry) => entry?.listing?.price).map(readOffer);
    });
  }

  /** True when searches are running out and only necessary ones should be made. */
  get isShort() {
    return this.#searches.isShort;
  }

  /** The address of a search result for the browser. */
  pageOf(league, { id }) {
    return `${this.base}/trade2/search/${REALM}/${encodeURIComponent(league)}/${id}`;
  }

  async #cached(key, load) {
    const hit = this.#cache.get(key);
    if (hit && this.now() - hit.time < KEEP) return hit.answer;
    const answer = await load();
    for (const [old, { time }] of this.#cache) if (this.now() - time >= KEEP) this.#cache.delete(old);
    this.#cache.set(key, { time: this.now(), answer });
    return answer;
  }

  async #send(allowance, address, { body, signal } = {}) {
    while (allowance?.wait > 0) {
      if (allowance.wait > PATIENCE) throw busy(allowance.wait);
      await this.sleep(allowance.wait, undefined, { signal });
    }
    signal?.throwIfAborted();
    allowance?.use();

    let response;
    try {
      response = await this.fetch(this.base + address, {
        method: body ? 'POST' : 'GET',
        headers: { 'User-Agent': this.userAgent, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
        // The site's bot protection recognises returning visitors by its cookies.
        credentials: 'include',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)]) : AbortSignal.timeout(TIMEOUT),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new TradeError(error.name === 'TimeoutError' ? "The trade site didn't answer in time." : "The trade site can't be reached.");
    }
    allowance?.learn(response.headers);
    if (response.status === 429) throw busy(Math.max(allowance?.wait ?? 0, 1000));

    const answer = await response.json().catch(() => null);
    // The site explains itself in the answer: { error: { code, message } }
    if (answer?.error) throw new TradeError(`The trade site said: ${answer.error.message}`);
    if (!response.ok || !answer) throw new TradeError(`The trade site refused the request (${response.status}).`);
    return answer;
  }
}

const busy = (wait) => {
  const seconds = Math.ceil(wait / 1000);
  return new TradeError(`The trade site allows no more searches for ${seconds} seconds.`, seconds);
};

function readOffer({ id, item, listing }) {
  return {
    id,
    amount: listing.price.amount,
    currency: listing.price.currency,
    listedAt: Date.parse(listing.indexed),
    // Instant buyouts carry a fee in gold. The others need the seller to be there.
    isInstant: listing.fee != null,
    itemLevel: item.ilvl ?? null,
    isCorrupted: Boolean(item.corrupted),
    stack: item.stackSize ?? 1,
  };
}
