import assert from 'node:assert/strict';
import test from 'node:test';
import { estimate, formatAge } from '../src/trade/estimate.js';
import { PriceCheck } from '../src/trade/price-check.js';
import { TradeError, TradeSite } from '../src/trade/site.js';
import * as items from './items.js';
import { startMockTrade } from './mock-trade.js';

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
      { name: 'Andvarius', type: 'Gold Ring', price: 5 },
      { name: "Ventor's Gamble", type: 'Gold Ring', price: 80 },
      { name: "Atziri's Disdain", type: 'Gold Circlet', price: 1.5 },
      { name: 'Perandus Seal', type: 'Gold Ring', price: null },
    ],
  },
};

async function setUp(t, options) {
  const mock = await startMockTrade(options);
  t.after(() => mock.close());
  const check = new PriceCheck({ names: items.names, site: new TradeSite({ fetch, base: mock.url }), base: mock.url });
  const run = async (lines, { dataset = DATASET, offersInPanel = true, signal } = {}) => {
    const steps = [];
    await check.run(check.identify(lines, dataset), { league: LEAGUE, dataset, offersInPanel, signal, onStep: (step) => steps.push(step) });
    return steps;
  };
  const asked = (part) => mock.requests.filter((request) => request.path.includes(part));
  return { mock, run, asked };
}

/** The search in the address of a page. */
const searchOn = (page) => JSON.parse(new URL(page).searchParams.get('q'));

test('without the player’s consent, the trade site is only for the browser', async (t) => {
  const { mock, run } = await setUp(t);
  const steps = await run(items.uniqueHelmet, { offersInPanel: false });
  assert.equal(mock.requests.length, 0);
  assert.equal(steps.length, 1);
  const [{ kind, seen, isSearching, page }] = steps;
  assert.deepEqual([kind, isSearching, seen], ['same', false, [DATASET.uniques.items[2]]]);

  assert.ok(page.startsWith(`${mock.url}/trade2/search/poe2/Test%20League?q=`));
  assert.match(page, /^[!-~]+$/, 'nothing in it that Windows could stumble over');
  const { query, sort } = searchOn(page);
  assert.deepEqual([query.name, query.type, sort], ["Atziri's Disdain", 'Gold Circlet', { price: 'asc' }]);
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
  const mods = [
    '+31% to fire resistance', '+40 to maximum life', '+50 to maximum mana', '+9% to chaos resistance', '30% increased movement speed',
    '+20 to strength', '+20 to dexterity', '+20 to intelligence', '15% increased rarity of items found', '12% increased cast speed',
    '20% increased mana regeneration rate', '30% increased critical hit chance', '25% increased critical damage bonus',
    '11% increased attack speed', '20% increased fire damage', '20% increased cold damage', '20% increased lightning damage',
    '20% increased chaos damage', '20% increased elemental damage',
  ];
  const lines = mods.map((text) => ({ ...items.rareRing.at(-1), text }));
  const [step] = await run([...items.rareRing.slice(0, 5), ...lines], { offersInPanel: false });
  assert.ok(step.compared.length > 15, `${step.compared.length} properties`);
  assert.ok(step.page.length <= 2081, `${step.page.length} characters`);
  const count = searchOn(step.page).query.stats[1];
  assert.ok(count.filters.length > 8 && count.value.min <= count.filters.length);
});

test('shows the value and the offers of the last day, step by step', async (t) => {
  const { run, asked } = await setUp(t);
  const steps = await run(items.uniqueHelmet);
  assert.deepEqual(steps.map((step) => ['seen', 'value', 'offers'].filter((name) => name in step).length), [1, 2, 3]);
  assert.deepEqual(steps.map(({ isSearching }) => isSearching), [true, true, false]);

  const last = steps.at(-1);
  assert.equal(last.total, 23);
  assert.deepEqual(last.value, { price: 600, low: 600, high: 900, count: 5 }); // 2, 2, 2, 2 and 3 divine
  assert.equal(last.sample, 'today');
  assert.equal(last.offers.length, 6);
  assert.ok(last.offers.every((offer, i) => i === 0 || offer.listedAt <= last.offers[i - 1].listedAt), 'the newest first');
  assert.ok(Date.now() - last.offers.at(-1).listedAt < 24 * 60 * 60_000);

  const [cheapest, today] = asked('/search/');
  assert.equal(cheapest.path, '/api/trade2/search/poe2/Test%20League');
  assert.deepEqual(cheapest.body, searchOn(last.page), 'the browser gets to see the same offers');
  assert.equal(today.body.query.filters.trade_filters.filters.indexed.option, '1day');
});

test('falls back to older offers if nobody listed one today', async (t) => {
  const { run } = await setUp(t, { offers: () => Array.from({ length: 9 }, (_, i) => ({ amount: i + 1, currency: 'exalted', minutes: 3000 - i })) });
  const last = (await run(items.uniqueHelmet)).at(-1);
  assert.equal(last.sample, 'cheapest');
  assert.deepEqual(last.offers.map(({ amount }) => amount), [6, 5, 4, 3, 2, 1]);
});

