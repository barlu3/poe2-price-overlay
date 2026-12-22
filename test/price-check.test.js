import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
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
};

async function setUp(t, options) {
  const mock = await startMockTrade(options);
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'trade-'));
  t.after(async () => {
    await mock.close();
    await rm(cacheDir, { recursive: true });
  });
  const open = () => new TradeSite({ fetch, base: mock.url, userAgent: 'test', cacheDir });
  const site = open();
  const check = new PriceCheck(site);
  const run = async (lines, { dataset = DATASET, signal } = {}) => {
    const steps = [];
    await check.run(await check.identify(lines), { league: LEAGUE, dataset, signal, onStep: (step) => steps.push(step) });
    return steps;
  };
  const asked = (part) => mock.requests.filter((request) => request.path.includes(part));
  return { mock, site, check, run, asked, open };
}

test('shows the value and the newest offers for an item, step by step', async (t) => {
  const { run, asked } = await setUp(t);
  const steps = await run(items.uniqueHelmet);
  assert.deepEqual(steps.map((step) => ['kind', 'value', 'offers'].filter((name) => name in step).length), [1, 2, 3]);

  const last = steps.at(-1);
  assert.equal(last.total, 23);
  assert.deepEqual(last.value, { price: 600, low: 600, high: 900, count: 5 }); // 2, 2, 2, 2 and 3 divine
  assert.equal(last.order, 'newest');
  assert.equal(last.offers.length, 6);
  assert.ok(last.offers.every((offer, i) => i === 0 || offer.listedAt <= last.offers[i - 1].listedAt));
  assert.ok(Date.now() - last.offers[0].listedAt < 5 * 60_000);
  assert.match(last.page, /\/trade2\/search\/poe2\/Test%20League\/q1$/);

  const [cheapest, newest] = asked('/search/');
  assert.equal(cheapest.path, '/api/trade2/search/poe2/Test%20League');
  assert.deepEqual(cheapest.body.sort, { price: 'asc' });
  assert.deepEqual(newest.body.sort, { indexed: 'desc' });
  assert.equal(cheapest.headers['user-agent'], 'test');
});

test('one search is enough when there are only a few offers', async (t) => {
  const offers = () => [
    { amount: 5, currency: 'exalted', minutes: 90 },
    { amount: 1, currency: 'annul', minutes: 2 },
  ];
  const { run, asked } = await setUp(t, { offers });
  const last = (await run(items.uniqueHelmet)).at(-1);
  assert.equal(asked('/search/').length, 1);
  assert.deepEqual(last.offers.map(({ amount, name, picture }) => [amount, name, picture]), [
    [1, 'Orb of Annulment', 'annul.png'],
    [5, 'ex', 'ex.png'],
  ]);
  // An Orb of Annulment is no display currency. Its value comes from the exchange.
  assert.deepEqual([last.value.low, last.value.high], [5, 12]);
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
  assert.equal(last.order, 'cheapest');
  assert.equal(last.offers.length, 6);
  assert.equal(last.offers[0].amount, 2);
});

test('explains a lockout, and asks nothing until it is over', async (t) => {
  const { run, mock, check } = await setUp(t);
  await check.prepare();
  mock.limit = 60;
  await assert.rejects(run(items.uniqueHelmet), (error) => error instanceof TradeError && error.retryIn >= 60 && /no more searches/.test(error.message));
  const before = mock.requests.length;
  await assert.rejects(run(items.uniqueHelmet), TradeError);
  assert.equal(mock.requests.length, before);
});

test('stops when the player moves on', async (t) => {
  const { run, asked } = await setUp(t);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(run(items.uniqueHelmet, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(asked('/search/').length, 0);
});

test('keeps the lists of names for a day', async (t) => {
  const { site, open, asked, mock } = await setUp(t);
  await site.lists();
  await open().lists();
  assert.equal(asked('/data/').length, 3);

  const tomorrow = open();
  tomorrow.now = () => Date.now() + 86_400_000;
  mock.limit = 60;
  assert.ok((await tomorrow.lists()).items.length, 'old names are used if there are no new ones');
});

test('passes on what the site has to say', async (t) => {
  const site = new TradeSite({
    fetch: async () => Response.json({ error: { code: 2, message: 'Unknown item name' } }, { status: 400 }),
    base: 'http://mock',
    cacheDir: tmpdir(),
  });
  await assert.rejects(site.search(LEAGUE, {}, {}), /The trade site said: Unknown item name/);
  const blocked = new TradeSite({ fetch: async () => new Response('<html>', { status: 403 }), base: 'http://mock', cacheDir: tmpdir() });
  await assert.rejects(blocked.search(LEAGUE, {}, {}), /refused the request \(403\)/);
  t.diagnostic('done');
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
