import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { demandAt, estimate, formatAge, howManyCheap } from '../src/trade/estimate.js';
import { PriceCheck } from '../src/trade/price-check.js';
import { TradeSite } from '../src/trade/site.js';
import * as items from './items.js';
import { onSale, startMockTrade, textOf } from './mock-trade.js';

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
  const clock = { now: Date.now() };
  const log = [];
  const check = new PriceCheck({ names: items.names, tiers: items.tiers, site: new TradeSite({ fetch, base: mock.url, log: (line) => log.push(line) }), base: mock.url, now: () => clock.now });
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
  /** What each search asked for, by the text of the modifiers. */
  const searches = () =>
    asked('/search/').map(({ body: { query } }) => ({
      ...Object.fromEntries(query.stats.flatMap(({ filters }) => filters).map(({ id, value }) => [textOf.get(id), value.min])),
      ...query.filters.equipment_filters?.filters,
    }));
  return { mock, check, run, edited, asked, searches, clock, log };
}

/** The search in the address of a page. */
const searchOn = (page) => JSON.parse(new URL(page).searchParams.get('q'));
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
  assert.deepEqual([step.kind, step.basis, step.traits.length], ['similar', { by: 'near', count: 3 }, 6]);
  assert.deepEqual(step.traits.slice(0, 3).map(({ words, least }) => [words, least]), [
    ['20% increased Rarity of Items found', '18% increased Rarity of Items found'],
    ['+26% total to Chaos Resistance', '+23% total to Chaos Resistance'],
    ['30% increased Movement Speed', '30% increased Movement Speed'],
  ]);
  assert.deepEqual(searchOn(step.page).query.stats[0].filters.map(({ id }) => textOf.get(id)), [
    '#% increased Rarity of Items found', '#% total to Chaos Resistance', '#% increased Movement Speed',
  ]);
  // The more it asks for, the less there is. Without having looked, it's better to ask for a bit less.
  assert.deepEqual((await run(items.rareRing, { offersInPanel: false }))[0].basis, { by: 'close', count: 4 });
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

test('estimates the value of a rare item from the cheapest that match, step by step', async (t) => {
  const market = [like(0.7, 10), like(0.85, 20), like(1, 50), like(0.92, 60), like(1.1, 80), ...repeat(7, (i) => like(1, 100 + i)), like(1, 90, { minutes: 5000 })];
  const { run, searches } = await setUp(t, { offers: onSale(market) });
  const steps = await run(RING);
  assert.deepEqual(steps.map((step) => ['kind', 'value', 'found'].filter((name) => name in step).length), [1, 3]);
  assert.deepEqual(steps.map(({ isSearching }) => isSearching), [true, false]);
  const last = steps.at(-1);
  assert.deepEqual([last.total, last.closest, last.looked], [11, null, undefined]);
  assert.deepEqual(last.value, { price: 60, low: 50, high: 80, count: 3, isMost: false, trust: 'medium' }, 'not 20, as the two cheapest have less than 90%');
  assert.deepEqual(last.basis, { by: 'near', count: 2 });

  assert.deepEqual(searches(), [{ '#% total Elemental Resistance': 81, '+# total maximum Life': 108 }]);
  assert.deepEqual(last.found.map(({ amount, match, isMatch }) => [amount, Math.round(match * 100), isMatch]).slice(0, 4), [[50, 100, true], [60, 92, true], [80, 110, true], [90, 100, true]]);
  assert.deepEqual([last.found.length, last.fresh], [11, 10], 'all of them, and all but one from the last day');
});

test('the more there are, the more of them decide the price', async (t) => {
  const { run, asked } = await setUp(t, { offers: () => repeat(40, (i) => like(1, 10 + i)) });
  const { value } = (await run(RING)).at(-1);
  assert.deepEqual([value.price, value.low, value.high, value.count], [14.5, 10, 19, 10], 'the cheapest quarter');
  assert.equal(asked('/fetch/').length, 1);

  // Up to thirty are few enough to list them all.
  const some = await setUp(t, { offers: () => repeat(23, (i) => like(1, 10 + i)) });
  assert.equal((await some.run(RING)).at(-1).found.length, 23);
  assert.equal(some.asked('/fetch/').length, 3);

  // There can be too many to look at all of them. Then ten each from the start, the middle and the end will do.
  const plain = await setUp(t, { offers: () => repeat(300, (i) => ({ amount: 1 + i, currency: 'exalted', minutes: 60, mods: ['+5 to Strength'] })) });
  const last = (await plain.run(ring('15% increased light radius'))).at(-1);
  assert.deepEqual([last.total, last.value.count, last.value.low, last.value.high, last.value.price], [300, 75, 1, 80, 35.5]);
  assert.equal(plain.asked('/fetch/').length, 3);
});

test('the browser gets to see the same offers', async (t) => {
  const { run, asked } = await setUp(t);
  const last = (await run(items.uniqueHelmet)).at(-1);
  assert.equal(asked('/search/')[0].path, '/api/trade2/search/poe2/Test%20League');
  assert.deepEqual(asked('/search/')[0].body, searchOn(last.page));
});

