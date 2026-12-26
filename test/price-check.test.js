import assert from 'node:assert/strict';
import test from 'node:test';
import { demandAt, estimate, formatAge } from '../src/trade/estimate.js';
import { PriceCheck } from '../src/trade/price-check.js';
import { TradeSite } from '../src/trade/site.js';
import * as items from './items.js';
import { startMockTrade, textOf } from './mock-trade.js';

const LEAGUE = 'Test League';
const DATASET = {
  refs: [
    { id: 'exalted', short: 'ex', icon: 'ex.png', inBase: 1 },
    { id: 'divine', short: 'div', icon: 'div.png', inBase: 300 },
    { id: 'chaos', short: 'chaos', icon: 'chaos.png', inBase: 7 },
  ],
  items: [
    { key: 'gcp', name: "Gemcutter's Prism", price: 2.5 },
    { key: 'annul', name: 'Orb of Annulment', icon: 'annul.png', price: 12 },
  ],
  uniques: {
    items: [
      { name: 'Andvarius', type: 'Gold Ring', price: 5, rolls: [] },
      { name: "Ventor's Gamble", type: 'Gold Ring', price: 80, rolls: [] },
      { name: "Atziri's Disdain", type: 'Gold Circlet', price: 1.5, rolls: ['+(50-90) to maximum Mana', '(10-20)% increased Rarity of Items found'] },
      { name: 'Perandus Seal', type: 'Gold Ring', price: null, rolls: [] },
    ],
  },
};

async function setUp(t, options) {
  const mock = await startMockTrade(options);
  t.after(() => mock.close());
  const check = new PriceCheck({ names: items.names, tiers: items.tiers, site: new TradeSite({ fetch, base: mock.url }), base: mock.url });
  const run = async (lines, { dataset = DATASET, offersInPanel = true, signal } = {}) => {
    const steps = [];
    await check.run(check.identify(lines, dataset), { league: LEAGUE, dataset, offersInPanel, signal, onStep: (step) => steps.push(step) });
    return steps;
  };
  const edited = async (lines, change, { dataset = DATASET } = {}) => {
    const steps = [];
    const [first] = await run(lines, { dataset, offersInPanel: false });
    const edits = structuredClone(first.search.edits);
    change(edits, first.search.filters);
    const item = check.identify(lines, dataset);
    const page = check.pageFor(item, edits, { league: LEAGUE, dataset });
    await check.searchEdited(item, edits, { league: LEAGUE, dataset, onStep: (step) => steps.push(step) });
    return { steps, page };
  };
  const asked = (part) => mock.requests.filter((request) => request.path.includes(part));
  /** What each search asked for, by the text of the modifiers. Those for offers of the last day say so. */
  const searches = () =>
    asked('/search/').map(({ body: { query } }) => ({
      ...Object.fromEntries(query.stats.flatMap(({ filters }) => filters).map(({ id, value }) => [textOf.get(id), value.min])),
      ...query.filters.equipment_filters?.filters,
      ...(query.filters.trade_filters.filters.indexed && { isToday: true }),
    }));
  return { mock, run, edited, asked, searches };
}

/** The search in the address of a page. */
const searchOn = (page) => JSON.parse(new URL(page).searchParams.get('q'));
const isToday = (query) => Boolean(query.filters.trade_filters.filters.indexed);
const repeat = (count, create) => Array.from({ length: count }, (_, i) => create(i));

const ring = (...mods) => [...items.rareRing.slice(0, 3), ...mods.map((text, i) => ({ ...items.rareRing[5], text, startsSection: i === 0 }))];
// Fire resistance and life carry the price of this one, and strength doesn't. 100% of what it has is
// 90, 120 and 21.
const RING = ring('+90% to fire resistance', '+120 to maximum life', '+20% increased mana regeneration rate');
/** An offer with so much of the ring's modifiers. */
const like = (share, amount, extra) => ({
  amount,
  currency: 'exalted',
  minutes: 60,
  mods: [`+${Math.round(90 * share)}% to Cold Resistance`, `+${Math.round(120 * share)} to maximum Life`, `${Math.round(20 * share)}% increased Mana Regeneration Rate`],
  ...extra,
});

test('without the player’s consent, the trade site is only for the browser', async (t) => {
  const { mock, run } = await setUp(t);
  const steps = await run(items.uniqueHelmet, { offersInPanel: false });
  assert.equal(mock.requests.length, 0);
  assert.equal(steps.length, 1);
  const [{ kind, traits, seen, isSearching, page }] = steps;
  assert.deepEqual([kind, isSearching, seen], ['rolls', false, [DATASET.uniques.items[2]]]);
  assert.deepEqual(traits.map(({ words, place }) => [words, place]), [['+58 to maximum Mana', 0.2], ['16% increased Rarity of Items found', 0.6]]);

  assert.ok(page.startsWith(`${mock.url}/trade2/search/poe2/Test%20League?q=`));
  assert.match(page, /^[!-~]+$/, 'nothing in it that Windows could stumble over');
  const { query, sort } = searchOn(page);
  assert.deepEqual([query.name, query.type, sort], ["Atziri's Disdain", 'Gold Circlet', { price: 'asc' }]);
  assert.deepEqual(query.stats[0].filters.map(({ value }) => value.min), [54, 15], 'at most a tenth of the range below its own');
});

