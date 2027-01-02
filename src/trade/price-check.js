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
// estimates the price from them. An offer matches the item if it has at least 90% of everything that
// carries the price, as in the price check of Exiled Exchange 2. If there is no such offer, there is
// no price either, only the ones that come closest. The numbers below come from trying it on made-up
// markets, in which the true value of every item is known.

import { findItem, fold } from '../shared/pricing.js';
import { DAY, MANY, average, between, demandAt, estimate, howManyCheap } from './estimate.js';
import { canChooseBase, describeFilters, filtersOf, firstEdits } from './filters.js';
import { readItem, readOffered } from './item.js';
import { Lexicon, namesIn } from './lexicon.js';
import { pageFor } from './page.js';
import { buildEdited, buildForOffer, buildSearch, isWanted } from './search.js';
import { PER_REQUEST, TooComplexError, TradeError } from './site.js';
import { Tiers, roomOn } from './tiers.js';
import { compare, hasAll, isRolled, isWithin, rangesOf, rollsOf, traitOf, traitsOf, wordsOf } from './traits.js';
import { around, differenceOf, directionOf, optionsFor, placeIn, withChanges } from './what-if.js';

// So many of the player's own search are enough, if the app has to sort out itself which ones match.
const SHOWN = 6;
// One or two offers that match say little about the price, as they are mostly still there because they
// cost too much. Then the app also looks at what others cost that come close.
const ENOUGH = 3;
// With plenty that match, there is room to ask for more. Of so many, the cheapest quarter still comes
// with the first request.
const PLENTY = 40;
const GOAL = 12;
// The site allows only a few searches in ten seconds and 30 in five minutes, and the player wants to
// look at more than one item. So most items have to do with one, as in Exiled Exchange 2. What the
// others may use up of every limit depends on what they are good for.
const SEARCHES = 3;
const TO_FIND_ANY = 0.75;
const TO_BE_EXACT = 0.5;
// How often the app asks for the next ten offers of a search, and of one where it has to find out
// itself which of them match.
const REQUESTS = 2;
const REQUESTS_TO_SORT = 5;
// With up to so many, the panel lists all.
const ALL = 30;
// How much of the limits on these requests all but the first ten may use up.
const TO_LIST_MORE = 0.6;
// More traits than this are hard to find together, even when each is only nearly as good.
const EASY = 3;
// How long the app keeps to what the site found too complex. The site takes less from visitors who
// aren't signed in, and less while it is busy, so that changes. After that, each check tries the next
// bigger one, until the site refuses again.
const FORGET = 15 * 60_000;
const NOTHING_REFUSED = { withTotals: Infinity, light: Infinity, bare: Infinity };
// With only one of several traits that carry the price, the cheapest offers are far worse than the
// item, and typically cost a fifth of what it is worth.
const LEAST = 2;
// How many offers it takes to see what a single modifier adds, and how many times as many each looser
// search finds than the one before.
const WIDE = 400;
const GROWTH = [1.7, 2.5, 5];

/** The site finds even the smallest search that makes sense too complex. */
class RefusedError extends TooComplexError {}

export class PriceCheck {
  #lexicon;
  #tiers;
  #currencies;
  #site;
  #base;
  #learnedFrom = null;
  // How much the trade site found too complex: that many of its totals, that many traits without
  // totals, and that many in a bare search, see search.js.
  #refused = NOTHING_REFUSED;
  #forgetAt = 0;

  /**
   * @param names  the content of assets/names.json
   * @param tiers  the content of assets/tiers.json
   * @param site   a TradeSite
   * @param base   the trade site's address
   */
  constructor({ names, tiers, site, base, now = Date.now }) {
    this.now = now;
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
    return item && this.#withTiers(item);
  }

  #withTiers(item) {
    for (const [mod, tiers] of this.#tiers.of(item)) mod.tiers = tiers;
    return item;
  }

