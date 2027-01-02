import assert from 'node:assert/strict';
import test from 'node:test';
import { TooComplexError, TradeError, TradeSite } from '../src/trade/site.js';
import { startMockTrade } from './mock-trade.js';

const LEAGUE = 'Test League';
const QUERY = { stats: [], filters: { trade_filters: { filters: {} } } };

async function setUp(t, options) {
  const mock = await startMockTrade(options);
  t.after(() => mock.close());
  return { mock, site: new TradeSite({ fetch, base: mock.url }) };
}

test('reads what an offer is, whether the site sends its modifiers as text or as objects', async (t) => {
  const offers = () => [
    {
      amount: 3, currency: 'divine', minutes: 5, type: 'Flaming Ruby Ring of the Lynx', base: 'Ruby Ring', seller: 'Mira',
      mods: ['+31% to Lightning Resistance', '+80 to maximum Life', '+4 to Spirit'], tiers: [['S3'], ['P2', 'P5'], ['P0']],
      stats: ['sanctum.stat_3', 'rune.stat_4', 'desecrated.stat_1', 'explicit.stat_2', 'explicit.stat_5'], runes: ['+12% to Cold Resistance'], properties: { 'Evasion Rating': 637 },
    },
  ];
  const { site } = await setUp(t, { offers });
  const [offer] = await site.offers(await site.search(LEAGUE, QUERY));
  assert.deepEqual([offer.amount, offer.currency, offer.isCorrupted], [3, 'divine', false]);
  assert.ok(Math.abs(Date.now() - offer.listedAt - 5 * 60_000) < 5000);
  assert.deepEqual([offer.account, offer.seller, offer.type, offer.base], ['Mira#1234', 'Mira', 'Flaming Ruby Ring of the Lynx', 'Ruby Ring']);
  assert.deepEqual([offer.itemLevel, offer.gemLevel, offer.stats], [82, null, ['explicit.stat_2', 'explicit.stat_5', 'desecrated.stat_1', 'sanctum.stat_3']], 'but no runes, which anybody can add');
  assert.deepEqual(offer.properties, ['Evasion Rating: 637']);
  assert.deepEqual(offer.mods, [
    { text: '+31% to Lightning Resistance', source: 'explicit', tiers: [3] },
    { text: '+80 to maximum Life', source: 'explicit', tiers: [2, 5] },
    { text: '+4 to Spirit', source: 'explicit', tiers: [] }, // the only tier of an essence isn't one
    { text: '+12% to Cold Resistance', source: 'added', tiers: [] },
  ]);
});

test('reads what kind of item an offer is', async (t) => {
  const kinds = [{ rarity: 'Rare' }, { rarity: 'Unique' }, { frameType: 3 }, { corrupted: true, duplicated: true }, { mirrored: true, sanctified: true }];
  const offers = () => [...kinds.map((item, i) => ({ amount: 1 + i, currency: 'exalted', minutes: 5, item })), { amount: 9, currency: 'exalted', minutes: 5, properties: { Level: '19 (Max)', '[Quality]': '+20%' } }];
  const { site } = await setUp(t, { offers });
  const read = await site.offers(await site.search(LEAGUE, QUERY));
  assert.deepEqual(
    read.slice(0, 5).map(({ isUnique, isCorrupted, isMirrored, isSanctified }) => [isUnique, isCorrupted, isMirrored, isSanctified]),
    [[false, false, false, false], [true, false, false, false], [true, false, false, false], [false, true, true, false], [false, false, true, true]],
  );
  assert.deepEqual([read[5].gemLevel, read[5].quality, read[0].quality], [19, 20, null]);
});

