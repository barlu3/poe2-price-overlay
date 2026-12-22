// Finds out what an item is worth, and where to see the offers for it:
//
//   anything the Currency Exchange sells   its price there
//   uniques                                the cheapest offer on the trade site, now and in the last
//                                          days, as poe2scout saw it
//   everything else                        no list has a price for it
//
// All but the first also get the address of a search on the trade site, for the player's browser.
// Only if the player chose so in the settings, the app does that search itself (see site.js).

import { findItem, fold } from '../shared/pricing.js';
import { estimate } from './estimate.js';
import { readItem } from './item.js';
import { Lexicon } from './lexicon.js';
import { pageFor } from './page.js';
import { buildSearch } from './search.js';
import { TradeError } from './site.js';

const SHOWN = 6;
// With fewer similar items than this, the search asked for too much.
const TOO_FEW = 3;
const MAX_RETRIES = 2;

export class PriceCheck {
  #lexicon;
  #currencies;
  #site;
  #base;
  #learnedFrom = null;

  /**
   * @param names  the content of assets/names.json
   * @param site   a TradeSite
   * @param base   the trade site's address
   */
  constructor({ names, site, base }) {
    this.#lexicon = new Lexicon(names);
    this.#currencies = names.currencies;
    this.#site = site;
    this.#base = base;
  }

  /**
   * @param lines    of a tooltip, from readTooltip()
   * @param dataset  the prices from poe2scout, or null. It may know newer names than names.json
   * @returns the item, or null if there is none with such a name
   */
  identify(lines, dataset) {
    if (dataset && dataset !== this.#learnedFrom) {
      this.#lexicon.learn({ types: dataset.items.map(({ name }) => name), uniques: dataset.uniques?.items ?? [] });
      this.#learnedFrom = dataset;
    }
    return readItem(lines, this.#lexicon);
  }

  /**
   * @param item           from identify()
   * @param offersInPanel  the player's choice whether the app may search the trade site itself
   * @param onStep         called with everything known so far, whenever there is more:
   *   { traded }                  the exchange's entry, for what is sold there. That's all, or:
   *   { kind, compared, needed }  how the search compares the item, see buildSearch()
   *   { seen }                    poe2scout's entries for the unique, or for all that it can be
   *   { page }                    address of the search for the browser
   *   { isSearching }             whether the following is still to come
   *   { total, value }            number of offers, and estimate() of the price
   *   { offers, sample }          up to six as [{ amount, name, picture, listedAt }], newest first.
   *                               "sample" says which: "all" there are, the cheapest listed "today",
   *                               or the "cheapest" of any age
   *   { isShort }                 the ones listed today are missing, to save searches
   *   { problem }                 why the trade site gave no answer
   */
  async run(item, { league, dataset, offersInPanel, signal, onStep }) {
    // Uniques can share a name with something on the exchange, but are never sold there.
    const traded = item.rarity !== 'unique' && dataset && findItem(dataset.items, { name: item.type ?? '' });
    if (traded) return onStep({ traded });

    const { kind, query, compared, needed } = buildSearch(item, (text) => this.#lexicon.findTotal(text));
    const page = () => pageFor(this.#base, league, query);
    let step = { kind, compared, needed, seen: seenBefore(item, dataset), page: page(), isSearching: offersInPanel };
    const advance = (more) => onStep((step = { ...step, ...more }));
    advance();
    if (!offersInPanel) return;

    try {
      const search = (wanted) => this.#site.search(league, wanted, signal);
      let found = await search(query);
      // Nothing comparable: ask for one property less, as long as that still says something.
      const group = query.stats.find(({ type }) => type === 'count');
      for (let i = 0; i < MAX_RETRIES && found.total < TOO_FEW && group?.value.min > 2 && !this.#site.isShort; i++) {
        group.value.min--;
        advance({ needed: step.needed - 1, page: page() });
        found = await search(query);
      }

      const cheapest = await this.#site.offers(found, signal);
      advance({ total: found.total, value: estimate(cheapest, (currency) => this.#worth(currency, dataset)) });

      const isAll = found.total <= SHOWN;
      const isShort = !isAll && this.#site.isShort;
      const today = isAll || isShort ? [] : await this.#site.offers(await search(listedToday(query)), signal);
      const offers = (today.length ? today : cheapest).slice(0, SHOWN).sort((a, b) => b.listedAt - a.listedAt);
      advance({
        isSearching: false,
        isShort,
        sample: isAll ? 'all' : today.length ? 'today' : 'cheapest',
        offers: offers.map((offer) => this.#describe(offer, dataset)),
      });
    } catch (error) {
      if (signal?.aborted || !(error instanceof TradeError)) throw error;
      advance({ isSearching: false, problem: error.message });
    }
  }

  /** An offer with the name and picture of its currency, instead of the trade site's id for it. */
  #describe({ amount, currency, listedAt }, dataset) {
    const ref = dataset?.refs.find(({ id }) => id === currency);
    const name = this.#currencies[currency] ?? currency;
    const picture = ref?.icon ?? (dataset && findItem(dataset.items, { name })?.icon) ?? null;
    return { amount, name: ref?.short ?? name, picture, listedAt };
  }

  /** One unit of a currency in the unit of all exchange prices, or null if nobody trades it. */
  #worth(id, dataset) {
    const own = dataset?.refs.find((ref) => ref.id === id);
    if (own) return own.inBase;
    return (dataset && findItem(dataset.items, { name: this.#currencies[id] ?? id })?.price) ?? null;
  }
}

/** What poe2scout knows about a unique. An unidentified one can be several, the dearest first. */
function seenBefore({ rarity, name, candidates }, dataset) {
  if (rarity !== 'unique') return [];
  const names = new Set((candidates ?? [name]).map(fold));
  return (dataset?.uniques?.items ?? []).filter((unique) => unique.price && names.has(fold(unique.name))).sort((a, b) => b.price - a.price);
}

/** The same search, but only for offers of the last 24 hours. */
function listedToday(query) {
  const { filters } = query.filters.trade_filters;
  return { ...query, filters: { ...query.filters, trade_filters: { filters: { ...filters, indexed: { option: '1day' } } } } };
}