  /**
   * @param item           from identify()
   * @param offersInPanel  the player's choice whether the app may search the trade site itself
   * @param onStep         called with everything known so far, whenever there is more:
   *   { traded }         the exchange's entry, for what is sold there. That's all, or:
   *   { kind }           how good a comparison there is: the "same" item, the same with other
   *                      "rolls", or only a "similar" one
   *   { traits }         what makes it differ from others, the most important first: [{ words, weight,
   *                      least, place }]. "weight" is explained in traits.js. "least" is what a similar
   *                      item must have of it to match, and "place" is for uniques: 0 for the worst roll
   *                      to 1 for the best
   *   { mods }           what the item rolled, in the order of the tooltip: [{ words, tiers, trait }].
   *                      "trait" is the place of the first trait it belongs to, or -1
   *   { basis }          what the search asks for: { by, count }, the first so many of the traits,
   *                      and "near", "close" or "wide" to their values. "any" means whatever the rolls.
   *                      If hardly any match, this is the search that found the closest ones
   *   { seen }           poe2scout's prices for the unique, or for all that it can be
   *   { page }           address of a search for the browser, with the same traits
   *   { search }         the same search for the player to change: { filters, edits, canChooseBase },
   *                      see filters.js
   *   { isSearching }    whether there is more to come
   *   { total, value }   number of offers that match, and what estimate() makes of them. "isMost" is
   *                      set if there is nothing else to go by than one or two offers. The item can then
   *                      be worth much less, but hardly more. "trust" says how reliable the value is:
   *                      "high", "medium" or "low". All of it may still change
   *   { looked, isAbout } if the site took only a simpler search, of how many offers the app found out
   *                      itself whether they match, and whether there are more, so that the total is
   *                      only a guess
   *   { isPartial }      the site didn't even take all of the traits. The better matches are then among
   *                      the offers that the app hasn't looked at. On made-up markets, half of the items
   *                      were worth 1.6 times the value or more
   *   { closest }        if hardly any match, what those cost that come closest: { low, high, count }.
   *                      The price of the value is between() the two
   *   { demand, fresh }  what demandAt() says about that value, with "proof" as { amount, name, picture,
   *                      listedAt }, and how many of the total were listed since yesterday, if the app
   *                      has seen them all
   *   { found }          the offers that the app has seen, cheapest first, or the closest first if hardly
   *                      any match: [{ id, amount, name, picture, inBase, listedAt, match, isMatch, page,
   *                      seller, title, type, level, isCorrupted, properties, totals, mods, missing }].
   *                      "match" is the average place of a unique's rolls, or how much a similar item has
   *                      at least of everything that counts on this one, see compare(). "page" is the
   *                      address of a search that finds only this offer, "mods" are [{ text, tiers, mine,
   *                      difference }] with the numbers that the player's item has for the same, or
   *                      null if it has none of that. "totals" are such sums of several modifiers as
   *                      the price hangs on, and "missing" is what only the player's item has
   *   { isShort }        the value could be more exact, but the site allows only so many searches
   *   { problem, isRefused }  why the trade site gave no answer, and whether that is because it takes
   *                      hardly any searches right now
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
      traits: traits.map(({ inWords, value, weight, limits, place = null }) => ({ words: inWords(value), weight, place, least: kind === 'similar' ? inWords(limits.near) : null })),
      mods: item.mods.filter(({ source }) => source === 'explicit').map((mod) => ({ words: wordsOf(mod), tiers: mod.tiers ?? [], trait: traits.findIndex(({ parts }) => parts?.includes(mod)) })),
      seen: known.filter(({ price }) => price),
      isSearching: offersInPanel,
      ...aim(ladder[offersInPanel ? first : blind]),
    };
    const advance = (more) => onStep((step = { ...step, ...more }));
    advance();
    if (!offersInPanel) return;

    try {
      const search = (rung, options) => this.#search(item, rung, how, { league, signal, ...options });
      const priceOf = (offers, total) => estimate(offers, total, (currency) => this.#worth(currency, dataset), kind === 'same');
      const show = (more, { rung, total, isAbout, isPartial, looked, matches, cheap, closest: others }) => {
        const own = priceOf(matches, total);
        const closest = priceOf(others.slice(0, ENOUGH), ENOUGH);
        const price = own && closest ? between(own, closest) : own?.price;
        const value = own && { ...own, price, count: cheap ?? own.count, isMost: total < ENOUGH && !closest && !isAbout, trust: isPartial ? 'low' : how.trust(total) };
        const fresh = !isAbout && matches.length >= total ? matches.filter(({ listedAt }) => this.now() - listedAt < DAY).length : undefined;
        const found = this.#list([...matches, ...others], item, how, { league, dataset });
        advance({ ...aim(rung), total, isAbout, looked, value, closest, isPartial, demand: value && this.#demandFor(value, matches, dataset), fresh, found, ...more });
      };

      // Up the ladder until there are a few dozen at most. If hardly any match, down it to those that
      // come close.
      let best = null;
      let isShort = false;
      let [tooMany, at, tooFew] = [-1, first, ladder.length];
      for (let n = 0; n < SEARCHES && tooFew - tooMany > 1; n++) {
        if (best) show({}, best);
        const isLoose = at < first;
        const found = await search(ladder[at], { share: n === 0 ? 1 : isLoose ? TO_FIND_ANY : TO_BE_EXACT });
        isShort = !found;
        if (isShort) break;
        const seen = await this.#look(found, item, how, { isLoose, signal });
        if (isLoose) best = together(best, seen);
        else if (!best || seen.total >= ENOUGH) best = seen;
        if (seen.isPartial) break; // asking for less only finds more that are worse
        if (seen.total > PLENTY) [tooMany, at] = [at, Math.min(at + stepsFor(seen.total), tooFew - 1)];
        else if (isLoose || best === seen ? best.total + best.closest.length < ENOUGH : true) [tooFew, at] = [at, at - 1];
        else break;
      }
      show({ isSearching: false, isShort }, best);
    } catch (error) {
      if (signal?.aborted || !(error instanceof TradeError)) throw error;
      advance({ isSearching: false, problem: error.message, isRefused: error instanceof RefusedError });
    }
  }

  /** What the player can try out on an item, see optionsFor() in what-if.js. Null if it can't be changed like that. */
  optionsFor(item) {
    if (!isRolled(item)) return null;
    const possible = this.#tiers.possible(item);
    if (!possible.length) return null;
    return optionsFor(item, { possible, room: roomOn({ ...item, rarity: 'rare' }), change: (changes) => this.#change(item, changes), findTotal: (text) => this.#lexicon.findTotal(text) });
  }

  /** An item with other modifiers, see what-if.js. */
  #change(item, changes) {
    return withChanges(item, changes, this.#known);
  }

  #known = { familyOf: (id) => this.#tiers.family(id), statOf: (text, values) => this.#lexicon.statOf(text, values) };

  /**
   * What an item would be worth with other modifiers.
   *
   * Two separate prices would be no help here: each of them is off by more than what most modifiers
   * add. So this looks at a wider market than the price check does, with a few hundred offers, and asks
   * there for the modifier and without it. What the one costs more than the other is its worth. On
   * made-up markets, that was typically off by a tenth. Of three modifiers to choose from, the one that
   * looked best was worth 92% of the one that really was, and a random one 68%.
   * @param alternatives  [{ id, changes }], see what-if.js
   * @param onStep        called with everything known so far, whenever there is more:
   *   { value }    of the item as it is, as from run(), or null if nothing like it is on sale
   *   { results }  for each alternative in the same order:
   *     { id, isSearching }  whether there is more to come
   *     { gain }     how many times the value it would have. Null if too little is on sale to tell
   *     { price }    the value times that, if there is one
   *     { isRough }  whether only a few offers say so
   *     { problem }  why the trade site gave no answer
   */
  async compare(item, alternatives, { league, dataset, signal, onStep }) {
    const options = { league, dataset, signal };
    const results = alternatives.map(({ id }) => ({ id, isSearching: true }));
    let value;
    const show = () => onStep({ value, results: results.map((result) => ({ ...result, price: value && result.gain ? value.price * result.gain : null })) });
    show();

    // The player has just looked at it, so the site hardly has to be asked again.
    let own;
    await this.run(item, { ...options, offersInPanel: true, onStep: (step) => (own = step) });
    value = own.value ?? null;
    show();
    const market = own.problem ? null : this.#marketFor(item, own, options);
    await Promise.all(
      alternatives.map(async ({ changes }, i) => {
        let result = { problem: own.problem };
        try {
          if (market) result = await this.#gainFrom(item, this.#change(item, changes), market, options);
        } catch (error) {
          if (signal?.aborted || !(error instanceof TradeError)) throw error;
          result = { problem: error.message };
        }
        // Who wants the item as it is would take a better one as well, whatever the offers say.
        const limit = { 1: Math.max, [-1]: Math.min }[directionOf(item, changes, this.#known)];
        results[i] = { ...results[i], ...result, ...(limit && result.gain && { gain: limit(result.gain, 1) }), isSearching: false };
        show();
      }),
    );
  }

  /**
   * Where to look for what a modifier adds: among offers that have some of what carries the price of
   * the item, and are enough to compare.
   * @param own  what run() says about the item
   * @returns { rungs, findStart } with a list of { traits, by }, each of which finds more than the one
   *          before, and a function that finds out where to start in it. That takes a search, but only
   *          the first time
   */
  #marketFor(item, own, { league, signal }) {
    const wanted = this.#wantedOn(item);
    const key = wanted.filter(({ weight }) => weight >= 1).length || Math.min(wanted.length, 1);
    const rungs = [
      ...(key ? ['near', 'close', 'wide'] : []).map((by) => ({ traits: wanted.slice(0, key), by })),
      ...Array.from({ length: Math.max(key, 1) }, (_, n) => ({ traits: wanted.slice(0, Math.max(key - 1 - n, 0)), by: 'wide' })),
    ];
    const stepsTo = (total, from) => {
      let at = from;
      for (let expected = Math.max(total, 1 / 2); expected < WIDE && at < rungs.length - 1; at++) expected *= GROWTH[at] ?? GROWTH.at(-1);
      return at;
    };
    const find = async () => {
      // With more than enough offers, the price check has gone on to a narrower search.
      const at = stepsTo(own.basis.count > key ? PLENTY * 2 : own.total, 0);
      const { traits, by } = rungs[at];
      const { total } = await this.#ask(league, (form) => buildSearch(item, { ...form, traits, by }), traits, { signal });
      return total * 4 < WIDE ? Math.min(Math.max(stepsTo(total, at), at + 1), rungs.length - 1) : at;
    };
    let start;
    return { rungs, findStart: () => (start ??= find()) };
  }

  #wantedOn(item) {
    return traitsOf(item, (text) => this.#lexicon.findTotal(text)).filter(({ weight }) => weight > 0);
  }

  /**
   * How many times as much buyers pay for an item after some changes.
   * @param market  from #marketFor()
   * @returns { gain, isRough } as in compare()
   */
  async #gainFrom(item, changed, { rungs, findStart }, { league, dataset, signal }) {
    const { names, before, after } = differenceOf(this.#wantedOn(item), this.#wantedOn(changed));
    // Nobody pays for what is different.
    if (!names.size) return { gain: 1, isRough: false };

    for (let at = await findStart(); ; at++) {
      const { traits, by } = rungs[at];
      const kept = traits.filter(({ name }) => !names.has(name));
      const build = (one, { all, single }) => (form) => buildSearch(one, { ...form, traits: [...(form.isLight ? single : all), ...kept], by });
      const sides = { old: { traits: before.all, build: build(item, before) }, now: { traits: after.all, build: build(changed, after) } };
      // Both have to be asked in the same way, or the two aren't comparable. So the one that is more
      // work for the site goes first, and shows how much it takes.
      const [more, less] = before.all.length > after.all.length ? ['old', 'now'] : ['now', 'old'];
      const first = await this.#ask(league, sides[more].build, [...sides[more].traits, ...kept], { signal });
      const second = await this.#site.search(league, sides[less].build(first.form), { signal });
      const { old, now } = { [more]: first, [less]: second };
      const least = Math.min(old.total, now.total);
      if (least < ENOUGH && at < rungs.length - 1) continue;
      if (!least) return { gain: null, isRough: true };
      const place = placeIn(old.total, now.total);
      const [was, is] = await Promise.all([old, now].map((found) => this.#priceAt(place, found, { dataset, signal })));
      return { gain: was && is ? is / was : null, isRough: least < MANY };
    }
  }

  /** What offers cost at some place of a search result, from 0 for the cheapest to 1. */
  async #priceAt(place, found, { dataset, signal }) {
    const at = Math.min(Math.max(place * (found.total + 1) - 1, 0), found.ids.length - 1);
    const from = Math.max(Math.min(Math.round(at) - PER_REQUEST / 2, found.ids.length - PER_REQUEST), 0);
    const offers = await this.#site.offers(found, { from, signal });
    return around(at - from, offers.map(({ amount, currency }) => amount * this.#worth(currency, dataset)).filter((price) => price > 0));
  }

  /** The address of a search for items like this one with some changes, see what-if.js. */
  pageWith(item, changes, { league, dataset }) {
    let page;
    this.run(this.#change(item, changes), { league, dataset, offersInPanel: false, onStep: (step) => (page = step.page) });
    return page;
  }

  /** Call when the player has signed in or out, as the site then takes more or less. */
  forgetLimits() {
    this.#refused = NOTHING_REFUSED;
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
   *   { isEdited, isSearching, total, value, demand, found, problem }
   *   { isLoose }  the site took only a simpler search, which "total" is for. "found" has those of the
   *                first "looked" offers that really have what was asked for
   */
  async searchEdited(item, edits, { league, dataset, signal, onStep }) {
    const filters = this.#filtersFor(item, dataset);
    const how = this.#compareBy(item, knownAbout(item, dataset));
    let step = { isEdited: true, isSearching: true, isLoose: false, looked: 0, isShort: false, total: undefined, value: null, demand: null, found: [], problem: undefined, isRefused: false };
    const advance = (more) => onStep((step = { ...step, ...more }));
    advance();
    try {
      const ticked = filters.filter((_, i) => edits.lines[i]?.isOn);
      const result = await this.#ask(league, (form) => buildEdited(item, filters, edits, form), ticked, { signal });
      const { isLight, isBare } = result.form;
      const isLoose = isLight || isBare;
      const isRight = isBare ? isWanted(item, { ...edits, isEdited: true }) : () => true;
      const wanted = ticked.filter(({ group }) => group !== 'item');
      const offers = [];
      let looked = 0;
      for (let part = 0; part < (isLoose ? REQUESTS_TO_SORT : REQUESTS) && !(isLoose && offers.length >= SHOWN); part++) {
        const more = await this.#read(result, item, how, { traits: wanted, part, signal });
        if (!more.length) break;
        looked += more.length;
        offers.push(...(isLoose ? more.filter((offer) => isRight(offer) && this.#hasTotals(offer.read, filters, edits)) : more));
        advance({ total: result.total, isLoose, looked, found: this.#list(offers, item, how, { league, dataset }) });
      }
      const matching = isLoose ? offers.length : result.total;
      const value = estimate(offers, matching, (currency) => this.#worth(currency, dataset), how.kind === 'same');
      // If older ones are left out, there is no telling whether any of them has been waiting.
      const demand = value && edits.listed === 'any' ? this.#demandFor(value, offers, dataset) : null;
      advance({ total: result.total, isLoose, isSearching: false, value: value && { ...value, isMost: matching < ENOUGH }, demand });
    } catch (error) {
      if (signal?.aborted || !(error instanceof TradeError)) throw error;
      advance({ isSearching: false, problem: error.message, isRefused: error instanceof RefusedError });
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
   * Searches for as much as the site takes: first with its totals, then without them, and then with a
   * bare search, see search.js.
   * @param build   makes the query for { count, isLight, isBare }, with the first so many of the traits
   * @param traits  what to ask for, the most important first
   * @param least   how many of them there have to be. Without it, all, as the player chose them
   * @returns what TradeSite.search() does, and "form" with what it was built for
   * @throws TooComplexError if the site refuses all of these
   */
  async #ask(league, build, traits, { least, ...options }) {
    const all = traits.length;
    const fewest = least ?? all;
    const totals = traits.filter(({ strongest }) => strongest).length;
    const forms = [
      ...(totals ? [{ kind: 'withTotals', size: totals, count: all, isLight: false, isBare: false }] : []),
      { kind: 'light', size: all, count: all, isLight: totals > 0, isBare: false },
      ...[...new Set([all, Math.max(Math.ceil(all / 2), fewest), fewest])].map((count) => ({ kind: 'bare', size: count, count, isLight: totals > 0, isBare: true })),
    ];
    const before = this.#refused;
    // Every refused search counts towards the few that the site allows, and it will hardly change its
    // mind so soon.
    const isRefused = ({ kind, size }) => size >= this.#refused[kind];
    let at = forms.findIndex((form) => !isRefused(form));
    if (at < 0) at = forms.length;
    if (at > 0 && this.now() >= this.#forgetAt) {
      at--;
      this.#refused = { ...this.#refused, [forms[at].kind]: Infinity };
    }
    for (; at < forms.length; at++) {
      const { kind, size, ...form } = forms[at];
      if (isRefused({ kind, size })) continue;
      try {
        const found = await this.#site.search(league, build(form), options);
        if (this.#refused !== before) this.#site.log(`trade site: takes ${form.count} of ${all} modifiers${form.isBare ? ' and nothing else' : ''}, complexity ${found?.complexity}`);
        return found && { ...found, form };
      } catch (error) {
        if (!(error instanceof TooComplexError)) throw error;
        this.#forgetAt = this.now() + FORGET;
        this.#refused = { ...this.#refused, [kind]: size };
      }
    }
    if (least === undefined && this.#refused.bare > 1) throw new TooComplexError(); // the player can ask for less
    const minutes = Math.ceil((this.#forgetAt - this.now()) / 60_000);
    throw new RefusedError(`At the moment, the trade site refuses even small searches. The app asks again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`} at the earliest.`);
  }

  /**
   * Searches for what a rung of the ladder asks for, or as much of it as the site allows.
   * @returns what #ask() does, the rung, and in "unchecked" those of its traits that the offers found
   *          may still lack
   */
  async #search(item, rung, { kind }, { league, ...options }) {
    const { traits } = rung;
    // The cheapest of a unique are still that unique, but the cheapest rings say nothing about this one.
    const least = kind === 'similar' ? Math.min(traits.length, LEAST) : 0;
    const found = await this.#ask(league, (form) => buildRung(item, rung, form), traits, { least, ...options });
    if (!found) return null;
    const { count, isLight } = found.form;
    return { ...found, rung, unchecked: traits.filter(({ strongest }, i) => i >= count || (isLight && strongest)) };
  }

  /**
   * Ten offers of a search result, each with its item to "read", and how that compares with the
   * player's.
   * @param traits  what to compare it by
   */
  async #read(found, item, how, { traits, part, signal, share }) {
    const offers = await this.#site.offers(found, { part, signal, share });
    return offers.map((offer) => {
      const read = readOffered(offer, item, this.#lexicon);
      return { ...offer, read, match: how.match(read, traits), isMatch: how.isMatch(read, traits) };
    });
  }

  /**
   * What a search result says about the item.
   * @param isLoose  whether the search asked for less than a match has
   * @returns { rung, form, unchecked, matches, total, closest, cheap, looked, isAbout, isPartial }:
   *          offers that match, the cheapest first, and how many there are. If these are only one or
   *          two, or none, "closest" has the others, the closest first. "cheap" says how many count for
   *          the price, if that's more than the app looked at. If it had to find out itself which ones
   *          match, "looked" says of how many, and "isAbout" that there are more, so that the total is
   *          only a guess. The first three are those of the search, and "isPartial" is as in run()
   */
  async #look(found, item, how, { isLoose = false, signal }) {
    const { rung, form, unchecked } = found;
    const read = (part, share) => this.#read(found, item, how, { traits: rung.traits, part, signal, share });
    if (!isLoose && !unchecked.length && !form.isBare) {
      const cheap = Math.min(howManyCheap(found.total, how.kind === 'same'), found.ids.length);
      // Ten each from the start, the middle and the end stand for all that count for the price.
      const last = Math.ceil(found.total / PER_REQUEST) - 1;
      const parts = found.total <= ALL ? [0, 1, 2].filter((part) => part <= last) : [0, (cheap - 1) / 2, cheap - 1].map((at) => Math.floor(at / PER_REQUEST));
      const matches = (await Promise.all([...new Set(parts)].map((part) => read(part, part > 0 && found.total <= ALL ? TO_LIST_MORE : 1)))).flat();
      return { rung, form, unchecked, matches, total: found.total, closest: [], cheap: cheap > matches.length ? cheap : undefined };
    }

    const offers = [];
    const isRight = form.isBare ? isWanted(item) : () => true;
    let looked = 0;
    let seen = { matches: [], total: 0, isAbout: false };
    for (let part = 0; part < (isLoose ? REQUESTS : REQUESTS_TO_SORT); part++) {
      const more = await read(part);
      if (!more.length) break;
      looked += more.length;
      offers.push(...more.filter(isRight));
      const matches = offers.filter((offer) => (isLoose ? offer.isMatch : how.has(offer.read, unchecked, rung.by)));
      const isAbout = !isLoose && found.total > (part + 1) * PER_REQUEST;
      const total = isAbout ? Math.round((found.total * matches.length) / looked) : matches.length;
      seen = { matches, total, isAbout };
      if (matches.length >= Math.max(howManyCheap(total), ENOUGH)) break;
    }
    // If the search left something out, the cheapest it finds aren't close to the item at all.
    const isPartial = form.count < rung.traits.length && (seen.isAbout || isLoose);
    const others = seen.total < ENOUGH && !isPartial ? offers.filter((offer) => !seen.matches.includes(offer)) : [];
    return { rung, form, unchecked, isPartial, ...seen, closest: others.sort((a, b) => b.match - a.match), looked };
  }

  /**
   * What to compare an item by, and the searches for it.
   *   { kind, traits, ladder, first, match, isMatch, has, trust }
   *   ladder   [{ traits, by }] for buildSearch(). Each finds fewer offers than the one before, but
   *            more similar ones
   *   first    the one to begin with. What it finds, and all after it, matches the item
   *   match    says how much of these traits an offer has
   *   isMatch  whether that's enough of each to match, and "has" whether it's as much as one of the
   *            rungs asks for
   *   trust    how reliable the value is that so many matches give, as a function of their number
   */
  #compareBy(item, known) {
    if (isRolled(item)) {
      const findTotal = (text) => this.#lexicon.findTotal(text);
      const traits = traitsOf(item, findTotal);
      const wanted = traits.filter(({ weight }) => weight > 0);
      const key = wanted.filter(({ weight }) => weight >= 1).length || 1;
      const steps = [[key, 'wide'], [key, 'close'], [key, 'near'], [Math.ceil((key + wanted.length) / 2), 'near'], [wanted.length, 'near']];
      const rungs = steps.filter(([count, by], i) => i === 0 || count > steps[i - 1][0] || by !== steps[i - 1][1]).map(([count, by]) => ({ traits: wanted.slice(0, count), by }));
      // Without anything that buyers want, it is worth as much as any other of its kind.
      const ladder = wanted.length ? rungs : [{ traits: [], by: 'any' }];
      const has = (offer, some, by) => hasAll(some, by, offer, findTotal);
      return {
        kind: 'similar',
        traits,
        ladder,
        first: Math.max(ladder.findIndex(({ by }) => by === 'near'), 0),
        match: (offer, some) => compare(some, offer, findTotal),
        isMatch: (offer, some) => has(offer, some, 'near'),
        has,
        trust: (total) => (item.unread.length || total < MANY ? 'low' : 'medium'),
      };
    }
    const rolls = item.rarity === 'unique' ? (known[0]?.rolls ?? []) : [];
    const ranges = rangesOf(rolls, this.#lexicon);
    const traits = rollsOf(item, ranges);
    if (traits.length) {
      const has = (offer, some, by) => {
        const theirs = new Map(rollsOf(offer, ranges).map(({ name, value }) => [name, value]));
        return some.every((trait) => isWithin(trait, by, theirs.get(trait.name)));
      };
      return {
        kind: 'rolls',
        traits,
        ladder: [{ traits: [], by: 'any' }, ...['wide', 'close', 'near'].map((by) => ({ traits, by }))],
        first: 2,
        match: (offer) => average(rollsOf(offer, ranges).map(({ place }) => place)),
        isMatch: (offer) => has(offer, traits, 'close'),
        has,
        trust: (total) => (traits.length < rolls.length || total < ENOUGH ? 'medium' : 'high'),
      };
    }
    // Waystones have modifiers too, but few buyers look at them.
    const isAlike = !rolls.length && !['magic', 'rare'].includes(item.rarity);
    return { kind: 'same', traits, ladder: [{ traits, by: 'any' }], first: 0, match: () => 1, isMatch: () => true, has: () => true, trust: () => (isAlike ? 'high' : 'medium') };
  }

  /** Whether somebody buys the item for this value, as the panel shows it. */
  #demandFor({ price }, offers, dataset) {
    const demand = demandAt(price, offers, (currency) => this.#worth(currency, dataset));
    return { ...demand, proof: demand.proof && this.#describe(demand.proof, dataset) };
  }

  /** An offer as the panel shows it, with the name and picture of its currency. */
  #describe({ amount, currency, listedAt, match, isMatch }, dataset) {
    const ref = dataset?.refs.find(({ id }) => id === currency);
    const name = this.#currencies[currency] ?? currency;
    const picture = ref?.icon ?? (dataset && findItem(dataset.items, { name })?.icon) ?? null;
    // Most have short names that everyone uses, and the site's ids are the same: "annul", "regal".
    const isShort = /^[a-z]{1,9}$/.test(currency);
    return { amount, name: ref?.short ?? (isShort ? currency : name), picture, listedAt, match, isMatch };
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

/** The query for a rung of the ladder, with "form" as in PriceCheck's #ask(). */
const buildRung = (item, { traits, by }, { count, ...form }) => buildSearch(item, { traits: traits.slice(0, count), by, ...form });

/** What a looser search adds if hardly any offer matches. */
function together(before, { rung, matches, closest }) {
  const known = new Set(before.matches.map(({ id }) => id));
  const isNew = ({ id }) => !known.has(id);
  const all = [...before.matches, ...matches.filter(isNew)];
  const others = closest.some(isNew) ? closest.filter(isNew) : before.closest;
  return { ...before, rung, matches: all, total: Math.max(before.total, all.length), closest: all.length < ENOUGH ? others : [] };
}

/** The numbers of all modifiers by their text, added up if two have the same. */
function sumUp(mods) {
  const sums = new Map();
  for (const { text, values } of mods) sums.set(text, values.map((value, i) => value + (sums.get(text)?.[i] ?? 0)));
  return sums;
}

/** How many steps to go up the ladder with so many. Each finds very roughly an eighth of the one before. */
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