test('without the site’s totals, the app finds out itself which offers match', async (t) => {
  // Of all that have enough fire resistance and life by themselves, every fourth has enough in total.
  const offer = (i) => ({ amount: 1 + i, currency: 'exalted', minutes: 60, mods: ['+75% to Fire Resistance', '+100 to maximum Life', ...(i % 4 === 3 ? ['+10% to Cold Resistance', '+5 to Strength'] : [])] });
  const { mock, run, searches } = await setUp(t, { offers: () => repeat(40, offer) });
  mock.refuses = (id) => id.startsWith('pseudo.');
  const last = (await run(RING)).at(-1);
  assert.deepEqual(searches(), [
    { '#% total Elemental Resistance': 81, '+# total maximum Life': 108 },
    { '#% to Fire Resistance': 72, '# to maximum Life': 96 },
  ], 'a bit less of the single ones, as others can add to them');
  assert.deepEqual([last.total, last.isAbout, last.looked, last.fresh], [10, true, 20, undefined], 'five of the twenty it looked at, so about ten of all');
  assert.deepEqual([last.value.price, last.value.low, last.value.high, last.value.count], [8, 4, 12, 3]);
  assert.deepEqual(last.found.map(({ amount }) => amount), [4, 8, 12, 16, 20]);
  const [all] = searchOn(last.page).query.stats;
  assert.deepEqual(all.filters.map(({ id }) => textOf.get(id)), ['#% total Elemental Resistance', '+# total maximum Life'], 'the browser may get them, as the player can sign in there');
});

/** What else a search asks for. */
const othersIn = ({ body: { query } }) => Object.values(query.filters).flatMap(({ filters }) => Object.keys(filters));

test('leaves out all that it can check itself if the site refuses more', async (t) => {
  const odd = [{ corrupted: true }, { duplicated: true }, { sanctified: true }, { rarity: 'Unique' }].map((item, i) => like(1, 1 + i, { item }));
  const market = [...odd, like(1, 10, { seller: 'Mira' }), like(1, 11, { seller: 'Mira' }), like(1, 12), like(0.7, 13), like(1, 14), like(1, 15)];
  const { mock, run, asked, searches, log } = await setUp(t, { offers: () => market });
  mock.room = 3;
  const last = (await run(RING)).at(-1);
  assert.deepEqual(searches().map((search) => Object.keys(search)), [
    ['#% total Elemental Resistance', '+# total maximum Life'],
    ['#% to Fire Resistance', '# to maximum Life'],
    ['#% to Fire Resistance', '# to maximum Life'],
  ]);
  assert.deepEqual(asked('/search/').map(othersIn), [...Array(2).fill(['collapse', 'corrupted', 'mirrored', 'sanctified', 'category', 'rarity']), ['category']]);
  assert.deepEqual([last.problem, last.isShort, last.total, last.isAbout, last.isPartial], [undefined, false, 4, false, false]);
  assert.deepEqual(last.found.map(({ amount }) => amount), [10, 12, 14, 15], 'one of each seller, and none that are of another kind');
  assert.match(log.at(-1), /takes 2 of 2 modifiers and nothing else, complexity 5/);
});

test('then leaves out the less important modifiers', async (t) => {
  const mods = ['+90 to maximum Life', '+40% to Cold Resistance'];
  const all = [...mods, '+30% to Chaos Resistance', '+150 to maximum Mana', '20% increased Rarity of Items found'];
  // Every fifth has everything, and those that come first have only a part of it.
  const { mock, run, asked } = await setUp(t, { offers: () => repeat(60, (i) => ({ amount: 1 + i, currency: 'exalted', minutes: 60, mods: i % 5 === 4 ? all : [...mods, '+30% to Chaos Resistance'] })) });
  mock.room = 3;
  const last = (await run(ring(...all.map((text) => text.toLowerCase())))).at(-1);
  const sizes = asked('/search/').map(({ body }) => body.query.stats[0].filters.length);
  assert.deepEqual(sizes, [4, 4, 4, 2], 'half as many');
  assert.deepEqual([last.isPartial, last.isAbout, last.value.trust, last.closest], [true, true, 'low', null], 'those that are close to it haven’t even been seen');
  assert.deepEqual([last.value.low, last.total, last.looked], [5, 12, 20]);
});

test('doesn’t claim to have seen all if there are more than it looked at', async (t) => {
  const { mock, run } = await setUp(t, { offers: () => repeat(80, (i) => like(i === 20 ? 1 : 0.7, 1 + i)) });
  mock.room = 3;
  const last = (await run(RING)).at(-1);
  assert.deepEqual([last.total, last.isAbout, last.looked, last.value.isMost], [2, true, 50, false], 'one of fifty, so about two of eighty');
  assert.deepEqual([last.fresh, last.found[0].isMatch, last.found[1].isMatch, last.value.count], [undefined, true, false, 1]);
});

test('keeps to what the site refused, but not for long', async (t) => {
  const { mock, run, asked, clock } = await setUp(t);
  const count = async (lines) => {
    const before = asked('/search/').length;
    const last = (await run(lines)).at(-1);
    return [asked('/search/').length - before, last.problem];
  };
  mock.room = 1;
  const [refused, problem] = await count(RING);
  assert.equal(refused, 3);
  assert.match(problem, /refuses even small searches\. .* asks again in 15 minutes at the earliest\.$/);
  // Every refused search counts towards the few that the site allows.
  clock.now += 14.5 * 60_000;
  const [again, same] = await count(ring('+100 to maximum life', '+80% to cold resistance', '+30% to chaos resistance'));
  assert.equal(again, 0);
  assert.match(same, /in a minute at/);

  // After that, a check costs one refused search at most, and tries a bit more than the one before.
  clock.now += 60_000;
  assert.equal((await count(RING))[0], 1);
  clock.now += 15 * 60_000;
  mock.room = Infinity;
  const sizes = [];
  for (let i = 0; i < 4; i++) {
    const [, nothing] = await count(ring(`+${100 + 10 * i} to maximum life`, '+80% to cold resistance'));
    const { body } = asked('/search/').at(-1);
    sizes.push([nothing, othersIn({ body }).length > 1, body.query.stats[0].filters.some(({ id }) => id.startsWith('pseudo.'))]);
  }
  assert.deepEqual(sizes, [[undefined, false, false], [undefined, true, false], [undefined, true, true], [undefined, true, true]]);
});

