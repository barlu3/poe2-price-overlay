// Finds out what an item is worth, and where to see the offers for it:
//
//   anything the Currency Exchange sells   its price there
//   uniques                                the cheapest offer on the trade site, now and in the last
//                                          days, as poe2scout saw it, and how well this one rolled
//   everything else                        what to compare it by. No list has a price for it
//
// All but the first also get the address of a search on the trade site, for the player's browser.
//
// A roll has no price of its own. What it adds shows only in what others ask for items with similar
// rolls. If the player chose so in the settings, the app searches for those itself (see site.js) and
// estimates the price from them. The numbers below come from trying it on made-up markets, in which
// the true value of every item is known.

import { findItem, fold } from '../shared/pricing.js';
import { DAY, average, demandAt, estimate } from './estimate.js';
import { canChooseBase, describeFilters, filtersOf, firstEdits } from './filters.js';
import { readItem, readOffered } from './item.js';
import { Lexicon, namesIn } from './lexicon.js';
import { pageFor } from './page.js';
import { buildEdited, buildForOffer, buildSearch } from './search.js';
import { TooComplexError, TradeError } from './site.js';
import { Tiers } from './tiers.js';
import { compare, isRolled, leastOf, rangesOf, rollsOf, traitOf, traitsOf, wordsOf } from './traits.js';

// How many offers the panel shows.
const SHOWN = 6;
// With fewer similar items than this, the search asked for too much. With plenty of them there is
// room to ask for more, because the cheapest of many are the worst of them.
const ENOUGH = 3;
const GOAL = 12;
const PLENTY = 30;
// An offer is as good as the item if it lacks at most this much of what counts, or if the rolls of a
// unique are at most this much further from the best.
const CLOSE = 0.1;
// The site allows only a few searches in ten seconds, and the player isn't the only one who waits.
const SEARCHES = 3;
// One request shows ten of the offers found. More of them hardly made the estimates any better. But
// if the app has to sort out itself what the player asked for, it may take a few.
const REQUESTS = 2;
const REQUESTS_TO_SORT = 5;
// More traits than this are hard to find together, even when each is only nearly as good.
const EASY = 3;

export class PriceCheck {
  #lexicon;
  #tiers;
  #currencies;
  #site;
  #base;
  #learnedFrom = null;
  // How many traits the trade site takes in one search, as far as is known.
  #most = Infinity;
  #refusesTotals = false;

  /**
   * @param names  the content of assets/names.json
   * @param tiers  the content of assets/tiers.json
   * @param site   a TradeSite
   * @param base   the trade site's address
   */
  constructor({ names, tiers, site, base }) {
    this.#lexicon = new Lexicon(names);
    this.#tiers = new Tiers(tiers);
    this.#currencies = names.currencies;
    this.#site = site;
    this.#base = base;
  }

