// Fetches prices from poe2scout and keeps the latest copy in memory and on disk.
//
// API contract: https://github.com/poe2scout/poe2scout (net/Poe2scout.Api/Handlers).
//
// Prices on the Currency Exchange are volume-weighted averages of trades completed during one past
// hour, taken from GGG's official feed. They change once an hour, so asking more often than that
// only adds load to a free community service. An item's price is the average over all currencies it
// was sold for. What it cost in each of them comes separately, as the volumes of every traded pair.
//
// The price of a unique is something else: the cheapest offer on the trade site at the moment
// poe2scout looked, which is about once a day. It only counts offers that can be bought at once,
// and none for corrupted items except jewels.

import { EventEmitter } from 'node:events';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { HISTORY_STEPS, HOUR, STEP_HOURS } from '../shared/pricing.js';

const REALM = 'poe2';
const MINUTE = 60_000;

// An hour's trades show up on poe2scout 5-15 minutes after that hour ends.
const PUBLISH_DELAY = 12 * MINUTE;
// Floor between automatic refreshes, for when new data is late or the service is struggling.
const MIN_REFRESH = 10 * MINUTE;
// Doubles every time in a row, because a problem that lasts won't go away by asking more often.
const RETRY_AFTER_ERROR = MINUTE;
const UNIQUES_EVERY = 6 * HOUR;

const PAGE_SIZE = 250; // the API's maximum
const PARALLEL_REQUESTS = 4;
const TIMEOUT = 15_000;
const CACHE_VERSION = 4;
// One price per day for the last week. The site's own steps, so its server has the answer ready.
const DAILY = { dataPoints: 7, frequencyHours: 24 };

const SHORT_NAMES = { exalted: 'ex', divine: 'div', chaos: 'chaos' };

/**
 * Emits "change" whenever `dataset`, `leagues` or `status` changes.
 *
 * A dataset looks like:
 *   { league, refs, categories, items, uniques, tradesUntil, fetchedAt, failed }
 *   refs:    [{ id, name, short, icon, inBase, isBase }]      currencies prices can be shown in
 *   items:   [{ id, key, name, category, icon, price, traded, history, markets }]
 *            price is in base currency; history is averages per step, newest first, null = no trades
 *            markets: { divine: { traded: 26, price: 0.96 } }   for each ref it was traded for in the
 *            last hour, with the price in that currency
 *   uniques: { items, rates, fetchedAt }, or null if they couldn't be loaded
 *            items: [{ name, type, price, offers, history, rolls }]  like above, but with a step per
 *            day. rolls are the modifiers that differ from copy to copy, with the range of each:
 *            "+(100-150) to maximum Energy Shield"
 *            rates: [{ key, history }]                        what the refs were worth on those days
 */
export class PriceService extends EventEmitter {
  leagues = [];
  /** The league the site itself treats as the main one, once known. */
  defaultLeague = null;
  dataset = null;
  status = { loading: false, error: null };

  #fetch;
  #base;
  #userAgent;
  #cacheDir;
  #now;
  #chosenLeague;
  #running = null;
  #nextRefresh = 0;
  #failures = 0;

  constructor({ fetch, base, userAgent, cacheDir, league, now = Date.now }) {
    super();
    this.#fetch = fetch;
    this.#base = base.replace(/\/+$/, '');
    this.#userAgent = userAgent;
    this.#cacheDir = cacheDir;
    this.#chosenLeague = league;
    this.#now = now;
  }

  /** Shows the previous session's prices at once, then brings them up to date. */
  async start() {
    try {
      const cached = JSON.parse(await readFile(this.#cacheFile, 'utf8'));
      const wanted = this.#chosenLeague ?? cached.dataset?.league.value;
      if (cached.version === CACHE_VERSION && cached.dataset?.league.value === wanted) {
        this.leagues = cached.leagues;
        this.dataset = cached.dataset;
        this.#scheduleFrom(cached.dataset);
        this.emit('change');
      }
    } catch {
      // No cache yet, or an unreadable one. Either way the refresh below replaces it.
    }
    return this.refreshIfStale();
  }

  /** Cheap to call on every hotkey press: does nothing until new data should exist. */
  refreshIfStale() {
    return this.#now() >= this.#nextRefresh ? this.refresh() : Promise.resolve();
  }

  /** Concurrent callers share one refresh. */
  refresh() {
    this.#running ??= this.#refresh().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async setLeague(value) {
    // Let a refresh for the previous league finish first, or it could overwrite the new one.
    await this.#running;
    this.#chosenLeague = value;
    this.dataset = null;
    return this.refresh();
  }

  async #refresh() {
    this.#setStatus({ loading: true, error: this.status.error });
    try {
      await this.#loadLeagues();
      const dataset = await this.#loadDataset(this.#pickLeague());
      this.dataset = dataset;
      this.#scheduleFrom(dataset);
      this.#setStatus({ loading: false, error: null });
      await this.#save();
    } catch (error) {
      this.#nextRefresh = this.#now() + (error.retryAfter ?? this.#retryDelay());
      this.#setStatus({ loading: false, error: describe(error) });
    }
  }

  #setStatus(status) {
    this.status = status;
    this.emit('change');
  }