test('one that is refused again leaves the others alone', async (t) => {
  const { mock, run, asked, clock } = await setUp(t);
  mock.refuses = (id) => id.startsWith('pseudo.');
  const count = async (life) => {
    const before = asked('/search/').length;
    assert.equal((await run(ring(`+${life} to maximum life`, '+80% to cold resistance'))).at(-1).problem, undefined);
    return asked('/search/').length - before;
  };
  assert.deepEqual([await count(100), await count(110)], [2, 1]);
  clock.now += 15 * 60_000;
  assert.deepEqual([await count(120), await count(130)], [2, 1], 'refused once more, and then not tried for a while');
});

test('asks again right after the player has signed in', async (t) => {
  const { mock, check, run, edited, asked } = await setUp(t);
  mock.wantsLogin = true;
  const refused = (await run(RING)).at(-1);
  assert.deepEqual([refused.isRefused, refused.isSearching], [true, false]);
  const own = (await edited(RING, (edits) => edits.lines.forEach((line, i) => (line.isOn = i === 0)))).steps.at(-1);
  assert.equal(own.isRefused, true, 'the same for the player’s own search');

  mock.wantsLogin = false;
  const before = asked('/search/').length;
  assert.equal((await run(RING)).at(-1).isRefused, true);
  assert.equal(asked('/search/').length, before);
  check.forgetLimits();
  const last = (await run(RING)).at(-1);
  assert.equal(last.problem, undefined);
  assert.equal(othersIn(asked('/search/').at(-1)).length > 1, true, 'with everything again');
});

test('only a refusal is something that signing in helps with', async (t) => {
  const { mock, run } = await setUp(t);
  mock.limit = 60;
  const last = (await run(RING)).at(-1);
  assert.deepEqual([typeof last.problem, last.isRefused], ['string', false]);
});

test('for a unique, its name will do', async (t) => {
  const rolled = (amount, mana, item) => ({ amount, currency: 'exalted', minutes: 60, mods: [`+${mana} to maximum Mana`, '18% increased Rarity of Items found'], item: { rarity: 'Unique', ...item } });
  const { mock, run, asked } = await setUp(t, { offers: () => [rolled(1, 80), ...repeat(9, (i) => rolled(2 + i, i < 5 ? 51 : 85, { corrupted: true }))] });
  mock.room = 0;
  const last = (await run(items.uniqueHelmet)).at(-1);
  const { query } = asked('/search/').at(-1).body;
  assert.deepEqual([query.name, query.type, query.stats, query.filters], ["Atziri's Disdain", 'Gold Circlet', [{ type: 'and', filters: [] }], {}]);
  assert.deepEqual([last.problem, last.total, last.value.low], [undefined, 4, 7], 'it has to be corrupted and to have rolled as well');
});

test('looks more closely when there is plenty to choose from', async (t) => {
  // 200 have enough of what carries the price, and 20 of them of the third modifier as well.
  const { run, searches } = await setUp(t, { offers: (query) => repeat(query.stats[0].filters.length > 2 ? 20 : 200, (i) => like(1, 10 + i)) });
  const steps = await run(RING);
  assert.deepEqual(searches().map((search) => search['#% increased Mana Regeneration Rate']), [undefined, 18]);
  assert.deepEqual(steps.at(-1).basis, { by: 'near', count: 3 });
  assert.deepEqual(steps.filter(({ value }) => value).map(({ total }) => total), [200, 20], 'the first value shows while the next search is on its way');
});

test('if nothing matches, there is no price, only what those cost that come closest', async (t) => {
  const market = [like(0.62, 5), like(0.75, 200), like(0.7, 50), like(0.65, 20), like(0.78, 300)];
  const { run, searches } = await setUp(t, { offers: onSale(market) });
  const last = (await run(RING)).at(-1);
  assert.deepEqual(searches().map((search) => search['#% total Elemental Resistance']), [81, 72, 54]);
  assert.deepEqual([last.total, last.value, last.demand, last.isSearching], [0, null, null, false]);
  assert.deepEqual([last.closest.low, last.closest.high, last.closest.count], [50, 300, 3]);
  assert.deepEqual(last.found.map(({ amount }) => amount), [300, 200, 50, 20, 5], 'the closest first, not the cheapest');
  assert.ok(last.found.every(({ isMatch }) => !isMatch));
  assert.deepEqual(last.basis, { by: 'wide', count: 2 }, 'the search that finds these');
  assert.deepEqual(searchOn(last.page).query.stats[0].filters.map(({ value }) => value.min), [54, 72]);
});

test('goes no further out than it has to', async (t) => {
  const { run, searches } = await setUp(t, { offers: onSale([like(0.85, 40), like(0.82, 60), like(0.8, 50), like(0.7, 10)]) });
  const last = (await run(RING)).at(-1);
  assert.equal(searches().length, 2);
  assert.deepEqual([last.total, last.closest.low, last.closest.high, last.basis.by], [0, 40, 60, 'close']);
});