test('for a rare item, the browser gets the modifiers that carry the price', async (t) => {
  const { run } = await setUp(t);
  const [step] = await run(items.rareBoots, { offersInPanel: false });
  assert.deepEqual([step.kind, step.basis, step.traits.length], ['similar', { by: 'close', count: 3 }, 6]);
  assert.deepEqual(searchOn(step.page).query.stats[0].filters.map(({ id }) => textOf.get(id)), [
    '#% increased Rarity of Items found', '#% total to Chaos Resistance', '#% increased Movement Speed',
  ]);
  // The more it asks for, the less there is. Without having looked, it's better to ask for a bit less.
  assert.deepEqual((await run(items.rareRing, { offersInPanel: false }))[0].basis, { by: 'wide', count: 4 });
});

test('knows the prices of all that an unidentified unique can be', async (t) => {
  const { run } = await setUp(t);
  const [title, , kind, , , , , , , last] = items.uniqueHelmet;
  const [step] = await run([{ ...title, text: 'gold ring' }, { ...kind, text: 'ring' }, { ...last, text: 'unidentified' }], { offersInPanel: false });
  assert.deepEqual(step.seen.map(({ name }) => name), ["Ventor's Gamble", 'Andvarius'], 'the dearest first, and none without a price');
  assert.equal(searchOn(step.page).query.filters.misc_filters.filters.identified.option, 'false');
});

test('an address never gets longer than Windows can open', async (t) => {
  const { run } = await setUp(t);
  const jewel = [items.rareRing[0], { ...items.rareRing[1], text: 'ruby' }, { ...items.rareRing[2], text: 'jewel' }];
  const mods = [
    '+31% to fire resistance', '+40 to maximum life', '+50 to maximum mana', '+9% to chaos resistance', '30% increased movement speed',
    '+20 to strength', '+20 to dexterity', '+20 to intelligence', '15% increased rarity of items found', '12% increased cast speed',
    '20% increased mana regeneration rate', '30% increased critical hit chance', '25% increased critical damage bonus',
    '11% increased attack speed', '20% increased fire damage', '20% increased cold damage', '20% increased lightning damage',
    '20% increased chaos damage', '20% increased elemental damage',
  ];
  const [step] = await run([...jewel, ...mods.map((text, i) => ({ ...items.rareRing[5], text, startsSection: i === 0 }))], { offersInPanel: false });
  assert.ok(step.basis.count > 15, `${step.basis.count} modifiers`);
  assert.ok(step.page.length <= 2081, `${step.page.length} characters`);
  const inAddress = new Set(searchOn(step.page).query.stats.flatMap(({ filters }) => filters.map(({ id }) => textOf.get(id).replace('+#', '#'))));
  assert.ok(inAddress.size > 8 && inAddress.size < step.basis.count, `${inAddress.size} of them fit in`);
  const byImportance = step.traits.map(({ words }) => words.replace(/\+?\d+/, '#'));
  assert.deepEqual(inAddress, new Set(byImportance.slice(0, inAddress.size)), 'the least important ones have to go');
});

test('estimates the value of a rare item from the cheapest that are as good, step by step', async (t) => {
  const market = [like(0.7, 10), like(0.75, 20), like(1, 50), like(0.85, 60), like(1.1, 80), ...repeat(7, (i) => like(1, 100 + i)), like(1, 90, { minutes: 5000 })];
  const { run, searches } = await setUp(t, { offers: () => market });
  const steps = await run(RING);
  assert.deepEqual(steps.map((step) => ['kind', 'value', 'offers'].filter((name) => name in step).length), [1, 2, 3]);
  assert.deepEqual(steps.map(({ isSearching }) => isSearching), [true, true, false]);
  const last = steps.at(-1);
  assert.equal(last.total, 13);
  assert.deepEqual(last.value, { price: 60, low: 50, high: 80, count: 3, isLeast: false, seen: 10, trust: 'medium' }, 'not 20, as the two cheapest are worse');
  assert.deepEqual(last.basis, { by: 'close', count: 2 });

  // The newest offers come from a search of their own.
  assert.deepEqual(searches(), [{ '#% to Fire Resistance': 72, '# to maximum Life': 96 }, { '#% to Fire Resistance': 72, '# to maximum Life': 96, isToday: true }]);
  assert.equal(last.sample, 'today');
  assert.deepEqual(last.offers.map(({ amount, match }) => [amount, Math.round(match * 100)]), [[50, 100], [60, 85], [80, 110], [100, 100], [101, 100], [102, 100]], 'without the two that say nothing about it');
  assert.deepEqual(last.found.map(({ amount, isAsGood }) => [amount, isAsGood]).slice(0, 4), [[10, false], [20, false], [50, true], [60, true]], 'the full list has them');
});

test('the browser gets to see the same offers', async (t) => {
  const { run, asked } = await setUp(t);
  const last = (await run(items.uniqueHelmet)).at(-1);
  assert.equal(asked('/search/')[0].path, '/api/trade2/search/poe2/Test%20League');
  assert.deepEqual(asked('/search/')[0].body, searchOn(last.page));
});