test('gives ten offers at a time, the cheapest first', async (t) => {
  const { site } = await setUp(t, { offers: () => Array.from({ length: 23 }, (_, i) => ({ amount: 23 - i, currency: 'exalted', minutes: 1 })) });
  const found = await site.search(LEAGUE, QUERY);
  const parts = await Promise.all([0, 1, 2, 3].map((part) => site.offers(found, { part })));
  assert.deepEqual(parts.map((part) => part.map(({ amount }) => amount)), [
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    [11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    [21, 22, 23],
    [],
  ]);
});

test('leaves out an extra search when they are running out', async (t) => {
  const { site, mock } = await setUp(t);
  Object.assign(mock, { rule: '100:60:60', state: '60:60:0' });
  assert.ok(await site.search(LEAGUE, QUERY));
  assert.equal(await site.search(LEAGUE, { ...QUERY, name: 'another' }, { share: 0.5 }), null);
  assert.ok(await site.search(LEAGUE, { ...QUERY, name: 'another' }));
  assert.equal(mock.requests.length, 2);
  assert.ok(await site.search(LEAGUE, QUERY, { share: 0.5 }), 'what is already known costs nothing');
});

/** A site that allows five requests in ten seconds, and when they were sent. Waiting hardly takes time. */
function onClock({ pause = async () => {}, nap = () => new Promise((resolve) => setTimeout(resolve, 20)) } = {}) {
  const clock = { now: 0, sent: [] };
  const answer = async () => {
    clock.sent.push(clock.now);
    const used = clock.sent.filter((time) => time > clock.now - 10_000).length;
    await pause();
    return Response.json({ id: 'q', result: [], total: 0 }, { headers: { 'X-Rate-Limit-Rules': 'Ip', 'X-Rate-Limit-Ip': '5:10:60', 'X-Rate-Limit-Ip-State': `${used}:10:0` } });
  };
  const sleep = async (ms, _, { signal }) => {
    const end = clock.now + ms;
    await nap();
    if (!signal.aborted) clock.now = Math.max(clock.now, end);
  };
  return { clock, site: new TradeSite({ fetch: answer, base: 'http://mock', now: () => clock.now, sleep }) };
}

test('waits for its turn if that takes only seconds', async () => {
  const { clock, site } = onClock();
  for (let i = 0; i < 5; i++) assert.ok(await site.search(LEAGUE, { i }));
  assert.deepEqual(clock.sent, [0, 0, 0, 0, 11_000], 'one of the five is kept for the browser');
});

test('reads the offers around any place in the list', async (t) => {
  const { site } = await setUp(t, { offers: () => Array.from({ length: 25 }, (_, i) => ({ amount: 1 + i, currency: 'exalted', minutes: 1 })) });
  const found = await site.search(LEAGUE, QUERY);
  const from = async (place) => (await site.offers(found, { from: place })).map(({ amount }) => amount);
  assert.deepEqual(await from(7), [8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  assert.deepEqual(await from(20), [21, 22, 23, 24, 25]);
});

test('never waits with a search that is only nice to have', async () => {
  const { clock, site } = onClock();
  const found = [];
  for (let i = 0; i < 5; i++) found.push(Boolean(await site.search(LEAGUE, { i }, { share: 0.5 })));
  assert.deepEqual([found, clock.now], [[true, true, true, false, false], 0]);
});

test('requests that wait at the same time don’t all take the same turn', async () => {
  const { clock, site } = onClock();
  await site.search(LEAGUE, {}); // what the site allows is known after the first answer
  await Promise.all([1, 2, 3, 4, 5].map((i) => site.search(LEAGUE, { i })));
  assert.deepEqual(clock.sent, [0, 0, 0, 0, 11_000, 11_000]);
});

test('the first answer lets the others go at once, also those that are only nice to have', async () => {
  const after = (ms) => () => new Promise((resolve) => setTimeout(resolve, ms));
  const { clock, site } = onClock({ pause: after(20), nap: after(100) });
  await Promise.all([1, 1, 0.5].map((share, i) => site.search(LEAGUE, { i }, { share })));
  assert.deepEqual(clock.sent, [0, 0, 0]);
});

test('without room for more offers, there are none', async (t) => {
  const { site, mock } = await setUp(t, { offers: () => Array.from({ length: 13 }, (_, i) => ({ amount: 1 + i, currency: 'exalted', minutes: 1 })) });
  Object.assign(mock, { rule: '100:60:60', state: '60:60:0' });
  const found = await site.search(LEAGUE, QUERY);
  assert.equal((await site.offers(found)).length, 10);
  assert.deepEqual(await site.offers(found, { part: 1, share: 0.5 }), []);
  assert.equal((await site.offers(found, { part: 1 })).length, 3, 'asked again, as that wasn’t an answer');
});

/** A site that gives this answer to everything, and what the log then says. */
function answering(answer, options) {
  const log = [];
  return { log, site: new TradeSite({ fetch: async () => (answer instanceof Response ? answer : Response.json(answer, options)), base: 'http://mock', log: (message) => log.push(message) }) };
}

test('passes on what the site has to say', async () => {
  const unknown = answering({ error: { code: 2, message: 'Unknown item name' } }, { status: 400 });
  await assert.rejects(unknown.site.search(LEAGUE, { name: 'Nothing' }), (error) => error instanceof TradeError && /The trade site said: Unknown item name/.test(error.message));
  assert.match(unknown.log.join(), /400 Unknown item name for .*Test%20League \(limits per \?\) \{"name":"Nothing"\}/, 'with what it was asked');
  // Tells whether the site knew the player.
  const known = answering({ error: { code: 2, message: 'Nope' } }, { status: 400, headers: { 'X-Rate-Limit-Rules': 'Ip,Account' } });
  await assert.rejects(known.site.search(LEAGUE, {}));
  assert.match(known.log.join(), /\(limits per Ip,Account\)/);
  await assert.rejects(answering(new Response('<html>', { status: 403 })).site.search(LEAGUE, {}), /refused the request \(403\)/);
  await assert.rejects(answering({ error: { code: 2, message: 'Query is too complex. Please reduce the amount of filters used.' } }, { status: 400 }).site.search(LEAGUE, {}), TooComplexError);
});

test('one offer that it can’t read costs only that offer', async () => {
  const good = { listing: { price: { amount: 5, currency: 'exalted' }, indexed: '2026-12-22T10:00:00Z', account: { name: 'Seller#1234' } }, item: { explicitMods: ['+5 to Strength'] } };
  const odd = { ...good, item: { explicitMods: [{ somethingNew: true }] } };
  const found = { id: 'q', ids: ['1', '2', '3', '4'] };
  const { site, log } = answering({ result: [odd, good, null, { ...good, listing: { price: null } }] });
  assert.deepEqual((await site.offers(found)).map(({ amount }) => amount), [5]);
  assert.match(log.join(), /can't read .*somethingNew/);
  assert.doesNotMatch(log.join(), /Seller/, 'who sells it is nobody’s business');
  await assert.rejects(answering({ result: [odd, odd] }).site.offers(found), (error) => error instanceof TradeError && /has changed/.test(error.message));
});

test('says so if the site’s answers aren’t what they were', async () => {
  for (const answer of [{ id: 'q', total: 3, items: [] }, { id: 'q', result: [] }]) await assert.rejects(answering(answer).site.search(LEAGUE, {}), /has changed/);
  await assert.rejects(answering({ items: [] }).site.offers({ id: 'q', ids: ['1'] }), /has changed/);
});