  #scheduleFrom(dataset) {
    const newDataAt = (dataset.tradesUntil ?? dataset.fetchedAt) + HOUR + PUBLISH_DELAY;
    this.#nextRefresh = Math.max(newDataAt, dataset.fetchedAt + MIN_REFRESH);
    if (dataset.failed.length || !dataset.uniques) this.#nextRefresh = dataset.fetchedAt + this.#retryDelay();
    else this.#failures = 0;
  }

  #retryDelay() {
    return Math.min(RETRY_AFTER_ERROR * 2 ** this.#failures++, HOUR);
  }

  async #loadLeagues() {
    const [leagues, realms] = await Promise.all([
      this.#get(`/${REALM}/Leagues`),
      // Only needed to know which league the site itself treats as the main one.
      this.#get('/Realms').catch(() => []),
    ]);
    this.leagues = leagues.map((league) => ({ value: league.value, isCurrent: league.isCurrent }));
    this.defaultLeague = realms.find((realm) => realm.realmApiId === REALM)?.defaultLeagueValue ?? null;
  }

  /**
   * An explicit choice wins while that league exists. Otherwise follow the site's default, so a
   * new league is picked up on launch day without touching settings.
   */
  #pickLeague() {
    const find = (value) => this.leagues.find((league) => league.value === value);
    const league =
      find(this.#chosenLeague) ??
      find(this.defaultLeague) ??
      this.leagues.find((l) => l.isCurrent && !/^(HC|Hardcore|Standard)\b/i.test(l.value)) ??
      this.leagues[0];
    if (!league) throw new Error('poe2scout returned no leagues');
    return league;
  }

  async #loadDataset(league) {
    const root = `/${REALM}/Leagues/${encodeURIComponent(league.value)}`;
    const [categories, references, snapshot] = await Promise.all([
      this.#get(`${root}/Items/Categories`),
      this.#get(`${root}/ReferenceCurrencies`),
      // Only used to say how old the data is. A brand-new league answers 404 here.
      this.#get(`${root}/ExchangeSnapshot`).catch(() => null),
    ]);

    const refs = references
      .map((ref, index) => {
        const id = ref.apiId ?? ref.baseItemTypeId;
        return {
          id,
          name: ref.text,
          short: SHORT_NAMES[id] ?? ref.text,
          icon: ref.iconUrl,
          inBase: ref.relativePrice,
          isBase: index === 0, // the API always lists the base currency first
        };
      })
      // Without a price there is nothing to convert with, and the base may be listed twice.
      .filter((ref, index, all) => ref.inBase > 0 && all.findIndex((other) => other.id === ref.id) === index);
    if (!refs.length) throw new Error('poe2scout returned no reference currencies');

    // One category failing should not hide the others, so keep its previous items if there are any.
    const previous = this.dataset?.league.value === league.value ? this.dataset : null;
    const failed = [];
    let lastError;
    const lists = await mapLimit(categories.currencyCategories, PARALLEL_REQUESTS, async ({ apiId, label }) => {
      try {
        const query = { category: apiId, dataPoints: HISTORY_STEPS, frequencyHours: STEP_HOURS };
        return (await this.#getAll(`${root}/Currencies/ByCategory`, query)).map((raw) => toItem(raw, apiId));
      } catch (error) {
        lastError = error;
        failed.push(label);
        return previous?.items.filter((item) => item.category === apiId) ?? [];
      }
    });
    if (failed.length && failed.length === lists.length) throw lastError;

    // The site publishes an hour's pairs after its prices, and may hand out a copy that is five
    // minutes old. So now and then these are from the hour before, which nothing in them tells.
    const items = lists.flat();
    try {
      const markets = toMarkets(await this.#get(`${root}/SnapshotPairs`), refs);
      for (const item of items) item.markets = markets.get(item.id) ?? {};
    } catch {
      // The averages still help, but they don't match what the game shows, so say so and try again.
      for (const item of items) item.markets = {};
      failed.push('prices per currency');
    }

    return {
      league,
      refs,
      categories: categories.currencyCategories.map(({ apiId, label, icon }) => ({ id: apiId, label, icon })),
      items,
      uniques: await this.#loadUniques(root, categories.uniqueCategories ?? [], refs, previous?.uniques),
      // `epoch` is the start of the hour the newest trades fall in.
      tradesUntil: snapshot ? snapshot.epoch * 1000 + HOUR : null,
      fetchedAt: this.#now(),
      failed,
    };
  }

  /** Without them only the panel for uniques is poorer, so a failure must not cost the rest. */
  async #loadUniques(root, categories, refs, previous) {
    if (previous && this.#now() - previous.fetchedAt < UNIQUES_EVERY) return previous;
    if (!categories.length) return { items: [], rates: [], fetchedAt: this.#now() };
    try {
      const lists = await mapLimit(
        [['Currencies', 'currency'], ...categories.map(({ apiId }) => ['Uniques', apiId])],
        PARALLEL_REQUESTS,
        ([kind, category]) => this.#getAll(`${root}/${kind}/ByCategory`, { category, ...DAILY }),
      );
      const [currencies, ...uniques] = lists;
      return {
        items: uniques.flat().map(toUnique),
        rates: currencies.map((raw) => ({ key: raw.apiId, history: toHistory(raw) })).filter(({ key }) => refs.some(({ id }) => id === key)),
        fetchedAt: this.#now(),
      };
    } catch {
      return previous ?? null;
    }
  }

  /** Every entry of a list that the API hands out in pages. */
  async #getAll(route, query) {
    const entries = [];
    for (let page = 1, pages = 1; page <= pages; page++) {
      const body = await this.#get(`${route}?${new URLSearchParams({ ...query, page, perPage: PAGE_SIZE })}`);
      entries.push(...body.items);
      pages = body.pages;
    }
    return entries;
  }

  async #get(route, attempt = 1) {
    let response;
    try {
      response = await this.#fetch(this.#base + route, {
        headers: { 'User-Agent': this.#userAgent, Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch (cause) {
      if (attempt < 2) return this.#get(route, attempt + 1);
      throw new Error(cause.name === 'TimeoutError' ? 'timed out' : 'no connection', { cause });
    }
    if (response.ok) return camelKeys(await response.json());

    const error = new Error(`HTTP ${response.status}`);
    // Back off for as long as the server asks when it says we are sending too much.
    if (response.status === 429) error.retryAfter = (Number(response.headers.get('retry-after')) || 300) * 1000;
    throw error;
  }

  get #cacheFile() {
    return path.join(this.#cacheDir, 'prices.json');
  }

  async #save() {
    try {
      await mkdir(this.#cacheDir, { recursive: true });
      const body = JSON.stringify({ version: CACHE_VERSION, leagues: this.leagues, dataset: this.dataset });
      // Write-then-rename, so quitting halfway never leaves a truncated file behind.
      await writeFile(`${this.#cacheFile}.tmp`, body);
      await rename(`${this.#cacheFile}.tmp`, this.#cacheFile);
    } catch (error) {
      console.warn('Could not cache prices:', error.message);
    }
  }
}

function toItem(raw, category) {
  return {
    id: raw.itemId,
    key: raw.apiId ?? raw.baseItemTypeId,
    name: raw.text,
    category,
    icon: raw.iconUrl,
    price: raw.currentPrice > 0 ? raw.currentPrice : null, // the API sends 0 for "never traded"
    traded: raw.currentQuantity ?? 0,
    history: toHistory(raw),
  };
}

/**
 * What each item cost in each of the reference currencies.
 * A pair says how much of both sides changed hands: 38 gems for 7,544 Exalted Orbs is 198.5 each.
 */
function toMarkets(pairs, refs) {
  const markets = new Map();
  const add = (item, itemData, currency, currencyData) => {
    const ref = refs.find(({ id }) => id === (currency.apiId ?? currency.baseItemTypeId));
    // Pairs that were only offered but never traded are listed too, with zeros.
    if (!ref || !(itemData.volumeTraded > 0 && currencyData.volumeTraded > 0)) return;
    if (!markets.has(item.itemId)) markets.set(item.itemId, {});
    markets.get(item.itemId)[ref.id] = { traded: itemData.volumeTraded, price: currencyData.volumeTraded / itemData.volumeTraded };
  };
  for (const { currencyOne, currencyOneData, currencyTwo, currencyTwoData } of pairs) {
    add(currencyOne, currencyOneData, currencyTwo, currencyTwoData);
    add(currencyTwo, currencyTwoData, currencyOne, currencyOneData);
  }
  return markets;
}

function toUnique(raw) {
  return {
    name: raw.name,
    type: raw.type,
    price: raw.currentPrice > 0 ? raw.currentPrice : null,
    offers: raw.currentQuantity ?? 0,
    history: toHistory(raw),
    rolls: (raw.itemMetadata?.explicit_mods ?? []).filter(isVarying),
  };
}

/** "(20-30)" is a range, while a fixed value may be written as "(20-20)". */
const isVarying = (mod) => [...mod.matchAll(/\((-?[\d.]+)-(-?[\d.]+)\)/g)].some(([, from, to]) => from !== to);

const toHistory = ({ priceLogs }) => priceLogs.map((log) => (log?.price > 0 ? { from: Date.parse(log.time), price: log.price } : null));

/** The API sends PascalCase keys. Lower-casing the first letter also accepts camelCase, should that change. */
function camelKeys(value) {
  if (Array.isArray(value)) return value.map(camelKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [key[0].toLowerCase() + key.slice(1), camelKeys(inner)]),
  );
}

async function mapLimit(list, limit, fn) {
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const index = next++;
      results[index] = await fn(list[index]);
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
  return results;
}

function describe(error) {
  if (error.message.startsWith('HTTP 429')) return 'poe2scout asked us to slow down';
  if (error.message.startsWith('HTTP 5')) return `poe2scout is having problems (${error.message})`;
  // Reached when a field is missing or renamed, or the body is not JSON.
  if (error instanceof TypeError || error instanceof SyntaxError) {
    return 'poe2scout sent data this app does not understand';
  }
  return `can't load prices from poe2scout (${error.message})`;
}