test('the browser asks for totals, which the site may refuse to an app that isn’t signed in', async (t) => {
  const { run } = await setUp(t);
  const last = (await run(RING)).at(-1);
  const [all] = searchOn(last.page).query.stats;
  assert.deepEqual(Object.fromEntries(all.filters.map(({ id, value }) => [textOf.get(id), value.min])), { '#% total Elemental Resistance': 72, '+# total maximum Life': 96 });
});

test('asks for less if a search is too complex for the site, and remembers that', async (t) => {
  const { mock, run, searches } = await setUp(t, { offers: () => repeat(12, (i) => like(1, 10 + i)) });
  mock.most = 1;
  const last = (await run(RING)).at(-1);
  assert.deepEqual(searches().map((search) => Object.keys(search)), [
    ['#% to Fire Resistance', '# to maximum Life'],
    ['#% to Fire Resistance'],
    ['#% to Fire Resistance', 'isToday'],
  ]);
  assert.deepEqual([last.problem, last.basis, last.value.price, last.value.trust], [undefined, { by: 'close', count: 1 }, 11, 'low']);
  assert.equal(searchOn(last.page).query.stats[0].filters.length, 1, 'what the panel says goes for the browser too');
  // Every refused search counts towards the few that the site allows.
  await run(ring('+100 to maximum life', '+80% to cold resistance', '+30% to chaos resistance'));
  assert.deepEqual(searches().slice(3).map((search) => Object.keys(search).length), [1, 2]);
});

test('says so if the site finds even the smallest search too complex', async (t) => {
  const { mock, run } = await setUp(t);
  mock.most = -1;
  const last = (await run(RING)).at(-1);
  assert.match(last.problem, /too complex/);
  assert.deepEqual([last.isSearching, last.value], [false, undefined]);
});

test('looks more closely when there is plenty to choose from', async (t) => {
  const found = (count) => repeat(count, (i) => like(1, 10 + i));
  // 200 have both to 80%, 20 to 90%.
  const { run, searches } = await setUp(t, { offers: (query) => found(query.stats[0].filters[0].value.min >= 81 ? 20 : 200) });
  const steps = await run(RING);
  assert.deepEqual(searches().map((search) => search['#% to Fire Resistance']), [72, 81, 81]);
  assert.deepEqual(steps.at(-1).basis, { by: 'near', count: 2 });
  assert.deepEqual(steps.filter(({ value }) => value).map(({ total }) => total), [200, 20, 20], 'the first value shows while the next search is on its way');
});

test('looks less closely when there is hardly anything', async (t) => {
  const { run, searches } = await setUp(t, { offers: (query) => (query.stats[0].filters[0].value.min > 60 ? [] : repeat(9, (i) => like(0.95, 40 + i))) });
  const last = (await run(RING)).at(-1);
  assert.deepEqual(searches().map((search) => search['#% to Fire Resistance']), [72, 54, 54]);
  assert.deepEqual([last.total, last.basis.by, last.value.price, last.value.trust], [9, 'wide', 41, 'low']);
});

test('comes back to what was enough if the next closer look finds too little', async (t) => {
  const { run, searches } = await setUp(t, { offers: (query) => repeat(query.stats[0].filters[0].value.min >= 81 ? 1 : 200, (i) => like(1, 10 + i)) });
  const last = (await run(RING)).at(-1);
  assert.deepEqual(searches().map((search) => search['#% to Fire Resistance']), [72, 81, 72]);
  assert.deepEqual([last.total, last.basis.by], [200, 'close']);
});

test('never searches more than three times for a value', async (t) => {
  const { run, searches } = await setUp(t, { offers: () => repeat(100, (i) => like(1, 10 + i)) });
  await run(RING);
  assert.deepEqual(searches().map((search) => Boolean(search.isToday)), [false, false, false, true]);
});

test('if none is as good, the item is worth more than the closest ones', async (t) => {
  const { run } = await setUp(t, { offers: () => [like(0.5, 5), like(0.6, 12), like(0.7, 30), like(0.65, 20), like(0.55, 90)] });
  const { value, offers } = (await run(RING)).at(-1);
  assert.deepEqual(value, { price: 12, low: 12, high: 30, count: 3, isLeast: true, seen: 5, trust: 'low' });
  assert.equal(offers.length, 5, 'better than no offers at all');
});