test('comes back to what was enough if the next closer look finds too little', async (t) => {
  const { run, searches } = await setUp(t, { offers: (query) => repeat(query.stats[0].filters.length > 2 ? 2 : 200, (i) => like(1, 10 + i)) });
  const last = (await run(RING)).at(-1);
  assert.deepEqual(searches().map((search) => Object.keys(search).length), [2, 3]);
  assert.deepEqual([last.total, last.basis, last.closest], [200, { by: 'near', count: 2 }, null]);
});

test('never searches more than three times for a value', async (t) => {
  const { run, searches } = await setUp(t, { offers: () => repeat(100, (i) => like(1, 10 + i)) });
  await run([...RING, ...ring('+20 to strength', '+20 to dexterity', '+20 to intelligence', '12% increased cold damage').slice(3).map((line) => ({ ...line, startsSection: false }))]);
  assert.equal(searches().length, 3);
});

test('with only one or two that match, the value is between these and the next closest', async (t) => {
  const { run, searches } = await setUp(t, { offers: onSale([like(1, 500), like(0.95, 900), like(0.85, 80), like(0.8, 45), like(0.82, 100), like(0.7, 5)]) });
  const steps = await run(RING);
  const last = steps.at(-1);
  assert.equal(last.total, 2);
  assert.deepEqual(last.value, { price: 150, low: 500, high: 900, count: 2, isMost: false, trust: 'low' }, 'most that match are still there because they cost too much');
  assert.deepEqual([last.closest.low, last.closest.high, last.closest.count], [45, 100, 3]);
  assert.deepEqual(last.found.map(({ amount, isMatch }) => [amount, isMatch]), [[500, true], [900, true], [80, false], [100, false], [45, false]]);
  assert.deepEqual([searches().length, last.basis.by], [2, 'close']);
  const [{ value }] = steps.filter((step) => step.value);
  assert.deepEqual([value.price, value.isMost], [500, true], 'what there is to say before the second search');
});

test('without any others, it’s only certain that the item is worth no more', async (t) => {
  const { run } = await setUp(t, { offers: onSale([like(1, 500), like(0.95, 900), like(0.5, 5)]) });
  const { value, closest, found } = (await run(RING)).at(-1);
  assert.deepEqual([value.price, value.isMost, closest, found.length], [500, true, null, 2]);
  // Nobody pays more for one of two things that are the same.
  const gems = await setUp(t, { offers: () => [{ amount: 12, currency: 'exalted', minutes: 5 }, { amount: 5, currency: 'exalted', minutes: 5 }] });
  const last = (await gems.run(items.gem)).at(-1);
  assert.deepEqual([last.value.price, last.value.isMost, gems.searches().length], [5, true, 1]);
});

test('says whether there is demand at that value', async (t) => {
  const DAY = 24 * 60;
  const last = async (market, item = RING) => (await (await setUp(t, { offers: onSale(market) })).run(item)).at(-1);
  const others = repeat(9, (i) => like(1, 80 + i, { minutes: 30 * DAY }));

  // The value is 60 in all of these, so it's the first two that count.
  const isFresh = await last([like(1, 50, { minutes: 60 }), like(0.9, 60, { minutes: 300 }), like(1.1, 70, { minutes: 700 }), ...others]);
  assert.deepEqual([isFresh.demand.level, isFresh.value.price, isFresh.total, isFresh.fresh], ['high', 60, 12, 3]);
  const minutesAgo = (time) => Math.round((Date.now() - time) / 60_000);
  assert.deepEqual([minutesAgo(isFresh.demand.newest), minutesAgo(isFresh.demand.oldest)], [60, 300]);

  const isStale = await last([like(1, 50, { minutes: 3 * DAY }), like(0.95, 60, { minutes: 5 * DAY }), like(1.1, 70, { minutes: 10 }), ...others]);
  assert.equal(isStale.demand.level, 'low');
  const { amount, name } = isStale.demand.proof;
  assert.deepEqual([amount, name], [60, 'ex'], 'the one that waits the longest');

  const isMixed = await last([like(1, 50, { minutes: 3 * DAY }), like(1, 60, { minutes: 300 }), like(1, 70, { minutes: 5 }), ...others]);
  assert.equal(isMixed.demand.level, 'medium');

  // A worse one that nobody wants says nothing about the item.
  assert.equal((await last([like(0.82, 50, { minutes: 9 * DAY }), like(1, 60, { minutes: 300 }), like(1, 70), like(1, 75)])).demand.level, 'high');

  assert.equal((await last([like(1, 50), like(1, 60)])).demand.level, null, 'two are too few');
  assert.equal((await last([like(1, 50, { minutes: 3 * DAY }), like(1, 60)])).demand.level, 'low', 'unless one of them was there for the taking');
  assert.equal((await last([like(0.7, 10, { minutes: 9 * DAY })])).demand, null);
  assert.equal((await last([])).demand, null);
});

test('says so for anything that is on sale', async (t) => {
  const DAY = 24 * 60;
  const demand = async (item, offers) => (await (await setUp(t, { offers })).run(item)).at(-1).demand;
  const old = { amount: 5, currency: 'exalted', minutes: 4 * DAY };
  assert.equal((await demand(items.gem, () => [old, ...repeat(3, (i) => ({ amount: 6 + i, currency: 'exalted', minutes: 5 }))])).level, 'low', 'one gem is like the other');

  // Its rolls are at 20% and 60%.
  const unique = (mana, rarity, amount, minutes) => ({ amount, currency: 'exalted', minutes, mods: [`+${mana} to maximum Mana`, `${rarity}% increased Rarity of Items found`] });
  const fresh = [unique(70, 15, 60, 30), unique(75, 16, 70, 90), unique(80, 17, 80, 200)];
  assert.equal((await demand(items.uniqueHelmet, onSale([unique(52, 11, 50, 9 * DAY), ...fresh]))).level, 'high', 'worse rolls don’t count');
  assert.equal((await demand(items.uniqueHelmet, onSale([unique(66, 15, 50, 9 * DAY), ...fresh]))).level, 'low');
});

