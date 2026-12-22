// Finds out what an item is worth: looks it up on the trade site and sums up the answer, step by
// step, so the panel can show each part as soon as it is known.

import { findItem } from '../shared/pricing.js';
import { estimate } from './estimate.js';
import { readItem } from './item.js';
import { Lexicon } from './lexicon.js';
import { buildSearch } from './search.js';

const CHEAPEST_FIRST = { price: 'asc' };
const NEWEST_FIRST = { indexed: 'desc' };
const SHOWN = 6;
// With fewer similar items than this, the search asked for too much.
const TOO_FEW = 3;
const MAX_RETRIES = 2;

export class PriceCheck {
  #site;
  #lexicon = null;
  #totals = new Map();
  #currencyNames = new Map();

  /** @param site  a TradeSite */
  constructor(site) {
    this.#site = site;
  }

  /** Gets the lists of names ready ahead of time. */
  async prepare() {
    if (this.#lexicon) return;
    const { items, stats, currencies } = await this.#site.lists();
    for (const { entries } of currencies) for (const { id, text } of entries) this.#currencyNames.set(id, text);
    for (const { text, id, type } of stats.flatMap(({ entries }) => entries)) {
      if (type === 'pseudo') this.#totals.set(text.replace(/\+#/g, '#'), id);
    }
    this.#lexicon = new Lexicon({ items, stats });
  }

  /** The item in the lines of a tooltip (see readTooltip), or null. */
  async identify(lines) {
    await this.prepare();
    return readItem(lines, this.#lexicon);
  }

  /**
   * @param item     from identify()
   * @param dataset  exchange prices, for currency items and to convert between currencies
   * @param onStep   called with everything known so far, whenever there is more:
   *   { traded }                  the exchange's entry, for what is sold there. That's all, or:
   *   { kind, compared, needed }  how the item is compared, see buildSearch()
   *   { total, value, page }      number of offers, estimate() of the price, address of the search
   *   { offers, order }           some offers, either the "newest" or the "cheapest" first, as
   *                               [{ amount, name, picture, listedAt }] with the currency's name
   */
  async run(item, { league, dataset, signal, onStep }) {
    // Uniques can share a name with something on the exchange, but are never sold there.
    const traded = item.rarity !== 'unique' && dataset && findItem(dataset.items, { name: item.type ?? '' });
    if (traded) return onStep({ traded });

    const { kind, query, compared, needed } = buildSearch(item, (text) => this.#totals.get(text));
    let step = { kind, compared, needed };
    const advance = (more) => onStep((step = { ...step, ...more }));
    advance();

    const search = (order) => this.#site.search(league, query, order, signal);
    let found = await search(CHEAPEST_FIRST);
    // Nothing comparable: ask for one property less, as long as that still says something.
    const group = query.stats.find(({ type }) => type === 'count');
    for (let i = 0; i < MAX_RETRIES && found.total < TOO_FEW && group?.value.min > 2 && !this.#site.isShort; i++) {
      group.value.min--;
      advance({ needed: step.needed - 1 });
      found = await search(CHEAPEST_FIRST);
    }

    const cheapest = await this.#site.offers(found, undefined, signal);
    advance({ total: found.total, value: estimate(cheapest, (currency) => this.#worth(currency, dataset)), page: this.#site.pageOf(league, found) });

    const finish = (offers, order) => advance({ offers: offers.slice(0, SHOWN).map((offer) => this.#describe(offer, dataset)), order });
    // With few offers in total, the newest ones are among those already here.
    if (found.total <= cheapest.length) return finish(newestOf(cheapest), 'newest');
    if (this.#site.isShort) return finish(cheapest, 'cheapest');
    return finish(newestOf(await this.#site.offers(await search(NEWEST_FIRST), SHOWN, signal)), 'newest');
  }

  /** An offer with the name and picture of its currency, instead of the trade site's id for it. */
  #describe({ amount, currency, listedAt }, dataset) {
    const ref = dataset?.refs.find(({ id }) => id === currency);
    const name = this.#currencyNames.get(currency) ?? currency;
    const picture = ref?.icon ?? (dataset && findItem(dataset.items, { name })?.icon) ?? null;
    return { amount, name: ref?.short ?? name, picture, listedAt };
  }

  /** One unit of a currency in the unit of all exchange prices, or null if nobody trades it. */
  #worth(id, dataset) {
    const own = dataset?.refs.find((ref) => ref.id === id);
    if (own) return own.inBase;
    return (dataset && findItem(dataset.items, { name: this.#currencyNames.get(id) ?? id })?.price) ?? null;
  }
}

const newestOf = (offers) => [...offers].sort((a, b) => b.listedAt - a.listedAt);
