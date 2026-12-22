// Fetches exchange prices from poe2scout and keeps the latest copy in memory and on disk.
//
// API contract: https://github.com/poe2scout/poe2scout (net/Poe2scout.Api/Handlers).
// The numbers are volume-weighted averages of trades completed during one past hour, taken from
// GGG's official currency exchange feed. They change once an hour, so asking more often than
// that only adds load to a free community service.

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
const RETRY_AFTER_ERROR = MINUTE;

const PAGE_SIZE = 250; // the API's maximum
const PARALLEL_REQUESTS = 4;
const TIMEOUT = 15_000;
const CACHE_VERSION = 1;

const SHORT_NAMES = { exalted: 'ex', divine: 'div', chaos: 'chaos' };

/**
 * Emits "change" whenever `dataset`, `leagues` or `status` changes.
 *
 * A dataset looks like:
 *   { league, refs, categories, items, tradesUntil, fetchedAt, failed }
 *   refs:  [{ id, name, short, icon, inBase, isBase }]        currencies prices can be shown in
 *   items: [{ id, key, name, category, icon, price, traded, history }]
 *          price is in base currency; history is averages per step, newest first, null = no trades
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
      this.#nextRefresh = this.#now() + (error.retryAfter ?? RETRY_AFTER_ERROR);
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
    if (dataset.failed.length) this.#nextRefresh = dataset.fetchedAt + RETRY_AFTER_ERROR;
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
    const previous = this.dataset?.league.value === league.value ? this.dataset.items : [];
    const failed = [];
    let lastError;
    const lists = await mapLimit(categories.currencyCategories, PARALLEL_REQUESTS, async (category) => {
      try {
        return await this.#loadCategory(root, category.apiId);
      } catch (error) {
        lastError = error;
        failed.push(category.label);
        return previous.filter((item) => item.category === category.apiId);
      }
    });
    if (failed.length && failed.length === lists.length) throw lastError;

    return {
      league,
      refs,
      categories: categories.currencyCategories.map(({ apiId, label, icon }) => ({ id: apiId, label, icon })),
      items: lists.flat(),
      // `epoch` is the start of the hour the newest trades fall in.
      tradesUntil: snapshot ? snapshot.epoch * 1000 + HOUR : null,
      fetchedAt: this.#now(),
      failed,
    };
  }

  async #loadCategory(root, category) {
    const items = [];
    for (let page = 1, pages = 1; page <= pages; page++) {
      const query = new URLSearchParams({ category, page, perPage: PAGE_SIZE, dataPoints: HISTORY_STEPS, frequencyHours: STEP_HOURS });
      const body = await this.#get(`${root}/Currencies/ByCategory?${query}`);
      items.push(...body.items.map((raw) => toItem(raw, category)));
      pages = body.pages;
    }
    return items;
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
    history: raw.priceLogs.map((log) => (log?.price > 0 ? { from: Date.parse(log.time), price: log.price } : null)),
  };
}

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
