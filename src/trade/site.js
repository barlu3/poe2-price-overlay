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
export const PER_REQUEST = 10;
// A wait up to this long is still better than having to press the key again. The shortest limit of
// the site is a number of searches in 10 seconds.
const PATIENCE = 11_000;

/** Something the player should be told in words. */
export class TradeError extends Error {}

/** The search asks for too much at once. The site doesn't say how much it allows, and it varies. */
export class TooComplexError extends TradeError {
  constructor(message = 'The trade site finds this search too complex. Try fewer filters, or search in your browser if you are signed in there.') {
    super(message);
  }
}

export class TradeSite {
  #searches;
  #fetches;
  #cache = new Map();

  constructor({ fetch, base, log = () => {}, now = Date.now, sleep = delay }) {
    Object.assign(this, { fetch, base, log, now, sleep });
    this.#searches = new Allowance(now);
    this.#fetches = new Allowance(now);
  }

  /**
   * Searches for offers, cheapest first.
   * @param share  less than 1 for a search that is only nice to have, see allowance.js. If it can't go
   *               out at once, it is left out: nobody should have to wait for that
   * @returns { id, ids, total }, or null if it was left out
   * @throws TooComplexError if the site wants it to ask for less
   */
  search(league, query, { signal, share } = {}) {
    return this.#cached(JSON.stringify([league, query]), async () => {
      const answer = await this.#send(this.#searches, `/api/trade2/search/${REALM}/${encodeURIComponent(league)}`, {
        body: { query, sort: { price: 'asc' } },
        signal,
        share,
      });
      if (!answer) return null;
      const { id, result, total, complexity } = answer;
      if (!Array.isArray(result) || !(total >= 0)) throw this.#unreadable({ id, result, total });
      return { id, ids: result, total, complexity };
    });
  }

  /**
   * Ten offers of a search result, see readOffer(). Fewer if some were sold in the meantime.
   * @param part   0 for the ten cheapest, 1 for the next ten, and so on
   * @param from   the place of the first one, if they are to start anywhere else
   * @param share  as above. Without room for these, there are none
   */
  offers({ id, ids }, { part = 0, from = part * PER_REQUEST, signal, share } = {}) {
    const wanted = ids.slice(from, from + PER_REQUEST);
    if (!wanted.length) return Promise.resolve([]);
    const answer = this.#cached(wanted.join(), async () => {
      const sent = await this.#send(this.#fetches, `/api/trade2/fetch/${wanted.join(',')}?query=${id}&realm=${REALM}`, { signal, share });
      if (!sent) return null;
      const { result } = sent;
      if (!Array.isArray(result)) throw this.#unreadable({ result });
      const offers = [];
      let trouble = null;
      for (const entry of result) {
        if (!entry?.listing?.price) continue; // sold in the meantime
        try {
          offers.push(readOffer(entry));
        } catch {
          // Perhaps something that came with a new league. The other offers will do.
          trouble ??= this.#unreadable({ price: entry.listing.price, item: entry.item });
        }
      }
      if (trouble && !offers.length) throw trouble;
      return offers;
    });
    return answer.then((offers) => offers ?? []);
  }

  async #cached(key, load) {
    const hit = this.#cache.get(key);
    if (hit && this.now() - hit.time < KEEP) return hit.answer;
    const answer = await load();
    for (const [old, { time }] of this.#cache) if (this.now() - time >= KEEP) this.#cache.delete(old);
    if (answer) this.#cache.set(key, { time: this.now(), answer });
    return answer;
  }

  /**
   * Waits for its turn, and takes it. That has to happen in one go, as others may be waiting too.
   * @returns whether it got one. False at once if that would take too long
   */
  async #makeRoom(allowance, { signal, share = 1 }) {
    for (let wait; (wait = allowance.waitFor({ share })) > 0; ) {
      // Before the first answer, nobody knows yet whether there is room for it.
      if (wait > PATIENCE || (share < 1 && allowance.isKnown)) return false;
      const over = new AbortController();
      await Promise.race([this.sleep(wait, undefined, { signal: signal ? AbortSignal.any([signal, over.signal]) : over.signal }), allowance.learned()]);
      over.abort();
    }
    signal?.throwIfAborted();
    allowance.use();
    return true;
  }

  /** @returns the answer, or null if it is only nice to have and there is no room for it */
  async #send(allowance, address, { body, signal, share } = {}) {
    if (!(await this.#makeRoom(allowance, { signal, share }))) {
      if (share < 1) return null;
      throw busy(allowance.waitFor());
    }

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
      this.log(`trade site: ${error.cause ?? error}`);
      throw new TradeError(error.name === 'TimeoutError' ? 'The trade site didn’t answer in time.' : 'The trade site can’t be reached.');
    }
    allowance.learn(response.headers);

    const answer = await response.json().catch(() => null);
    if (response.ok && answer && !answer.error) return answer;
    // The site explains itself in the answer: { error: { code, message } }
    const reason = answer?.error?.message;
    // Its limits count per "Ip", and per "Account" as well if it knows the player.
    const limits = response.headers.get('x-rate-limit-rules') ?? '?';
    this.log(`trade site: ${response.status} ${reason ?? 'without a reason'} for ${address} (limits per ${limits}) ${body ? JSON.stringify(body.query) : ''}`);
    if (response.status === 429) throw busy(Math.max(allowance.waitFor(), 1000));
    if (/too complex/i.test(reason)) throw new TooComplexError();
    throw new TradeError(reason ? `The trade site said: ${reason}` : `The trade site refused the request (${response.status}).`);
  }

  #unreadable(answer) {
    this.log(`trade site: this app can't read ${JSON.stringify(answer)?.slice(0, 2000)}`);
    return new TradeError('The trade site has changed, and this app can’t read its answers any more.');
  }
}