test('says whether there is demand at that value', async (t) => {
  const DAY = 24 * 60;
  const last = async (market, item = RING) => (await (await setUp(t, { offers: () => market })).run(item)).at(-1);
  const others = repeat(9, (i) => like(1, 80 + i, { minutes: 30 * DAY }));

  const isFresh = await last([like(1, 50, { minutes: 60 }), like(0.9, 60, { minutes: 300 }), like(1.1, 70, { minutes: 700 }), ...others]);
  assert.deepEqual([isFresh.demand.level, isFresh.value.price, isFresh.total, isFresh.fresh], ['high', 60, 12, 3]);
  const minutesAgo = (time) => Math.round((Date.now() - time) / 60_000);
  assert.deepEqual([minutesAgo(isFresh.demand.newest), minutesAgo(isFresh.demand.oldest)], [60, 700]);

  const isStale = await last([like(1, 50, { minutes: 3 * DAY }), like(0.95, 60, { minutes: 5 * DAY }), like(1.1, 70, { minutes: 10 }), ...others]);
  assert.equal(isStale.demand.level, 'low');
  const { amount, name, match } = isStale.demand.proof;
  assert.deepEqual([amount, name, Math.round(match * 100)], [60, 'ex', 95], 'the one that waits the longest');

  // A worse one that nobody wants says little about the item. It is only one of the three cheapest.
  const isMixed = await last([like(0.82, 50, { minutes: 9 * DAY }), like(1, 60, { minutes: 300 }), like(1, 70, { minutes: 2 * DAY }), ...others]);
  assert.equal(isMixed.demand.level, 'medium');

  assert.equal((await last([like(1, 50), like(1, 60)])).demand.level, null, 'two are too few');
  assert.equal((await last([like(1, 50, { minutes: 2 * DAY }), like(1, 60)])).demand.level, 'low', 'unless one of them was there for the taking');
  const none = await last([like(0.5, 10), like(0.4, 20), like(0.6, 30)]);
  assert.deepEqual([none.value.isLeast, none.demand.level], [true, null], 'worse ones don’t tell');
  assert.equal((await last([])).demand, null);
});

test('says so for anything that is on sale', async (t) => {
  const DAY = 24 * 60;
  const demand = async (item, offers) => (await (await setUp(t, { offers: () => offers })).run(item)).at(-1).demand;
  const old = { amount: 5, currency: 'exalted', minutes: 4 * DAY };
  assert.equal((await demand(items.gem, [old, ...repeat(3, (i) => ({ amount: 6 + i, currency: 'exalted', minutes: 5 }))])).level, 'low', 'one gem is like the other');

  // Its rolls are at 20% and 60%.
  const unique = (mana, rarity, amount, minutes) => ({ amount, currency: 'exalted', minutes, mods: [`+${mana} to maximum Mana`, `${rarity}% increased Rarity of Items found`] });
  const fresh = [unique(70, 15, 60, 30), unique(75, 16, 70, 90), unique(80, 17, 80, 200)];
  assert.equal((await demand(items.uniqueHelmet, [unique(52, 11, 50, 9 * DAY), ...fresh])).level, 'high', 'worse rolls don’t count');
  assert.equal((await demand(items.uniqueHelmet, [unique(66, 14, 50, 9 * DAY), ...fresh])).level, 'low');
});

test('and for what the player searches for', async (t) => {
  const DAY = 24 * 60;
  const { edited } = await setUp(t, { offers: () => [like(0.3, 50, { minutes: 3 * DAY }), like(0.3, 60), like(1, 70), ...repeat(9, (i) => like(1, 80 + i))] });
  const demand = async (change) => (await edited(RING, change)).steps.at(-1).demand;
  const { level, proof } = await demand(() => {});
  assert.deepEqual([level, proof.amount], ['low', 50], 'whatever it has, it is what the player asked for');
  assert.equal(await demand((edits) => (edits.listed = 'week')), null, 'the old ones are missing there');
});

test('says which tiers an item has, and what of it counts for the price', async (t) => {
  const { run } = await setUp(t);
  const [{ mods, traits, search }] = await run(items.craftedRing, { offersInPanel: false });
  const inShort = (tiers) => tiers.map(({ best, worst, of }) => (best === worst ? `T${best} of ${of}` : `T${best}–${worst}`)).join(', ');
  assert.deepEqual(mods.map(({ words, tiers, trait }) => [words, inShort(tiers), traits[trait]?.words]), [
    ['Adds 1 to 31 Lightning damage to Attacks', 'T5 of 9', 'Adds 1 to 31 Lightning damage to Attacks'],
    ['+149 to Accuracy Rating', 'T4 of 8', undefined],
    ['+170 to maximum Mana', 'T1 of 12', '+170 total maximum Mana'],
    ['+34% to Lightning Resistance', 'T3 of 8', '+96% total Elemental Resistance'],
    ['Gain 50 Life per enemy killed', 'T1 of 6', undefined],
    ['+32% to Cold Resistance', 'T3 of 8', '+96% total Elemental Resistance'],
  ]);
  const total = search.filters.find(({ words }) => words === '+96% total Elemental Resistance');
  assert.deepEqual(total.tiers.map(({ words, best }) => [words, best]), [['+34% to Lightning Resistance', 3], ['+32% to Cold Resistance', 3]], 'what comes with the ring has none');
  assert.deepEqual(search.filters.find(({ words }) => /Accuracy/.test(words)).tiers.map(({ best, affix, range }) => [best, affix, range]), [[4, 'prefix', [[124, 167]]]]);
  assert.deepEqual(search.filters.find(({ words }) => /Item level/.test(words))?.tiers ?? [], []);

  // What a weapon does per second has the tiers of all modifiers in it, the best first.
  const damageOf = async (lightning) => {
    const bow = items.rareBow.map((line) => ({ ...line, text: line.text.replace('2-38', lightning).replace('2 to 38', lightning.replace('-', ' to ')) }));
    const [step] = await run(bow, { offersInPanel: false });
    const { words, tiers } = step.search.filters.find(({ words }) => /per second/.test(words));
    return [words, ...tiers.map(({ words, best }) => [words, best])];
  };
  assert.deepEqual(await damageOf('2-38'), ['120 physical damage per second', ['112% increased Physical Damage', 4]], 'the lightning is too little to count');
  assert.deepEqual(await damageOf('4-120'), ['197.5 damage per second', ['Adds 4 to 120 Lightning Damage', 3], ['112% increased Physical Damage', 4]]);
  const [helmet] = await run(items.uniqueHelmet, { offersInPanel: false });
  assert.deepEqual(helmet.mods.map(({ tiers }) => tiers), [[], [], [], []], 'uniques have none');
});