  /**
   * @param lines    of a tooltip, from readTooltip()
   * @param dataset  the prices from poe2scout, or null. It may know newer names than names.json
   * @returns the item from readItem(), or null if there is none with such a name. The modifiers it
   *          rolled have their "tiers", see tiers.js
   */
  identify(lines, dataset) {
    if (dataset && dataset !== this.#learnedFrom) {
      this.#lexicon.learn(namesIn(dataset));
      this.#learnedFrom = dataset;
    }
    const item = readItem(lines, this.#lexicon);
    if (item) for (const [mod, tiers] of this.#tiers.of(item)) mod.tiers = tiers;
    return item;
  }

  /**
   * @param item           from identify()
   * @param offersInPanel  the player's choice whether the app may search the trade site itself
   * @param onStep         called with everything known so far, whenever there is more:
   *   { traded }         the exchange's entry, for what is sold there. That's all, or:
   *   { kind }           how good a comparison there is: the "same" item, the same with other
   *                      "rolls", or only a "similar" one
   *   { traits }         what makes it differ from others, the most important first: [{ words,
   *                      weight, place }]. "weight" is explained in traits.js. "place" is for uniques:
   *                      0 for the worst roll to 1 for the best
   *   { mods }           what the item rolled, in the order of the tooltip: [{ words, tiers, trait }].
   *                      "trait" is the place of the first trait it belongs to, or -1
   *   { basis }          what the search asks for: { by, count }, the first so many of the traits,
   *                      and "near", "close" or "wide" to their values. "any" means whatever the rolls
   *   { seen }           poe2scout's prices for the unique, or for all that it can be
   *   { page }           address of a search for the browser, with the same traits
   *   { search }         the same search for the player to change: { filters, edits, canChooseBase },
   *                      see filters.js
   *   { isSearching }    whether there is more to come
   *   { total, value }   number of offers, and what estimate() makes of those that are about as good.
   *                      "isLeast" is set if none of the first "seen" ones is, so that the item is
   *                      worth more than that. "trust" says how reliable the value is: "high",
   *                      "medium" or "low". All of it may still change
   *   { demand, fresh }  what demandAt() says about that value, with "proof" like one of the "offers",
   *                      and how many of the total were listed since yesterday, if that is known
   *   { offers, sample } up to six as [{ amount, name, picture, listedAt, match, isAsGood }], cheapest
   *                      first. "match" is the average place of a unique's rolls, or how much a similar
   *                      item has of what counts on this one, see compare(). "sample" says which offers
   *                      these are: "all" there are, the cheapest listed "today", or the "cheapest" of
   *                      any age. If some of the last two are as good, those that aren't are left out
   *   { found }          all offers the app has seen, cheapest first, with more about each: { id,
   *                      page, inBase, seller, title, type, level, isCorrupted, properties, totals,
   *                      mods, missing }. "page" is the address of a search that finds only this
   *                      offer, "mods" are [{ text, tiers, mine, difference }] with the numbers that
   *                      the player's item has for the same, or null if it has none of that. "totals"
   *                      are such sums of several modifiers as the price hangs on, and "missing" is
   *                      what only the player's item has
   *   { isShort }        something was left out because the site allows only so many searches
   *   { problem }        why the trade site gave no answer
   */
  async run(item, { league, dataset, offersInPanel, signal, onStep }) {
    // Uniques can share a name with something on the exchange, but are never sold there.
    const traded = item.rarity !== 'unique' && dataset && findItem(dataset.items, { name: item.type ?? '' });
    if (traded) return onStep({ traded });

    const known = knownAbout(item, dataset);
    const how = this.#compareBy(item, known);
    const { kind, traits, ladder, first } = how;
    const filters = filtersOf(item, traits);
    const aim = ({ traits: asked, by }) => ({
      search: { filters: describeFilters(filters), edits: firstEdits(item, filters, { by, count: asked.length }), canChooseBase: canChooseBase(item) },
      page: pageFor(this.#base, league, asked.length, (count) => buildSearch(item, { traits: asked.slice(0, count), by })),
      basis: { by, count: asked.length },
    });
    // Without a search of its own, the app can't know how much there is to find. Better a bit too
    // much on the site than nothing at all.
    const blind = kind === 'similar' && ladder[first].traits.length > EASY ? first - 1 : first;
    let step = {
      kind,
      traits: traits.map(({ inWords, value, weight, place = null }) => ({ words: inWords(value), weight, place })),
      mods: item.mods.filter(({ source }) => source === 'explicit').map((mod) => ({ words: wordsOf(mod), tiers: mod.tiers ?? [], trait: traits.findIndex(({ parts }) => parts?.includes(mod)) })),
      seen: known.filter(({ price }) => price),
      isSearching: offersInPanel,
      ...aim(ladder[offersInPanel ? first : blind]),
    };
    const advance = (more) => onStep((step = { ...step, ...more }));
    advance();
    if (!offersInPanel) return;

    try {
      const search = (rung, options) => this.#search(item, rung, { league, signal, ...options });
      const show = ({ rung, total, offers, comparable, isLeast }) => {
        const value = estimate(comparable, total, (currency) => this.#worth(currency, dataset));
        const isWeak = isLeast || rung.isCut || value?.count < ENOUGH || (kind === 'similar' && rung.by === 'wide');
        advance({
          ...aim(rung),
          total,
          value: value && { ...value, isLeast, seen: offers.length, trust: isWeak ? 'low' : how.trust },
          demand: value && (isLeast ? { level: null } : this.#demandFor(value, comparable, dataset)),
        });
      };

      // Up or down the ladder, to where there are just enough offers.
      let best = null;
      let isShort = false;
      let [tooMany, at, tooFew] = [-1, first, ladder.length];
      for (let n = 0; n < SEARCHES && tooFew - tooMany > 1; n++) {
        if (best?.total) show(best); // the next search may have to wait for its turn
        const found = await search(ladder[at], { isExtra: n > 0 });
        isShort = !found;
        if (isShort) break;
        const { total } = found;
        const rank = total < ENOUGH ? total : ENOUGH + at;
        // If there was nothing, it says more that there is nothing worse either.
        if (!best?.total || rank > best.rank) best = { rung: found.rung, rank, total, ...(await this.#cheapestOf(found, item, how, signal)) };
        if (total > PLENTY) [tooMany, at] = [at, Math.min(at + stepsFor(total), tooFew - 1)];
        else if (total < ENOUGH) [tooFew, at] = [at, Math.max(at - 1, tooMany + 1)];
        else break;
      }
      show(best);

      const isAll = best.total <= SHOWN;
      const recent = isAll || isShort ? null : await search(best.rung, { isExtra: true, isToday: true });
      const today = recent ? await this.#read(recent, item, how, { signal }) : [];
      // Next to a value of 12, a row of offers for 1 that lack half of what counts would only confuse.
      const asGood = (offers) => offers.filter(({ isAsGood }) => isAsGood);
      const samples = isAll ? [['all', best.offers]] : [['today', asGood(today)], ['cheapest', asGood(best.offers)], ['today', today], ['cheapest', best.offers]];
      const [sample, offers] = samples.find(([, list]) => list.length) ?? samples.at(-1);
      advance({
        isSearching: false,
        isShort: isShort || (!isAll && !recent),
        fresh: isAll ? best.offers.filter(({ listedAt }) => Date.now() - listedAt < DAY).length : recent?.total,
        sample,
        offers: offers.slice(0, SHOWN).map((offer) => this.#describe(offer, dataset)),
        found: this.#list(best.offers, item, how, { league, dataset }),
      });
    } catch (error) {
      if (signal?.aborted || !(error instanceof TradeError)) throw error;
      advance({ isSearching: false, problem: error.message });
    }
  }

  /** The address of the search that the player put together. Without edits it is the app's own. */
  pageFor(item, edits, { league, dataset }) {
    const filters = this.#filtersFor(item, dataset);
    const wanted = edits.lines.filter(({ isOn }) => isOn).length;
    // If it is too long, the last lines have to go. Those matter least.
    const first = (count) => ({ ...edits, lines: edits.lines.map((line) => ({ ...line, isOn: line.isOn && count-- > 0 })) });
    return pageFor(this.#base, league, wanted, (count) => buildEdited(item, filters, first(count)));
  }

  /**
   * Searches for what the player put together.
   * @param onStep  called with what changes compared to run():
   *   { isEdited, isSearching, total, demand, found, problem }
   *   { isLoose }  the site took only a simpler search, which "total" is for. "found" has those of the
   *                first "looked" offers that really have what was asked for
   */
  async searchEdited(item, edits, { league, dataset, signal, onStep }) {
    const filters = this.#filtersFor(item, dataset);
    const how = this.#compareBy(item, knownAbout(item, dataset));
    let step = { isEdited: true, isSearching: true, isLoose: false, looked: 0, isShort: false, total: undefined, demand: null, found: [], problem: undefined };
    const advance = (more) => onStep((step = { ...step, ...more }));
    advance();
    try {
      const search = (isLight) => this.#site.search(league, buildEdited(item, filters, edits, { isLight }), { signal });
      const hasTotals = filters.some(({ strongest }, i) => strongest && edits.lines[i]?.isOn);
      let isLoose = hasTotals && this.#refusesTotals;
      let result;
      try {
        result = await search(isLoose);
      } catch (error) {
        if (!(error instanceof TooComplexError) || !hasTotals || isLoose) throw error;
        // Totals are what the site finds most work, and it will hardly change its mind.
        this.#refusesTotals = isLoose = true;
        result = await search(isLoose);
      }
      const offers = [];
      let looked = 0;
      for (let part = 0; part < (isLoose ? REQUESTS_TO_SORT : REQUESTS) && !(isLoose && offers.length >= SHOWN); part++) {
        const more = await this.#read(result, item, how, { part, signal });
        if (!more.length) break;
        looked += more.length;
        offers.push(...(isLoose ? more.filter(({ read }) => this.#hasTotals(read, filters, edits)) : more));
        advance({ total: result.total, isLoose, looked, found: this.#list(offers, item, how, { league, dataset }) });
      }
      // All of these are what the player wants. If older ones are left out, there is no telling
      // whether any of them has been waiting.
      const wanted = offers.map((offer) => ({ ...offer, isClose: true }));
      const value = edits.listed === 'any' ? estimate(wanted, isLoose ? wanted.length : result.total, (currency) => this.#worth(currency, dataset)) : null;
      advance({ total: result.total, isLoose, isSearching: false, demand: value && this.#demandFor(value, wanted, dataset) });
    } catch (error) {
      if (signal?.aborted || !(error instanceof TradeError)) throw error;
      advance({ isSearching: false, problem: error.message });
    }
  }

  /** Whether an offer has as much in total as the player asked for. Runes don't count here either. */
  #hasTotals(offer, filters, { lines }) {
    const totals = this.#totalsOf(offer);
    return filters.every(({ name, strongest }, i) => {
      const { isOn, min, max } = lines[i] ?? {};
      const value = totals.get(name)?.value ?? 0;
      return !strongest || !isOn || !((Number.isFinite(min) && value < min) || (Number.isFinite(max) && value > max));
    });
  }

  /** What several modifiers of an item can add up to, such as its total resistance, by name. */
  #totalsOf(item) {
    const traits = traitsOf(item, (text) => this.#lexicon.findTotal(text));
    return new Map(traits.filter(({ strongest }) => strongest).map((trait) => [trait.name, trait]));
  }

  #filtersFor(item, dataset) {
    return filtersOf(item, this.#compareBy(item, knownAbout(item, dataset)).traits);
  }

  /**
   * Searches for what a rung of the ladder asks for, or as much of it as the site allows.
   * @returns what TradeSite.search() does, and the rung that it was in the end. "isCut" says that
   *          the site didn't allow all of it
   */
  async #search(item, { traits, by }, { league, signal, isExtra, isToday }) {
    for (;;) {
      const rung = { traits: traits.slice(0, this.#most), by, isCut: traits.length > this.#most };
      try {
        const found = await this.#site.search(league, buildSearch(item, { ...rung, isToday, isLight: true }), { signal, isExtra });
        return found && { ...found, rung };
      } catch (error) {
        if (!(error instanceof TooComplexError) || !rung.traits.length) throw error;
        // Every refused search counts as well, so the next ones start with what is left.
        this.#most = rung.traits.length - 1;
      }
    }
  }

  /** Ten offers of a search result, each with its item to "read", and how that compares with the player's. */
  async #read(found, item, how, { part, signal }) {
    const offers = await this.#site.offers(found, { part, signal });
    return offers.map((offer) => {
      const read = readOffered(offer, item, this.#lexicon);
      const match = how.match(read);
      return { ...offer, read, match, isAsGood: match !== null && match >= how.least, isClose: match !== null && match >= how.goal - CLOSE };
    });
  }

  /**
   * The cheapest offers of a search result, and which of them say what the item is worth:
   *   { offers, comparable, isLeast }
   * That's the ones that are about as good, as a buyer would take them instead. If there are none,
   * it's the ones that come closest to it, and the item is worth more than those ("isLeast").
   */
  async #cheapestOf(found, item, how, signal) {
    const offers = [];
    let comparable = [];
    for (let part = 0; part < REQUESTS && comparable.length < ENOUGH; part++) {
      const more = await this.#read(found, item, how, { part, signal });
      if (!more.length) break;
      offers.push(...more);
      comparable = offers.filter(({ isAsGood }) => isAsGood);
    }
    const isLeast = offers.length > 0 && comparable.length === 0;
    if (isLeast) comparable = offers.toSorted((a, b) => b.match - a.match).slice(0, ENOUGH);
    return { offers, comparable, isLeast };
  }

  /**
   * What to compare an item by, and the searches for it.
   *   { kind, traits, ladder, first, match, goal, least, trust }
   *   ladder  [{ traits, by }] for buildSearch(). Each finds fewer offers than the one before, but
   *           more similar ones
   *   first   the one to begin with
   *   match   says how an offer compares. "goal" is what it says of the item itself, and "least" what
   *           it must say of an offer that is about as good
   *   trust   how reliable a value from enough of them is. On the made-up markets, half of those with
   *           "high" trust were less than 1.4 times too high or too low, against 1.8 times with
   *           "medium" and 2.3 times with "low" trust
   */
  #compareBy(item, known) {
    if (isRolled(item)) {
      const findTotal = (text) => this.#lexicon.findTotal(text);
      const traits = traitsOf(item, findTotal);
      const wanted = traits.filter(({ weight }) => weight > 0);
      const key = wanted.filter(({ weight }) => weight >= 1).length || 1;
      const half = (a, b) => Math.ceil((a + b) / 2);
      const steps = [[half(0, key), 'wide'], [key, 'wide'], [key, 'close'], [key, 'near'], [half(key, wanted.length), 'near'], [wanted.length, 'near']];
      const rungs = steps.filter(([count, by], i) => i === 0 || count > steps[i - 1][0] || by !== steps[i - 1][1]).map(([count, by]) => ({ traits: wanted.slice(0, count), by }));
      // Without anything that buyers want, it is worth as much as any other of its kind.
      const ladder = wanted.length ? rungs : [{ traits: [], by: 'any' }];
      return { kind: 'similar', traits, ladder, first: Math.max(ladder.findIndex(({ by }) => by === 'close'), 0), match: (offer) => compare(traits, offer, findTotal), goal: 1, least: leastOf(item), trust: item.unread.length ? 'low' : 'medium' };
    }
    const rolls = item.rarity === 'unique' ? (known[0]?.rolls ?? []) : [];
    const ranges = rangesOf(rolls, this.#lexicon);
    const traits = rollsOf(item, ranges);
    if (traits.length) {
      const match = (offer) => average(rollsOf(offer, ranges).map(({ place }) => place));
      const ladder = [{ traits: [], by: 'any' }, ...['wide', 'close', 'near'].map((by) => ({ traits, by }))];
      return { kind: 'rolls', traits, ladder, first: 2, match, goal: match(item), least: match(item) - CLOSE, trust: traits.length < rolls.length ? 'medium' : 'high' };
    }
    // Waystones have modifiers too, but few buyers look at them.
    const isAlike = !rolls.length && !['magic', 'rare'].includes(item.rarity);
    return { kind: 'same', traits, ladder: [{ traits, by: 'any' }], first: 0, match: () => 1, goal: 1, least: 1, trust: isAlike ? 'high' : 'medium' };
  }

  /** Whether somebody buys the item for this value, as the panel shows it. */
  #demandFor({ price }, offers, dataset) {
    const demand = demandAt(price, offers, (currency) => this.#worth(currency, dataset));
    return { ...demand, proof: demand.proof && this.#describe(demand.proof, dataset) };
  }

  /** An offer as the panel shows it, with the name and picture of its currency. */
  #describe({ amount, currency, listedAt, match, isAsGood }, dataset) {
    const ref = dataset?.refs.find(({ id }) => id === currency);
    const name = this.#currencies[currency] ?? currency;
    const picture = ref?.icon ?? (dataset && findItem(dataset.items, { name })?.icon) ?? null;
    // Most have short names that everyone uses, and the site's ids are the same: "annul", "regal".
    const isShort = /^[a-z]{1,9}$/.test(currency);
    return { amount, name: ref?.short ?? (isShort ? currency : name), picture, listedAt, match, isAsGood };
  }

  /** Offers with all there is to say about them, cheapest first, as far as the prices can be compared. */
  #list(offers, item, { traits }, { league, dataset }) {
    // What stands in the description of a gem is the same on all of them.
    const ownMods = item.rarity === 'gem' ? [] : item.mods;
    const own = sumUp(ownMods);
    const ownTotals = traits.filter(({ strongest }) => strongest);
    return offers.map((offer) => {
      const { id, seller, name, type, gemLevel, itemLevel, isCorrupted, properties, read } = offer;
      // The same modifier can come from the base and be rolled as well.
      const theirs = sumUp(read.mods);
      const mods = offer.mods.map(({ text, tiers: numbers }) => {
        const known = this.#lexicon.findStat(text);
        const of = known ? this.#tiers.count(known.text, { type: offer.base, category: item.category }) : 0;
        const tiers = numbers.map((number) => ({ best: number, worst: number, of, isSure: true }));
        const mine = (known?.isExact && own.get(known.text)) || null;
        if (!mine) return { text, tiers, mine };
        // Without a number, having it is all there is.
        const difference = mine.length ? average(theirs.get(known.text)) - average(mine) : 0;
        return { text, tiers, mine, difference: traitOf({ ...known, source: 'explicit' }).isWorse ? -difference : difference };
      });
      // Single modifiers can be compared at a glance, but not what several add up to.
      const theirTotals = ownTotals.length > 0 && this.#totalsOf(read);
      const totals = ownTotals.flatMap(({ name: total, value: mine, inWords, isSum }) => {
        const twin = theirTotals.get(total);
        const value = twin?.value ?? 0;
        return isSum || twin?.isSum ? { text: inWords(value), mine: [mine], difference: value - mine } : [];
      });
      const missing = ownMods.filter((mod) => !theirs.has(mod.text)).map((mod) => traitOf(mod)).map(({ inWords, value }) => inWords(value));
      const rate = this.#worth(offer.currency, dataset);
      return { ...this.#describe(offer, dataset), id, page: this.#pageOf(offer, item, league), inBase: rate && rate * offer.amount, seller, title: name, type, level: gemLevel ?? itemLevel, isCorrupted, properties, totals, mods, missing };
    });
  }

  /** Where the player's browser shows this one offer, or null if the site didn't say whose it is. */
  #pageOf(offer, item, league) {
    if (!offer.account) return null;
    const stats = offer.stats.filter((id) => this.#lexicon.hasStat(id));
    return pageFor(this.#base, league, stats.length, (count) => buildForOffer({ ...offer, stats: stats.slice(0, count) }, item));
  }

  /** One unit of a currency in the unit of all exchange prices, or null if nobody trades it. */
  #worth(id, dataset) {
    const own = dataset?.refs.find((ref) => ref.id === id);
    if (own) return own.inBase;
    return (dataset && findItem(dataset.items, { name: this.#currencies[id] ?? id })?.price) ?? null;
  }
}

/** The numbers of all modifiers by their text, added up if two have the same. */
function sumUp(mods) {
  const sums = new Map();
  for (const { text, values } of mods) sums.set(text, values.map((value, i) => value + (sums.get(text)?.[i] ?? 0)));
  return sums;
}

/** How many steps to go when there are too many offers. Each finds very roughly an eighth of the one before. */
const stepsFor = (total) => Math.max(1, Math.round(Math.log(total / GOAL) / Math.log(8)));

/** poe2scout's entries for a unique. An unidentified one can be several, the dearest first. */
function knownAbout({ rarity, name, type, candidates }, dataset) {
  if (rarity !== 'unique') return [];
  const names = new Set((candidates ?? [name]).map(fold));
  const found = (dataset?.uniques?.items ?? []).filter((unique) => names.has(fold(unique.name)));
  // Some exist on several bases, with an entry for each.
  const isOther = (unique) => unique.type !== type && found.some((other) => other.name === unique.name && other.type === type);
  return found.filter((unique) => !isOther(unique)).sort((a, b) => b.price - a.price);
}