test('says what fits the player’s own search costs, and whether it sells', async (t) => {
  const DAY = 24 * 60;
  const { edited } = await setUp(t, { offers: () => [like(0.3, 50, { minutes: 3 * DAY }), like(0.3, 60, { minutes: 2 * DAY }), like(1, 70), ...repeat(9, (i) => like(1, 80 + i))] });
  const last = async (change) => (await edited(RING, change)).steps.at(-1);
  const { value, demand } = await last(() => {});
  assert.deepEqual(value, { price: 60, low: 50, high: 70, count: 3, isMost: false }, 'whatever these have, they are what the player asked for');
  assert.deepEqual([demand.level, demand.proof.amount], ['low', 50]);
  assert.equal((await last((edits) => (edits.listed = 'week'))).demand, null, 'the old ones are missing there');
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
  const [offer] = (await run(items.craftedRing)).at(-1).found;
  assert.deepEqual([Math.round(offer.match * 100), offer.isMatch], [38, false]);
  assert.deepEqual(offer.totals, [{ text: '+36% total Elemental Resistance', mine: [96], difference: -60 }], 'mana comes from one modifier on both');
  const beside = (words) => {
    const { tiers, mine, difference } = offer.mods.findLast(({ text }) => text.includes(words));
    return [tiers.map(({ best, worst, of }) => [best, worst, of]), mine, difference];
  };
  assert.deepEqual(beside('maximum Mana'), [[[2, 2, 12]], [170], -14]);
  assert.deepEqual(beside('Lightning damage'), [[[3, 3, 9]], [1, 31], 8]);
  assert.deepEqual(beside('Rarity'), [[], null, undefined]);
  assert.deepEqual(offer.missing, ['+30% to Cold Resistance', 'Gain 50 Life per enemy killed', '+32% to Cold Resistance']);
});

test('a modifier that is on an offer twice counts once', async (t) => {
  const twice = { amount: 9, currency: 'exalted', minutes: 9, implicits: ['+28% to Cold Resistance'], mods: ['+40% to Cold Resistance', '+34% to Lightning Resistance'] };
  const { run } = await setUp(t, { offers: () => [twice] });
  const [offer] = (await run(items.craftedRing)).at(-1).found;
  assert.deepEqual(offer.mods.filter(({ text }) => /Cold/.test(text)).map(({ mine, difference }) => [mine, difference]), [[[62], 6], [[62], 6]], '68 against 62');
  assert.deepEqual(offer.totals.map(({ text, difference }) => [text, difference]), [['+102% total Elemental Resistance', 6]]);
});

test('the list says so if an offer has enough only thanks to its runes', async (t) => {
  // The site counts them in its totals.
  const { run } = await setUp(t, { offers: onSale([{ ...like(1, 5), mods: ['+70% to Cold Resistance', '+120 to maximum Life'], runes: ['+14% to Cold Resistance'] }, ...repeat(8, (i) => like(1, 40 + i))]) });
  const { total, found } = (await run(RING)).at(-1);
  assert.equal(total, 9);
  assert.deepEqual(found.slice(0, 2).map(({ amount, isMatch }) => [amount, isMatch]), [[5, false], [40, true]]);
});

test('compares a unique by where its rolls are between worst and best', async (t) => {
  // The helmet has 58 mana (20%) and 16% rarity (60%), so 40% on average.
  const helmet = (mana, rarity, amount) => ({ amount, currency: 'exalted', minutes: 9, mods: [`+${mana} to maximum Mana`, `${rarity}% increased Rarity of Items found`] });
  const market = [helmet(50, 10, 1), helmet(54, 14, 3), helmet(58, 16, 20), helmet(70, 15, 30), helmet(90, 20, 200), ...repeat(8, (i) => helmet(70, 17, 300 + i))];
  const { run, searches } = await setUp(t, { offers: onSale(market) });
  const last = (await run(items.uniqueHelmet)).at(-1);
  assert.deepEqual(searches()[0], { '# to maximum Mana': 54, '#% increased Rarity of Items found': 15 });
  assert.deepEqual([last.kind, last.basis], ['rolls', { by: 'close', count: 2 }]);
  assert.deepEqual(last.value, { price: 30, low: 20, high: 200, count: 3, isMost: false, trust: 'high' });
  assert.deepEqual(last.found.map(({ amount, match }) => [amount, Math.round(match * 100)]).slice(0, 4), [[20, 40], [30, 50], [200, 100], [300, 60]]);

  const worse = await setUp(t, { offers: onSale([helmet(52, 13, 3), helmet(60, 13, 20), helmet(50, 14, 5), helmet(50, 10, 1)]) });
  const none = (await worse.run(items.uniqueHelmet)).at(-1);
  assert.deepEqual([none.total, none.value, none.basis.by], [0, null, 'wide']);
  assert.deepEqual(none.found.map(({ amount, match }) => [amount, Math.round(match * 100)]), [[20, 28], [5, 20], [3, 18]]);
});

test('if a unique has rolls the app doesn’t know, the value is less certain', async (t) => {
  const { run } = await setUp(t);
  const unknown = structuredClone(DATASET);
  unknown.uniques.items[2].rolls.push('(5-9)% increased Something Nobody Knows');
  assert.equal((await run(items.uniqueHelmet, { dataset: unknown })).at(-1).value.trust, 'medium');
  assert.equal((await run(items.gem)).at(-1).value.trust, 'high');
  assert.equal((await run(items.waystone)).at(-1).value.trust, 'medium');
});

