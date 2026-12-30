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
import { Tiers } from './tiers.js';
import { compare, hasAll, isRolled, isWithin, rangesOf, rollsOf, traitOf, traitsOf, wordsOf } from './traits.js';

// How many offers the panel shows.
const SHOWN = 6;
// One or two offers that match say little about the price, as they are mostly still there because they
// cost too much. Then the app also looks at what others cost that come close.
const ENOUGH = 3;
// With plenty that match, there is room to ask for more. Of so many, the cheapest quarter still comes
// with the first request.
const PLENTY = 40;
const GOAL = 12;
// The site allows only a few searches in ten seconds, and the player isn't the only one who waits.
const SEARCHES = 3;
// How often the app asks for the next ten offers of a search, and of one where it has to find out
// itself which of them match.
const REQUESTS = 2;
const REQUESTS_TO_SORT = 5;
// More traits than this are hard to find together, even when each is only nearly as good.
const EASY = 3;
// How long the app keeps to what the site found too complex. The site takes less from visitors who
// aren't signed in, and less while it is busy, so that changes. Trying again costs up to five searches.
const FORGET = 15 * 60_000;
const NOTHING_REFUSED = { withTotals: Infinity, light: Infinity, bare: Infinity };
// With only one of several traits that carry the price, the cheapest offers are far worse than the
// item, and typically cost a fifth of what it is worth.
const LEAST = 2;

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
   *   { demand, fresh }  what demandAt() says about that value, with "proof" like one of the "offers",
   *                      and how many of the total were listed since yesterday, if that is known
   *   { offers, sample } up to six as [{ amount, name, picture, listedAt, match, isMatch }]. "match" is
   *                      the average place of a unique's rolls, or how much a similar item has at least
   *                      of everything that counts on this one, see compare(). "sample" says which
   *                      offers these are: "all" that match, the cheapest of them listed "today", the
   *                      "cheapest" of any age, or the "closest" if hardly any match
   *   { found }          all of these offers the app has seen, cheapest first, or the closest first if
   *                      hardly any match. There is more about each: { id, page, inBase, seller, title,
   *                      type, level, isCorrupted, properties, totals, mods, missing }. "page" is the address
   *                      of a search that finds only this offer, "mods" are [{ text, tiers, mine,
   *                      difference }] with the numbers that the player's item has for the same, or
   *                      null if it has none of that. "totals" are such sums of several modifiers as
   *                      the price hangs on, and "missing" is what only the player's item has
   *   { isShort }        something was left out because the site allows only so many searches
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
      const show = ({ rung, total, isAbout, isPartial, looked, matches, cheap, closest: others }) => {
        const own = priceOf(matches, total);
        const closest = priceOf(others.slice(0, ENOUGH), ENOUGH);
        const price = own && closest ? between(own, closest) : own?.price;
        const value = own && { ...own, price, count: cheap ?? own.count, isMost: total < ENOUGH && !closest && !isAbout, trust: isPartial ? 'low' : how.trust(total) };
        advance({ ...aim(rung), total, isAbout, looked, value, closest, isPartial, demand: value && this.#demandFor(value, matches, dataset) });
      };

      // Up the ladder until there are a few dozen at most. If hardly any match, down it to those that
      // come close.
      let best = null;
      let isShort = false;
      let [tooMany, at, tooFew] = [-1, first, ladder.length];
      for (let n = 0; n < SEARCHES && tooFew - tooMany > 1; n++) {
        if (best) show(best); // the next search may have to wait for its turn
        const found = await search(ladder[at], { isExtra: n > 0 });
        isShort = !found;
        if (isShort) break;
        const isLoose = at < first;
        const seen = await this.#look(found, item, how, { isLoose, signal });
        if (isLoose) best = together(best, seen);
        else if (!best || seen.total >= ENOUGH) best = seen;
        if (seen.isPartial) break; // asking for less only finds more that are worse
        if (seen.total > PLENTY) [tooMany, at] = [at, Math.min(at + stepsFor(seen.total), tooFew - 1)];
        else if (isLoose || best === seen ? best.total + best.closest.length < ENOUGH : true) [tooFew, at] = [at, at - 1];
        else break;
      }
      show(best);

      const { total, isAbout, matches, closest, form } = best;
      const isAll = total <= SHOWN && !isAbout;
      // If the site takes only so little, it won't take the age as well.
      const recent = total <= SHOWN || isShort || form.isBare ? undefined : await this.#searchToday(item, best, { league, signal });
      const today = recent ? await this.#look(recent, item, how, { isBrief: true, signal }) : null;
      let [sample, offers] = isAll ? ['all', matches] : today?.matches.length ? ['today', today.matches] : ['cheapest', matches];
      if (closest.length) [sample, offers] = ['closest', [...matches, ...closest]];
      advance({
        isSearching: false,
        isShort: isShort || recent === null,
        fresh: isAll ? matches.filter(({ listedAt }) => Date.now() - listedAt < DAY).length : today?.isAbout ? undefined : today?.total,
        sample,
        offers: offers.slice(0, SHOWN).map((offer) => this.#describe(offer, dataset)),
        found: this.#list([...matches, ...closest], item, how, { league, dataset }),
      });
    } catch (error) {
      if (signal?.aborted || !(error instanceof TradeError)) throw error;
      advance({ isSearching: false, problem: error.message, isRefused: error instanceof RefusedError });
    }
  }

  /** Call when the player has signed in or out, as the site then takes more or less. */
  forgetLimits() {
    this.#forgetAt = 0;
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
    if (this.now() >= this.#forgetAt) this.#refused = NOTHING_REFUSED;
    const all = traits.length;
    const fewest = least ?? all;
    const totals = traits.filter(({ strongest }) => strongest).length;
    const forms = [
      ...(totals ? [{ kind: 'withTotals', size: totals, count: all, isLight: false, isBare: false }] : []),
      { kind: 'light', size: all, count: all, isLight: totals > 0, isBare: false },
      ...[...new Set([all, Math.max(Math.ceil(all / 2), fewest), fewest])].map((count) => ({ kind: 'bare', size: count, count, isLight: totals > 0, isBare: true })),
    ];
    const before = this.#refused;
    for (const { kind, size, ...form } of forms) {
      // Every refused search counts towards the few that the site allows, and it will hardly change
      // its mind so soon.
      if (size >= this.#refused[kind]) continue;
      try {
        const found = await this.#site.search(league, build(form), options);
        if (this.#refused !== before) this.#site.log(`trade site: takes ${form.count} of ${all} modifiers${form.isBare ? ' and nothing else' : ''}, complexity ${found?.complexity}`);
        return found && { ...found, form };
      } catch (error) {
        if (!(error instanceof TooComplexError)) throw error;
        if (this.#refused === NOTHING_REFUSED) this.#forgetAt = this.now() + FORGET;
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
   * The same search as before, but only for offers of the last day.
   * @returns what #search() does, null if there is no room for it, or undefined if the age makes the
   *          search too complex
   */
  async #searchToday(item, { rung, form, unchecked }, { league, signal }) {
    try {
      const found = await this.#site.search(league, buildRung(item, rung, { ...form, isToday: true }), { signal, isExtra: true });
      return found && { ...found, rung, form, unchecked };
    } catch (error) {
      if (!(error instanceof TooComplexError)) throw error;
    }
  }

  /**
   * Ten offers of a search result, each with its item to "read", and how that compares with the
   * player's.
   * @param traits  what to compare it by
   */
  async #read(found, item, how, { traits, part, signal }) {
    const offers = await this.#site.offers(found, { part, signal });
    return offers.map((offer) => {
      const read = readOffered(offer, item, this.#lexicon);
      return { ...offer, read, match: how.match(read, traits), isMatch: how.isMatch(read, traits) };
    });
  }

  /**
   * What a search result says about the item.
   * @param isLoose  whether the search asked for less than a match has
   * @param isBrief  whether the ten cheapest will do
   * @returns { rung, form, unchecked, matches, total, closest, cheap, looked, isAbout, isPartial }:
   *          offers that match, the cheapest first, and how many there are. If these are only one or
   *          two, or none, "closest" has the others, the closest first. "cheap" says how many count for
   *          the price, if that's more than the app looked at. If it had to find out itself which ones
   *          match, "looked" says of how many, and "isAbout" that there are more, so that the total is
   *          only a guess. The first three are those of the search, and "isPartial" is as in run()
   */
  async #look(found, item, how, { isLoose = false, isBrief = false, signal }) {
    const { rung, form, unchecked } = found;
    const read = (part) => this.#read(found, item, how, { traits: rung.traits, part, signal });
    if (!isLoose && !unchecked.length && !form.isBare) {
      const cheap = Math.min(howManyCheap(found.total, how.kind === 'same'), found.ids.length);
      // Ten each from the start, the middle and the end stand for all of them.
      const parts = isBrief || cheap <= PER_REQUEST ? [0] : [0, (cheap - 1) / 2, cheap - 1].map((at) => Math.floor(at / PER_REQUEST));
      const matches = [];
      for (const part of new Set(parts)) matches.push(...(await read(part)));
      return { rung, form, unchecked, matches, total: found.total, closest: [], cheap: cheap > matches.length ? cheap : undefined };
    }

    const offers = [];
    const isRight = form.isBare ? isWanted(item) : () => true;
    let looked = 0;
    let seen = { matches: [], total: 0, isAbout: false };
    for (let part = 0; part < (isBrief ? 1 : isLoose ? REQUESTS : REQUESTS_TO_SORT); part++) {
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