test('what several modifiers add up to is compared as well', async (t) => {
  const tiers = [['P3'], ['P4'], ['P2'], ['S0'], ['S3']];
  const { run } = await setUp(t, { offers: () => [{ ...items.goldRing, tiers, amount: 1, currency: 'exalted', minutes: 9 }] });
  const last = (await run(items.craftedRing)).at(-1);
  const [offer] = last.found;
  assert.deepEqual([Math.round(offer.match * 100), offer.isAsGood], [76, false]);
  assert.deepEqual(offer.totals, [{ text: '+36% total Elemental Resistance', mine: [96], difference: -60 }], 'mana comes from one modifier on both');
  const beside = (words) => {
    const { tiers, mine, difference } = offer.mods.findLast(({ text }) => text.includes(words));
    return [tiers.map(({ best, worst, of }) => [best, worst, of]), mine, difference];
  };
  assert.deepEqual(beside('maximum Mana'), [[[2, 2, 12]], [170], -14]);
  assert.deepEqual(beside('Lightning damage'), [[[3, 3, 9]], [1, 31], 8]);
  assert.deepEqual(beside('Rarity'), [[], null, undefined]);
  assert.deepEqual(offer.missing, ['+30% to Cold Resistance', 'Gain 50 Life per enemy killed', '+32% to Cold Resistance']);
  assert.equal(last.value.isLeast, true, 'it can’t set the price of the better one');
});

test('a modifier that is on an offer twice counts once', async (t) => {
  const twice = { amount: 9, currency: 'exalted', minutes: 9, implicits: ['+28% to Cold Resistance'], mods: ['+40% to Cold Resistance', '+34% to Lightning Resistance'] };
  const { run } = await setUp(t, { offers: () => [twice] });
  const [offer] = (await run(items.craftedRing)).at(-1).found;
  assert.deepEqual(offer.mods.filter(({ text }) => /Cold/.test(text)).map(({ mine, difference }) => [mine, difference]), [[[62], 6], [[62], 6]], '68 against 62');
  assert.deepEqual(offer.totals.map(({ text, difference }) => [text, difference]), [['+102% total Elemental Resistance', 6]]);
});

test('a rune on an offer doesn’t make it as good', async (t) => {
  const { run } = await setUp(t, { offers: () => [like(0, 5, { runes: ['+90% to Cold Resistance', '+120 to maximum Life'] }), ...repeat(8, (i) => like(1, 40 + i))] });
  assert.equal((await run(RING)).at(-1).value.low, 40);
});

test('compares a unique by where its rolls are between worst and best', async (t) => {
  // The helmet has 58 mana (20%) and 16% rarity (60%), so 40% on average.
  const helmet = (mana, rarity, amount) => ({ amount, currency: 'exalted', minutes: 9, mods: [`+${mana} to maximum Mana`, `${rarity}% increased Rarity of Items found`] });
  const market = [helmet(50, 10, 1), helmet(54, 14, 3), helmet(58, 16, 20), helmet(70, 15, 30), helmet(90, 20, 200), ...repeat(8, (i) => helmet(70, 17, 300 + i))];
  const { run, searches } = await setUp(t, { offers: () => market });
  const last = (await run(items.uniqueHelmet)).at(-1);
  assert.deepEqual(searches()[0], { '# to maximum Mana': 54, '#% increased Rarity of Items found': 15 });
  assert.deepEqual([last.kind, last.basis], ['rolls', { by: 'close', count: 2 }]);
  assert.deepEqual(last.value, { price: 30, low: 20, high: 200, count: 3, isLeast: false, seen: 10, trust: 'high' });
  assert.deepEqual(last.offers.map(({ amount, match }) => [amount, Math.round(match * 100)]), [[20, 40], [30, 50], [200, 100], [300, 60], [301, 60], [302, 60]]);
});

test('if a unique has rolls the app doesn’t know, the value is less certain', async (t) => {
  const { run } = await setUp(t);
  const unknown = structuredClone(DATASET);
  unknown.uniques.items[2].rolls.push('(5-9)% increased Something Nobody Knows');
  assert.equal((await run(items.uniqueHelmet, { dataset: unknown })).at(-1).value.trust, 'medium');
  assert.equal((await run(items.gem)).at(-1).value.trust, 'high');
  assert.equal((await run(items.waystone)).at(-1).value.trust, 'medium');
});