test('one search is enough when there are only a few offers', async (t) => {
  const offers = () => [
    { amount: 5, currency: 'exalted', minutes: 90 },
    { amount: 1, currency: 'annul', minutes: 2 },
    { amount: 1, currency: 'transmute', minutes: 3 },
  ];
  const { run, asked } = await setUp(t, { offers });
  const last = (await run(items.uniqueHelmet)).at(-1);
  assert.equal(asked('/search/').length, 1);
  assert.equal(last.sample, 'all');
  assert.deepEqual(last.offers.map(({ amount, name, picture }) => [amount, name, picture]), [
    [1, 'Orb of Annulment', 'annul.png'],
    [1, 'Orb of Transmutation', null],
    [5, 'ex', 'ex.png'],
  ]);
  // An Orb of Annulment is no display currency. Its value comes from the exchange.
  assert.deepEqual([last.value.low, last.value.high, last.value.count], [5, 12, 2]);
});

test('looking at the same item again asks nothing new', async (t) => {
  const { run, mock } = await setUp(t);
  await run(items.uniqueHelmet);
  const before = mock.requests.length;
  await run(items.uniqueHelmet);
  assert.equal(mock.requests.length, before);
});

test('asks for less when nothing comparable is on sale', async (t) => {
  const offers = (query) => (query.stats[1].value.min > 2 ? [] : [{ amount: 1, currency: 'divine', minutes: 5 }]);
  const { run, asked } = await setUp(t, { offers });
  const steps = await run(items.rareBoots);
  assert.deepEqual(asked('/search/').map(({ body }) => body.query.stats[1].value.min), [3, 2]);
  assert.equal(steps[0].needed, 4);
  assert.equal(steps.at(-1).needed, 3);
  assert.equal(steps.at(-1).total, 1);
  assert.equal(searchOn(steps.at(-1).page).query.stats[1].value.min, 2);
});

test('says so when there are no offers at all', async (t) => {
  const { run } = await setUp(t, { offers: () => [] });
  const last = (await run(items.uniqueHelmet)).at(-1);
  assert.deepEqual([last.total, last.value, last.offers], [0, null, []]);
});

test('takes the price of currency from the exchange, without asking the trade site', async (t) => {
  const { run, asked } = await setUp(t);
  const steps = await run(items.currency);
  assert.deepEqual(steps, [{ traded: DATASET.items[0] }]);
  assert.equal(asked('/search/').length, 0);
  // Without exchange prices the trade site has to do.
  assert.equal((await run(items.currency, { dataset: null })).at(-1).total, 23);
});

test('leaves out the second search when searches are running out', async (t) => {
  const { run, asked, mock } = await setUp(t);
  mock.state = '60:10:0'; // of 100
  const last = (await run(items.uniqueHelmet)).at(-1);
  assert.equal(asked('/search/').length, 1);
  assert.deepEqual([last.sample, last.isShort], ['cheapest', true]);
  assert.equal(last.offers.length, 6);
  assert.equal(Math.min(...last.offers.map(({ amount }) => amount)), 2);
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

test('stops when the player moves on', async (t) => {
  const { run, asked } = await setUp(t);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(run(items.uniqueHelmet, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(asked('/search/').length, 0);
});

test('passes on what the site has to say', async () => {
  const site = (response) => new TradeSite({ fetch: async () => response, base: 'http://mock' });
  const unknown = Response.json({ error: { code: 2, message: 'Unknown item name' } }, { status: 400 });
  await assert.rejects(site(unknown).search(LEAGUE, {}), (error) => error instanceof TradeError && /The trade site said: Unknown item name/.test(error.message));
  await assert.rejects(site(new Response('<html>', { status: 403 })).search(LEAGUE, {}), /refused the request \(403\)/);
});

test('the value is the middle of the cheapest offers', () => {
  const rate = (currency) => ({ exalted: 1, divine: 300 })[currency] ?? null;
  const offer = (amount, currency = 'exalted') => ({ amount, currency });
  assert.deepEqual(estimate([offer(10), offer(1), offer(12), offer(11), offer(13), offer(1, 'divine')], rate), { price: 11, low: 1, high: 13, count: 5 });
  assert.deepEqual(estimate([offer(4), offer(6)], rate), { price: 5, low: 4, high: 6, count: 2 });
  assert.equal(estimate([offer(5, 'unknown')], rate), null);
  assert.equal(estimate([], rate), null);
});

test('ages are short', () => {
  const minute = 60_000;
  assert.deepEqual([10, minute, 59 * minute, 60 * minute, 47 * 60 * minute, 49 * 60 * minute].map(formatAge), ['just now', '1 min', '59 min', '1 h', '1 day', '2 days']);
});