test('for a rare item it is less certain still, above all with few offers or an unknown modifier', async (t) => {
  const { run } = await setUp(t, { offers: () => repeat(12, (i) => like(1, 10 + i)) });
  assert.equal((await run(RING)).at(-1).value.trust, 'medium');
  assert.equal((await run([...RING, { ...RING.at(-1), text: '20% increased gizmo speed of the next league' }])).at(-1).value.trust, 'low');
  const few = await setUp(t, { offers: () => repeat(7, (i) => like(1, 10 + i)) });
  assert.equal((await few.run(RING)).at(-1).value.trust, 'low');
});

test('an item with nothing that buyers want is worth as much as any of its kind', async (t) => {
  const offers = () => repeat(100, (i) => ({ amount: 1 + i, currency: 'exalted', minutes: 60, mods: ['+5 to Strength'] }));
  const { run, searches } = await setUp(t, { offers });
  const last = (await run(ring('15% increased light radius'))).at(-1);
  assert.deepEqual([last.kind, last.traits, last.basis, last.value.price], ['similar', [], { by: 'any', count: 0 }, 13]);
  assert.deepEqual(searches(), [{}], 'nothing to be stricter about');
  // It could be worth more if the app knew what the modifier does.
  assert.equal((await run(ring('20% increased gizmo speed of the next league'))).at(-1).value.trust, 'low');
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
  assert.deepEqual(last.found.map(({ amount, name, picture }) => [amount, name, picture]).sort(([a], [b]) => a - b), [
    [1, 'annul', 'annul.png'],
    [1, 'Greater Orb of Transmutation', null],
    [5, 'ex', 'ex.png'],
  ]);
  // An Orb of Annulment is no display currency. Its value comes from the exchange.
  assert.deepEqual([last.value.low, last.value.high, last.value.count, last.value.trust], [5, 12, 2, 'high']);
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
  assert.deepEqual([last.total, last.value, last.found, last.basis.by, last.isSearching], [0, null, [], 'any', false]);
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
  assert.deepEqual([last.isShort, last.isSearching, last.value.price, last.found[0].amount], [true, false, 22, 10]);
});

test('a lockout costs only the live offers, and nothing is asked until it is over', async (t) => {
  const { run, mock } = await setUp(t);
  mock.limit = 60;
  for (let i = 0; i < 2; i++) {
    const last = (await run(items.uniqueHelmet)).at(-1);
    assert.match(last.problem, /no more searches for 6\d seconds/);
    assert.deepEqual([last.isSearching, last.seen.length, last.found], [false, 1, undefined]);
    assert.ok(last.page);
  }
  assert.equal(mock.requests.length, 1);
});

test('keeps the value when the site fails after that', async (t) => {
  const { run, mock } = await setUp(t, {
    offers(query) {
      const isSecond = query.stats[0].filters.length > 2;
      if (isSecond) mock.limit = 60; // for the request that asks what was found
      return repeat(isSecond ? 20 : 60, (i) => like(1, 10 + i, { minutes: isSecond ? 5 : 60 }));
    },
  });
  const last = (await run(RING)).at(-1);
  assert.deepEqual([last.value.price, last.isSearching], [17, false]);
  assert.match(last.problem, /no more searches/);
});