test('nor is it certain if a rare item has a modifier the app doesn’t know', async (t) => {
  const { run } = await setUp(t, { offers: () => repeat(12, (i) => like(1, 10 + i)) });
  assert.equal((await run(RING)).at(-1).value.trust, 'medium');
  assert.equal((await run([...RING, { ...RING.at(-1), text: '20% increased gizmo speed of the next league' }])).at(-1).value.trust, 'low');
});

test('an item with nothing that buyers want is worth as much as any of its kind', async (t) => {
  const offers = () => repeat(100, (i) => ({ amount: 1 + i, currency: 'exalted', minutes: 60, mods: ['+5 to Strength'] }));
  const { run, searches } = await setUp(t, { offers });
  const last = (await run(ring('15% increased light radius'))).at(-1);
  assert.deepEqual([last.kind, last.traits, last.basis, last.value.price], ['similar', [], { by: 'any', count: 0 }, 2]);
  assert.deepEqual(searches(), [{}, { isToday: true }], 'nothing to be stricter about');
  // It could be worth more if the app knew what the modifier does.
  assert.equal((await run(ring('20% increased gizmo speed of the next league'))).at(-1).value.trust, 'low');
});

test('falls back to older offers if nobody listed one today', async (t) => {
  const { run } = await setUp(t, { offers: () => repeat(9, (i) => ({ amount: i + 1, currency: 'exalted', minutes: 3000 - i })) });
  const last = (await run(items.gem)).at(-1);
  assert.equal(last.sample, 'cheapest');
  assert.deepEqual(last.offers.map(({ amount }) => amount), [1, 2, 3, 4, 5, 6], 'the cheapest ones');
});

test('one search is enough when there are only a few offers', async (t) => {
  const offers = () => [
    { amount: 5, currency: 'exalted', minutes: 90 },
    { amount: 1, currency: 'annul', minutes: 2 },
    { amount: 1, currency: 'greater-orb-of-transmutation', minutes: 3 },
  ];
  const { run, asked } = await setUp(t, { offers });
  const last = (await run(items.gem)).at(-1);
  assert.equal(asked('/search/').length, 1);
  assert.equal(last.sample, 'all');
  assert.deepEqual(last.offers.map(({ amount, name, picture }) => [amount, name, picture]), [
    [1, 'annul', 'annul.png'],
    [1, 'Greater Orb of Transmutation', null],
    [5, 'ex', 'ex.png'],
  ]);
  // An Orb of Annulment is no display currency. Its value comes from the exchange.
  assert.deepEqual([last.value.low, last.value.high, last.value.count, last.value.trust], [5, 12, 2, 'low']);
});

test('looking at the same item again asks nothing new', async (t) => {
  const { run, mock } = await setUp(t);
  await run(items.rareBoots);
  const before = mock.requests.length;
  await run(items.rareBoots);
  assert.equal(mock.requests.length, before);
});

test('says so when there are no offers at all', async (t) => {
  const { run, searches } = await setUp(t, { offers: () => [] });
  const last = (await run(items.uniqueHelmet)).at(-1);
  assert.deepEqual([last.total, last.value, last.offers, last.basis.by, last.isSearching], [0, null, [], 'any', false]);
  assert.deepEqual(searches().at(-1), {}, 'not even with the worst rolls');
});

test('takes the price of currency from the exchange, without asking the trade site', async (t) => {
  const { run, asked } = await setUp(t);
  const steps = await run(items.currency);
  assert.deepEqual(steps, [{ traded: DATASET.items[0] }]);
  assert.equal(asked('/search/').length, 0);
  // Without exchange prices the trade site has to do.
  assert.equal((await run(items.currency, { dataset: null })).at(-1).total, 23);
});

test('leaves out all but the first search when they are running out', async (t) => {
  const { run, asked, mock } = await setUp(t, { offers: () => repeat(100, (i) => like(1, 10 + i)) });
  Object.assign(mock, { rule: '100:60:60', state: '60:60:0' });
  const last = (await run(RING)).at(-1);
  assert.equal(asked('/search/').length, 1);
  assert.deepEqual([last.sample, last.isShort, last.isSearching, last.value.price], ['cheapest', true, false, 11]);
  assert.deepEqual(last.offers.map(({ amount }) => amount).sort((a, b) => a - b), [10, 11, 12, 13, 14, 15]);
});

test('a lockout costs only the live offers, and nothing is asked until it is over', async (t) => {
  const { run, mock } = await setUp(t);
  mock.limit = 60;
  for (let i = 0; i < 2; i++) {
    const last = (await run(items.uniqueHelmet)).at(-1);
    assert.match(last.problem, /no more searches for 6\d seconds/);
    assert.deepEqual([last.isSearching, last.seen.length, last.offers], [false, 1, undefined]);
    assert.ok(last.page);
  }
  assert.equal(mock.requests.length, 1);
});