const busy = (wait) => new TradeError(`The trade site allows no more searches for ${Math.ceil(wait / 1000)} seconds.`);

// The kinds of modifiers that differ between two copies of an item, as the site calls them. Those of
// relics have a kind of their own, after the Sanctum in which they are used.
const ROLLED = ['explicit', 'fractured', 'desecrated', 'crafted', 'sanctum'];
// The number of the frame that uniques have. It is there even where the site leaves out the rarity.
const UNIQUE = 3;

/**
 * @returns { id, amount, currency, listedAt, account, seller, name, type, base, itemLevel, gemLevel,
 *            quality, isUnique, isCorrupted, isMirrored, isSanctified, properties: ["Evasion Rating: 637"],
 *            mods: [{ text: "+80 to maximum Life", source, tiers: [3] }], stats: ["explicit.stat_3299347043"] }
 *   account  "Name#1234", where the number only tells apart people with the same name ("seller")
 *   type     "Flaming Ruby Ring of the Lynx" for a magic item, where "base" is just "Ruby Ring"
 *   mods     with the sources of readItem(), and the tier of each modifier that adds to the line
 *   stats    the ids of the rolled ones
 */
function readOffer({ id, listing: { price, indexed, account }, item }) {
  const { mods: sources, hashes } = item.extended ?? {};
  // Most mods are objects by now, and some are still just their text. For those it says elsewhere
  // where they come from.
  const mods = (source, ...kinds) =>
    kinds.flatMap((kind) =>
      (item[`${kind}Mods`] ?? []).map((mod, i) => {
        const from = mod.mods ?? (hashes?.[kind]?.[i]?.[1] ?? []).map((at) => sources?.[kind]?.[at]);
        return { text: withoutLinks(mod.description ?? mod), source, tiers: from.map(tierOf).filter(Boolean) };
      }),
    );
  const properties = (item.properties ?? []).filter(({ values }) => values?.length).map(({ name, values }) => `${withoutLinks(name)}: ${values.map(([value]) => value).join(', ')}`);
  const numberIn = (pattern) => Number(properties.map((text) => text.match(pattern)?.[1]).find(Boolean)) || null;
  return {
    id,
    amount: price.amount,
    currency: price.currency,
    listedAt: Date.parse(indexed),
    account: account?.name ?? null,
    seller: account?.name?.replace(/#\d+$/, '') ?? null,
    name: item.name || null,
    type: withoutLinks(item.typeLine ?? item.baseType ?? ''),
    base: withoutLinks(item.baseType ?? item.typeLine ?? ''),
    itemLevel: item.ilvl > 0 ? item.ilvl : null,
    gemLevel: numberIn(/^Level: (\d+)/),
    quality: numberIn(/^Quality.*: \+?(\d+)%/),
    isUnique: item.rarity ? item.rarity.toLowerCase() === 'unique' : item.frameType === UNIQUE,
    isCorrupted: Boolean(item.corrupted),
    // The site has used both names for copies.
    isMirrored: Boolean(item.mirrored ?? item.duplicated),
    isSanctified: Boolean(item.sanctified),
    properties,
    stats: ROLLED.flatMap((kind) => item.extended?.hashes?.[kind] ?? []).map(([stat]) => stat),
    mods: [
      ...mods('implicit', 'implicit'),
      ...mods('explicit', 'explicit', 'fractured', 'desecrated', 'crafted'),
      ...mods('added', 'rune', 'enchant'),
    ],
  };
}

/** The third best prefix is "P3" there. What only an essence can give is "P0", as it has no tiers. */
const tierOf = (mod) => Number(String(mod?.tier).match(/^[PS](\d+)$/)?.[1] ?? 0);

/** "[Critical|Critical Hit] Chance" -> "Critical Hit Chance". The brackets mark words the site explains. */
const withoutLinks = (text) => text.replace(/\[(?:[^\]|]*\|)?([^\]]*)\]/g, '$1');