test('stops when the player moves on', async (t) => {
  const { run, asked } = await setUp(t);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(run(items.uniqueHelmet, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(asked('/search/').length, 0);
});

test('the value is the middle of the cheapest quarter', () => {
  const rate = (currency) => ({ exalted: 1, divine: 300 })[currency] ?? null;
  const offer = (amount, currency = 'exalted') => ({ amount, currency });
  const all = [offer(10), offer(1), offer(12), offer(11), offer(1, 'divine')];
  assert.deepEqual(estimate(all, 12, rate), { price: 10, low: 1, high: 11, count: 3 });
  assert.deepEqual(estimate(all, 20, rate), { price: 11, low: 1, high: 300, count: 5 }, 'a single cheap one matters less among more');
  assert.deepEqual(estimate(all, 20, rate, true), { price: 10, low: 1, high: 11, count: 3 }, 'nobody buys the dearer one of two that are the same');
  assert.deepEqual(estimate([offer(4), offer(6)], 23, rate), { price: 5, low: 4, high: 6, count: 2 });
  // Of only a few, most are still there because they cost too much.
  assert.deepEqual(estimate([offer(10), offer(4), offer(12), offer(11)], 4, rate), { price: 4, low: 4, high: 11, count: 3 });
  assert.equal(estimate([offer(5, 'unknown')], 1, rate), null);
  assert.equal(estimate([], 0, rate), null);
  assert.deepEqual([0, 1, 3, 12, 40, 100].map((total) => howManyCheap(total)), [0, 1, 3, 3, 10, 25]);
});

test('there is no demand if what costs no more has been waiting for days', () => {
  const HOUR = 60 * 60_000;
  const rate = (currency) => ({ exalted: 1 })[currency] ?? null;
  const offer = (amount, hours, currency = 'exalted') => ({ amount, currency, listedAt: -hours * HOUR });
  const level = (...offers) => demandAt(10, offers, rate, 0).level;
  assert.equal(level(offer(9, 60)), 'low');
  assert.equal(level(offer(11, 60)), null, 'waiting, but for more than it is worth');
  assert.equal(level(offer(5, 60, 'unknown')), null, 'nobody knows how much that is');
  assert.equal(level(offer(9, 3), offer(10, 4), offer(12, 900)), 'high');
  assert.equal(level(offer(9, 3), offer(10, 3), offer(10, 300)), 'medium', 'a single forgotten one doesn’t mean that nobody buys it');
  assert.equal(level(offer(9, 30), offer(10, 60), offer(10, 300)), 'low');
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
  assert.deepEqual(query.filters.misc_filters.filters, { mirrored: { option: 'false' }, sanctified: { option: 'false' } });
  assert.deepEqual(query.filters.trade_filters.filters.indexed, { option: '3days' });

  const last = steps.at(-1);
  assert.deepEqual([last.isEdited, last.isSearching, last.total, last.found.length], [true, false, 23, 20]);
  const [offer] = last.found;
  assert.deepEqual([offer.inBase, offer.type, offer.level], [600, 'Mock', 82]);
  assert.match(offer.seller, /^Seller/);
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
  assert.deepEqual(asked().map(({ id, value }) => [textOf.get(id), value.min]), [['+# total maximum Life', 135], ['# to maximum Life', 90]]);
  await edited(lines, change);
  assert.equal(asked().length, 2, 'it is remembered, and so is the answer');
});

test('then it adds up itself what the offers have in total', async (t) => {
  // Each has the 90 life that the site was asked for, but only every fourth the 135 in total.
  const life = (i) => ({ amount: 1 + i, currency: 'exalted', minutes: 60, mods: ['+90 to maximum Life', ...(i % 4 === 3 ? ['+25 to Strength'] : [])], runes: ['+40 to maximum Life'] });
  const { edited, mock } = await setUp(t, { offers: () => repeat(40, life) });
  mock.refuses = (id) => id.startsWith('pseudo.');
  const lines = ring('+90% to fire resistance', '+100 to maximum life', '+25 to strength');
  const only = (range) => (edits, filters) => edits.lines.forEach((line, i) => Object.assign(line, /total maximum Life/.test(filters[i].words) ? { isOn: true, ...range } : { isOn: false }));
  const last = async (range) => (await edited(lines, only(range))).steps.at(-1);
  const enough = await last({});
  assert.deepEqual([enough.isLoose, enough.total, enough.looked, enough.found.map(({ amount }) => amount)], [true, 40, 30, [4, 8, 12, 16, 20, 24, 28]], 'it stops when there are plenty');
  assert.deepEqual((await last({ min: null, max: 100 })).found.map(({ amount }) => amount), [1, 2, 3, 5, 6, 7, 9, 10]);
  const none = await last({ min: 145 });
  assert.deepEqual([none.total, none.looked, none.found], [40, 40, []]);
});

test('checks itself what the player ticked if the site refuses more than the modifiers', async (t) => {
  const market = [like(1, 1, { item: { corrupted: true } }), like(1, 2, { item: { rarity: 'Unique' } }), like(0.95, 3), like(0.7, 4), like(1, 5)];
  const { edited, mock, asked } = await setUp(t, { offers: () => market });
  mock.room = 3;
  const totals = (corrupted) => (edits, filters) => {
    edits.lines.forEach((line, i) => (line.isOn = /total/.test(filters[i].words) && line.min > 1));
    edits.corrupted = corrupted;
  };
  const found = async (corrupted) => (await edited(RING, totals(corrupted))).steps.at(-1).found.map(({ amount }) => amount);
  assert.deepEqual(await found('no'), [3, 5]);
  assert.deepEqual(othersIn(asked('/search/').at(-1)), ['category']);
  assert.deepEqual([await found('yes'), await found('any')], [[1], [1, 3, 5]]);
});

test('says why the player’s own search failed', async (t) => {
  const { edited, mock } = await setUp(t);
  mock.most = 0;
  const { steps } = await edited(items.uniqueHelmet, () => {});
  assert.deepEqual([steps.at(-1).isSearching, steps.at(-1).found], [false, []]);
  assert.match(steps.at(-1).problem, /too complex\. Try fewer filters/);
});

// A market of rings like RING, where 20% chaos resistance makes them three times as dear, and those
// without life cost half.
const addTo = (mods, more, factor) => ({ amount, ...offer }) => ({ ...offer, amount: Math.round(amount * factor), mods: [...mods(offer.mods), ...more] });
const PLAIN = repeat(120, (i) => like(0.6 + (i % 13) / 20, 100 + ((i * 7) % 120) * 5 + 10 * (i % 13)));
const MARKET = [
  ...PLAIN,
  ...PLAIN.map(addTo((mods) => mods, ['+20% to Chaos Resistance'], 3)),
  ...PLAIN.map(addTo((mods) => mods.toSpliced(1, 1), ['+90% to Lightning Resistance'], 0.5)),
];

/** Compares RING with what becomes of it, and returns the steps. */
async function compareOn({ check }, alternatives, { lines = RING, signal } = {}) {
  const steps = [];
  await check.compare(check.identify(lines, DATASET), alternatives.map((changes, i) => ({ id: i + 7, changes })), { league: LEAGUE, dataset: DATASET, signal, onStep: (step) => steps.push(step) });
  return steps;
}
/** The change that adds a modifier, as the player would choose it. */
function adding(check, words, value, lines = RING) {
  const { family } = check.optionsFor(check.identify(lines, DATASET)).more.find((option) => option.lines.join() === words);
  return { kind: 'with', family, values: [[value]] };
}

test('says what an item would be worth with other modifiers', async (t) => {
  const world = await setUp(t, { offers: onSale(MARKET) });
  const chaos = adding(world.check, '#% to Chaos Resistance', 20);
  const steps = await compareOn(world, [[chaos], [{ kind: 'without', mod: 1 }]]);
  assert.deepEqual(steps[0], { value: undefined, results: [{ id: 7, isSearching: true, price: null }, { id: 8, isSearching: true, price: null }] });
  const { value, results } = steps.at(-1);
  const [{ gain, price, ...better }, worse] = results;
  assert.ok(gain > 2 && gain < 4, `about three times as much, not ${gain}`);
  assert.equal(price, value.price * gain);
  assert.deepEqual(better, { id: 7, isSearching: false, isRough: false });
  assert.ok(worse.gain > 0.35 && worse.gain < 0.7, `about half as much, not ${worse.gain}`);
});

test('the two sides of a comparison are asked for the same, but for what differs', async (t) => {
  for (const refuses of [() => false, (id) => id.startsWith('pseudo.')]) {
    const world = await setUp(t, { offers: onSale(MARKET) });
    world.mock.refuses = refuses;
    await compareOn(world, [[adding(world.check, '#% to Chaos Resistance', 20)]]);
    const taken = world.searches().filter((_, i) => !world.asked('/search/')[i].body.query.stats.some(({ filters }) => filters.some(({ id }) => refuses(id))));
    const { '#% total to Chaos Resistance': total, '#% to Chaos Resistance': single, ...others } = taken.findLast((one) => Object.keys(one).some((text) => /Chaos/.test(text)));
    assert.equal(refuses('pseudo.') ? single : total, 18);
    assert.ok(taken.some((one) => isDeepStrictEqual(one, others)));
  }
});

test('what nobody pays for makes no difference, and needs no search', async (t) => {
  const world = await setUp(t, { offers: onSale(MARKET) });
  const lines = ring('+90% to fire resistance', '+120 to maximum life', '12% increased light radius');
  await world.run(lines);
  const before = world.searches().length;
  const [{ gain, isRough }] = (await compareOn(world, [[{ kind: 'without', mod: 2 }]], { lines })).at(-1).results;
  assert.deepEqual([gain, isRough], [1, false]);
  assert.equal(world.searches().length, before);
});

test('another good modifier is never said to make an item cheaper', async (t) => {
  // It is on cheap ones by pure chance.
  const world = await setUp(t, { offers: onSale([...MARKET, ...PLAIN.slice(0, 60).map(addTo((mods) => mods, ['+150 to maximum Mana'], 0.5))]) });
  const mana = adding(world.check, '# to maximum Mana', 150);
  const [alone, traded] = (await compareOn(world, [[mana], [mana, { kind: 'without', mod: 1 }]])).at(-1).results;
  assert.equal(alone.gain, 1);
  assert.ok(traded.gain < 1, 'but with another one gone for it, it can be');
});

test('without any offers to go by, it says so instead of guessing', async (t) => {
  const plain = await setUp(t, { offers: onSale(PLAIN) });
  const chaos = adding(plain.check, '#% to Chaos Resistance', 20);
  const { value, results } = (await compareOn(plain, [[chaos]])).at(-1);
  assert.ok(value.price > 0);
  assert.deepEqual(results, [{ id: 7, isSearching: false, gain: null, isRough: true, price: null }]);

  // Nothing like the item itself, but enough of weaker ones to tell the difference.
  const weak = await setUp(t, { offers: onSale(MARKET.map((offer) => ({ ...offer, mods: offer.mods.map((text) => text.replace(/^\+(\d+)( to maximum Life|% to Cold)/, (_, number, rest) => `+${Math.round(number / 2)}${rest}`)) }))) });
  const last = (await compareOn(weak, [[chaos]])).at(-1);
  assert.equal(last.value, null);
  assert.ok(last.results[0].gain > 2 && last.results[0].price === null);
});

test('a comparison that fails says why, each for itself', async (t) => {
  const world = await setUp(t, { offers: onSale(MARKET) });
  const chaos = adding(world.check, '#% to Chaos Resistance', 20);
  await world.run(RING);
  world.mock.limit = 60;
  const { value, results } = (await compareOn(world, [[chaos], [{ kind: 'without', mod: 1 }]])).at(-1);
  assert.ok(value.price > 0, 'this one is known already');
  for (const { isSearching, problem } of results) assert.deepEqual([isSearching, typeof problem], [false, 'string']);

  const controller = new AbortController();
  controller.abort();
  const other = await setUp(t, { offers: onSale(MARKET) });
  await assert.rejects(compareOn(other, [[chaos]], { signal: controller.signal }), { name: 'AbortError' });
});

test('the browser can search for the changed item', async (t) => {
  const { check } = await setUp(t);
  const item = check.identify(RING, DATASET);
  const wanted = (...changes) => searchOn(check.pageWith(item, changes, { league: LEAGUE, dataset: DATASET })).query.stats.flatMap(({ filters }) => filters).map(({ id }) => textOf.get(id));
  assert.ok(wanted(adding(check, '#% to Chaos Resistance', 20)).some((text) => /Chaos Resistance/.test(text)));
  assert.ok(wanted({ kind: 'without', mod: 1 }).every((text) => !/Life/.test(text)));
});

test('only items with rolled modifiers can be changed', async (t) => {
  const { check } = await setUp(t);
  assert.equal(check.optionsFor(check.identify(items.uniqueHelmet, DATASET)), null);
  assert.equal(check.optionsFor(check.identify(items.gem, DATASET)), null);
  assert.ok(check.optionsFor(check.identify(items.rareBoots, DATASET)).more.length > 20);
});