test('keeps the value when the site fails after that', async (t) => {
  const { run, mock } = await setUp(t, {
    offers(query) {
      if (isToday(query)) mock.limit = 60; // for the request that asks what was found
      return repeat(12, (i) => like(1, 10 + i));
    },
  });
  const last = (await run(RING)).at(-1);
  assert.deepEqual([last.value.price, last.isSearching], [11, false]);
  assert.match(last.problem, /no more searches/);
});

test('stops when the player moves on', async (t) => {
  const { run, asked } = await setUp(t);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(run(items.uniqueHelmet, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(asked('/search/').length, 0);
});

test('the value is the middle of the three cheapest offers', () => {
  const rate = (currency) => ({ exalted: 1, divine: 300 })[currency] ?? null;
  const offer = (amount, currency = 'exalted') => ({ amount, currency });
  assert.deepEqual(estimate([offer(10), offer(1), offer(12), offer(11), offer(1, 'divine')], 23, rate), { price: 10, low: 1, high: 11, count: 3 });
  assert.deepEqual(estimate([offer(4), offer(6)], 23, rate), { price: 5, low: 4, high: 6, count: 2 });
  // Of only a few, most are still there because they cost too much.
  assert.deepEqual(estimate([offer(10), offer(4), offer(12), offer(11)], 4, rate), { price: 4, low: 4, high: 11, count: 3 });
  assert.equal(estimate([offer(5, 'unknown')], 1, rate), null);
  const old = { listedAt: 0, isClose: true };
  assert.equal(demandAt(10, [{ ...offer(9), ...old }], rate).level, 'low');
  assert.equal(demandAt(10, [{ ...offer(11), ...old }], rate).level, null, 'waiting, but for more than it is worth');
  assert.equal(demandAt(10, [{ ...offer(5, 'unknown'), ...old }], rate).level, null, 'nobody knows how much that is');
  assert.equal(estimate([], 0, rate), null);
});

test('ages are short', () => {
  const minute = 60_000;
  assert.deepEqual([10, minute, 59 * minute, 60 * minute, 47 * 60 * minute, 49 * 60 * minute].map(formatAge), ['just now', '1 min', '59 min', '1 h', '1 day', '2 days']);
});

test('the player can start from the app’s own search', async (t) => {
  const { run, edited } = await setUp(t);
  for (const lines of [items.rareRing, items.rareBoots, items.uniqueHelmet]) {
    const [{ search, page }] = await run(lines, { offersInPanel: false });
    assert.equal(search.filters.length, search.edits.lines.length);
    const { page: same } = await edited(lines, () => {});
    assert.deepEqual(searchOn(same), searchOn(page), 'unchanged, it asks for the same');
  }
});

test('lists everything on the item, the single modifiers behind a total as well', async (t) => {
  const { run } = await setUp(t);
  const [{ search }] = await run(items.rareBoots, { offersInPanel: false });
  const words = (group) => search.filters.filter((filter) => filter.group === group).map((filter) => filter.words);
  assert.ok(words('main').includes('30% increased Movement Speed'));
  assert.ok(words('other').includes('+42% to Cold Resistance'), words('other').join());
  assert.deepEqual(words('item'), ['Quality', 'Item level']);
  assert.equal(search.canChooseBase, false, 'the list doesn’t know this base');
  assert.equal((await run(items.rareRing, { offersInPanel: false }))[0].search.canChooseBase, true);
  const speed = search.filters.find((filter) => filter.words.includes('Movement Speed'));
  assert.deepEqual(speed.limits, { near: 30, close: 30, wide: 25, exact: 30 });
});

test('searches for what the player ticked and typed', async (t) => {
  const { edited, mock } = await setUp(t);
  const { steps, page } = await edited(items.rareBoots, (edits, filters) => {
    filters.forEach(({ words }, i) => {
      edits.lines[i].isOn = /Cold|Rarity|Item level/.test(words);
      if (/Cold/.test(words)) Object.assign(edits.lines[i], { min: 30, max: 45 });
      if (/Rarity/.test(words)) Object.assign(edits.lines[i], { min: null, max: null });
    });
    Object.assign(edits, { corrupted: 'any', listed: 'days' });
  });
  const { query } = mock.requests.find(({ path }) => path.includes('/search/')).body;
  assert.deepEqual(searchOn(page).query, query, 'the browser shows the same');
  const asked = Object.fromEntries(query.stats.flatMap(({ filters }) => filters).map(({ id, value }) => [textOf.get(id), value]));
  assert.deepEqual(asked, { '#% increased Rarity of Items found': undefined, '#% to Cold Resistance': { min: 30, max: 45 } });
  assert.deepEqual(query.filters.type_filters.filters, { category: { option: 'armour.boots' }, rarity: { option: 'nonunique' }, ilvl: { min: 83 } });
  assert.equal(query.filters.misc_filters, undefined);
  assert.deepEqual(query.filters.trade_filters.filters.indexed, { option: '3days' });

  const last = steps.at(-1);
  assert.deepEqual([last.isEdited, last.isSearching, last.total, last.found.length], [true, false, 23, 20]);
  const [offer] = last.found;
  assert.deepEqual([offer.inBase, offer.seller, offer.type, offer.level], [600, 'Seller', 'Mock', 82]);
  assert.deepEqual(offer.mods.find(({ text }) => /Cold/.test(text)), { text: '30% to Cold Resistance', tiers: [], mine: [42], difference: -12 });
  assert.ok(offer.missing.includes('+36 to maximum Life'));
});

test('every offer has a page with nothing else on it', async (t) => {
  const offers = () => [
    { amount: 5, currency: 'exalted', minutes: 9, seller: 'Mira', type: 'Flaming Ruby Ring', base: 'Ruby Ring', itemLevel: 79, mods: ['+30 to Strength'], stats: ['explicit.stat_4080418644', 'explicit.stat_of_next_year'] },
  ];
  const { edited, run } = await setUp(t, { offers });
  const [offer] = (await edited(items.rareRing, () => {})).steps.at(-1).found;
  assert.match(offer.page, /\/trade2\/search\/poe2\/Test%20League\?q=/);
  const { query } = searchOn(offer.page);
  assert.deepEqual([query.type, query.filters.trade_filters.filters, query.filters.type_filters.filters.ilvl], ['Ruby Ring', { account: { input: 'Mira#1234' } }, { min: 79, max: 79 }]);
  assert.deepEqual(query.stats[0].filters, [{ id: 'explicit.stat_4080418644' }], 'the site refuses searches for what it doesn’t have');
  assert.deepEqual((await run(items.rareRing)).at(-1).found.map(({ page }) => page), [offer.page], 'also those of the app’s own search');
});

test('gems are told apart by their level', async (t) => {
  const offers = () => [{ amount: 5, currency: 'exalted', minutes: 9, type: 'Herald of Thunder', itemLevel: 0, properties: { Level: '19 (Max)', Quality: '+20%' } }];
  const { run } = await setUp(t, { offers });
  const [{ level, page }] = (await run(items.gem)).at(-1).found;
  assert.deepEqual([level, searchOn(page).query.filters.misc_filters.filters.gem_level], [19, { min: 19, max: 19 }]);
});

test('the player can ask for the very same base', async (t) => {
  const { edited } = await setUp(t);
  const { page } = await edited(items.rareRing, (edits) => (edits.isExactBase = true));
  const { type, filters } = searchOn(page).query;
  assert.deepEqual([type, filters.type_filters.filters], ['Ruby Ring', { rarity: { option: 'nonunique' } }]);
});

test('does without totals if the site finds them too complex', async (t) => {
  // It takes single modifiers, but no totals.
  const { edited, mock } = await setUp(t);
  mock.refuses = (id) => id.startsWith('pseudo.');
  const change = (edits, filters) => edits.lines.forEach((line, i) => (line.isOn = /total maximum Life/.test(filters[i].words)));
  const lines = ring('+90% to fire resistance', '+100 to maximum life', '+25 to strength'); // 150 life in total
  const { steps } = await edited(lines, change);
  assert.equal(steps.at(-1).isLoose, true);
  const asked = () => mock.requests.filter(({ path }) => path.includes('/search/')).map(({ body }) => body.query.stats[0].filters[0]);
  assert.deepEqual(asked().map(({ id, value }) => [textOf.get(id), value.min]), [['+# total maximum Life', 120], ['# to maximum Life', 80]]);
  await edited(lines, change);
  assert.equal(asked().length, 2, 'it is remembered, and so is the answer');
});

test('then it adds up itself what the offers have in total', async (t) => {
  // Each has the 80 life that the site was asked for, but only every fourth the 120 in total.
  const life = (i) => ({ amount: 1 + i, currency: 'exalted', minutes: 60, mods: ['+90 to maximum Life', ...(i % 4 === 3 ? ['+20 to Strength'] : [])], runes: ['+40 to maximum Life'] });
  const { edited, mock } = await setUp(t, { offers: () => repeat(40, life) });
  mock.refuses = (id) => id.startsWith('pseudo.');
  const lines = ring('+90% to fire resistance', '+100 to maximum life', '+25 to strength');
  const only = (range) => (edits, filters) => edits.lines.forEach((line, i) => Object.assign(line, /total maximum Life/.test(filters[i].words) ? { isOn: true, ...range } : { isOn: false }));
  const last = async (range) => (await edited(lines, only(range))).steps.at(-1);
  const enough = await last({});
  assert.deepEqual([enough.isLoose, enough.total, enough.looked, enough.found.map(({ amount }) => amount)], [true, 40, 30, [4, 8, 12, 16, 20, 24, 28]], 'it stops when there are plenty');
  assert.deepEqual((await last({ min: null, max: 100 })).found.map(({ amount }) => amount), [1, 2, 3, 5, 6, 7, 9, 10]);
  const none = await last({ min: 140 });
  assert.deepEqual([none.total, none.looked, none.found], [40, 40, []]);
});

test('says why the player’s own search failed', async (t) => {
  const { edited, mock } = await setUp(t);
  mock.most = 0;
  const { steps } = await edited(items.uniqueHelmet, () => {});
  assert.deepEqual([steps.at(-1).isSearching, steps.at(-1).found], [false, []]);
  assert.match(steps.at(-1).problem, /too complex/);
});
