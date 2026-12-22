// Talks to the official trade site the way its own page does: a search returns the ids of the
// offers, a second request fetches what they are.
//
// ONLY FOR PLAYERS WHO CHOSE THIS IN THE SETTINGS. GGG doesn't want other programs to use these
// addresses: "It is against our Terms of Use (section 7i) to reverse-engineer endpoints outside of
// this documentation" (https://www.pathofexile.com/developer/docs), and there is no documented way
// to search for offers in Path of Exile 2. Price checkers use them all the same, but it is up to
// each player whether that is worth a risk to their account.

import { setTimeout as delay } from 'node:timers/promises';
import { Allowance } from './allowance.js';

const REALM = 'poe2';
const TIMEOUT = 10_000;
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

  constructor({ fetch, base, now = Date.now, sleep = delay }) {
    Object.assign(this, { fetch, base, now, sleep });
    this.#searches = new Allowance(now);
    this.#fetches = new Allowance(now);
  }

  /** Searches for offers, cheapest first. Returns { id, ids, total } */
  search(league, query, signal) {
    return this.#cached(JSON.stringify([league, query]), async () => {
      const { id, result, total } = await this.#send(this.#searches, `/api/trade2/search/${REALM}/${encodeURIComponent(league)}`, {
        body: { query, sort: { price: 'asc' } },
        signal,
      });
      return { id, ids: result, total };
    });
  }

  /** The cheapest offers of a search result, as [{ amount, currency, listedAt }] */
  offers({ id, ids }, signal) {
    const wanted = ids.slice(0, PER_REQUEST);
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

  async #cached(key, load) {
    const hit = this.#cache.get(key);
    if (hit && this.now() - hit.time < KEEP) return hit.answer;
    const answer = await load();
    for (const [old, { time }] of this.#cache) if (this.now() - time >= KEEP) this.#cache.delete(old);
    this.#cache.set(key, { time: this.now(), answer });
    return answer;
  }

  async #send(allowance, address, { body, signal } = {}) {
    while (allowance.wait > 0) {
      if (allowance.wait > PATIENCE) throw busy(allowance.wait);
      await this.sleep(allowance.wait, undefined, { signal });
    }
    signal?.throwIfAborted();
    allowance.use();

    let response;
    try {
      response = await this.fetch(this.base + address, {
        method: body ? 'POST' : 'GET',
        headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
        // The site's bot protection recognises returning visitors by its cookies.
        credentials: 'include',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)]) : AbortSignal.timeout(TIMEOUT),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new TradeError(error.name === 'TimeoutError' ? "The trade site didn't answer in time." : "The trade site can't be reached.");
    }
    allowance.learn(response.headers);
    if (response.status === 429) throw busy(Math.max(allowance.wait, 1000));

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

const readOffer = ({ listing: { price, indexed } }) => ({ amount: price.amount, currency: price.currency, listedAt: Date.parse(indexed) });
