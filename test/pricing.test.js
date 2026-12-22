import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR, explainMissing, findItem, formatChange, formatPrice, formatRate, historyIn, percentChange, marketsOf, pickUnit, priceIn, priceWarning, quote, searchItems } from '../src/shared/pricing.js';

const exalted = { id: 'exalted', short: 'ex', inBase: 1, isBase: true };
const chaos = { id: 'chaos', short: 'chaos', inBase: 8, isBase: false };
const divine = { id: 'divine', short: 'div', inBase: 300, isBase: false };
const refs = [exalted, chaos, divine];

// Six-hour averages, newest first. The newest covers 06:00 to noon.
const noon = Date.parse('2026-12-22T12:00:00Z');
const steps = (...prices) => prices.map((price, ago) => (price ? { from: noon - (ago + 1) * 6 * HOUR, price } : null));

test('large prices switch to Divines, small ones keep the chosen currency', () => {
  assert.equal(pickUnit(45, refs, 'exalted'), exalted);
  assert.equal(pickUnit(45, refs, 'chaos'), chaos);
  assert.equal(pickUnit(300, refs, 'exalted'), exalted, 'one Divine still reads as 300 ex');
  assert.equal(pickUnit(1500, refs, 'exalted'), divine);
  assert.equal(pickUnit(1500, refs, 'chaos'), divine);
  assert.equal(pickUnit(3, refs, 'divine'), divine);
  assert.equal(pickUnit(3, refs, 'no-longer-exists'), exalted, 'falls back to the base currency');
});

test('a price comes from the market of its own currency', () => {
  // What the exchange really recorded in one hour for an Uncut Spirit Gem (Level 8)
  const gem = { price: 236.6, traded: 120, history: [], markets: { exalted: { traded: 38, price: 198.5 }, chaos: { traded: 56, price: 20.7 }, divine: { traded: 2, price: 1 } } };
  const dataset = { refs, items: [], tradesUntil: noon };
  assert.equal(quote(gem, dataset, 'exalted').price, 198.5, 'not the average');
  assert.equal(quote(gem, dataset, 'chaos').price, 20.7 * chaos.inBase);
  assert.deepEqual(priceIn(gem, divine), { amount: 236.6 / 300, isConverted: true }, 'two odd trades are no market');
  assert.deepEqual(marketsOf(gem, refs).map(({ ref, traded }) => [ref.id, traded]), [['chaos', 56], ['exalted', 38], ['divine', 2]]);
  assert.equal(quote({ price: 5, traded: 50, history: [] }, dataset, 'exalted').price, 5, 'no trades last hour');
  assert.equal(quote({ price: null, traded: 0, history: [], markets: {} }, dataset, 'exalted').price, null);
});

test('prices never round down to zero', () => {
  assert.equal(formatPrice(12345.6), '12,346');
  assert.equal(formatPrice(258.52), '258.5');
  assert.equal(formatPrice(18.654), '18.65');
  assert.equal(formatPrice(0.4236), '0.424');
  assert.equal(formatPrice(0.0034), '0.0034');
  assert.equal(formatPrice(0), '–');
  assert.equal(formatPrice(null), '–');
});

test('rates are phrased as whole trades', () => {
  assert.equal(formatRate(258.52, exalted), '1 for 258.5 ex');
  assert.equal(formatRate(0.0034, exalted), '294.1 for 1 ex');
  assert.equal(formatRate(600, divine), '1 for 2 div');
});

test('history is converted with the rate of its own time', () => {
  // The item holds at 2 Divines while the Divine itself doubles from 100 to 200 ex.
  const items = [{ key: 'divine', history: steps(200, 150, 100) }];
  const item = { history: steps(400, 300, 200) };
  assert.equal(percentChange(historyIn(item, exalted, items)), 100);
  assert.equal(percentChange(historyIn(item, divine, items)), 0);
});

test('changes always carry a sign, except when there is none', () => {
  assert.equal(formatChange(23.34), '+23.3%');
  assert.equal(formatChange(-4.06), '−4.1%');
  assert.equal(formatChange(412.6), '+413%');
  assert.equal(formatChange(331847), '>999%');
  assert.equal(formatChange(-0.01), '0%');
  assert.equal(formatChange(null), '–');
});

test('times without trades are left out rather than invented', () => {
  const points = historyIn({ history: steps(12, null, 10) }, exalted, []);
  assert.deepEqual(points.map((p) => [p.stepsAgo, p.price]), [[2, 10], [0, 12]]);
  assert.equal(percentChange(historyIn({ history: steps(12) }, exalted, [])), null);
});

test('warns about old and thinly traded prices only', () => {
  const item = (history, traded = 500, price = 5) => ({ price, traded, history });
  assert.equal(priceWarning(item(steps(5, 5)), noon), null);
  assert.match(priceWarning(item(steps(null, 5)), noon), /at least 6 hours/);
  assert.match(priceWarning(item(steps(null, null, null, 5)), noon), /at least 18 hours/);
  assert.match(priceWarning(item(steps(null, null)), noon), /last two days/);
  assert.match(priceWarning(item(steps(5), 3), noon), /so few trades/);
  assert.match(priceWarning(item(steps(5), 3, null), noon), /No price/);
});

test('a new step without trades yet does not flag everything as stale', () => {
  const history = [null, ...steps(5)]; // it is 13:00 and nothing is known about 12:00 onwards
  assert.equal(priceWarning({ price: 5, traded: 500, history }, noon + HOUR), null);
});

const catalogue = ['Chaos Orb', 'Greater Chaos Orb', 'Perfect Chaos Orb', 'Divine Orb', "Hinekora's Lock", 'Omen of Light'].map((name, i) => ({ name, traded: 100 - i }));
const names = (query) => searchItems(catalogue, query).map((item) => item.name);

test('search ranks the obvious match first', () => {
  assert.deepEqual(names('chaos'), ['Chaos Orb', 'Greater Chaos Orb', 'Perfect Chaos Orb']);
  assert.deepEqual(names('div'), ['Divine Orb']);
  assert.deepEqual(names('hinekoras'), ["Hinekora's Lock"], 'apostrophes are optional');
  assert.deepEqual(names('light omen'), ['Omen of Light'], 'word order does not matter');
  assert.deepEqual(names('  '), []);
  assert.deepEqual(names('zzz'), []);
});

test('clipboard items are matched to exchange items', () => {
  assert.equal(findItem(catalogue, { name: 'Hinekora’s Lock', baseType: null }).name, "Hinekora's Lock");
  assert.equal(findItem(catalogue, { name: 'Doom Thirst', baseType: 'Warmonger Bow' }), null);
  const dataset = { league: { value: 'Test League' }, failed: [] };
  assert.match(explainMissing({ rarity: 'Unique' }, dataset, 'Ctrl+D'), /^Uniques are not .* press Ctrl\+D/);
  assert.match(explainMissing({ rarity: 'Rare' }, dataset, 'F8'), /^Gear is not .* press F8/);
  assert.match(explainMissing({ rarity: 'Currency' }, dataset), /Test League/);
  assert.match(explainMissing({ rarity: 'Currency' }, { ...dataset, failed: ['Runes'] }), /Runes could not be loaded/);
});
