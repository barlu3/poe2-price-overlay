// The panel beside an item's tooltip in the game: what the item is worth, and the latest offers
// that are known. It is sent again whenever more is (see price-check.js).

import { displayHotkey } from '../shared/hotkey.js';
import { formatPrice, historyIn, pickUnit, quote } from '../shared/pricing.js';
import { formatAge } from '../trade/estimate.js';
import { h, icon } from './dom.js';
import { priceTag, trend } from './parts.js';

export function renderCheck(root, view, { dataset }, settings) {
  const { item, league, traded, kind, page, problem } = view.check;
  root.dataset.rarity = item?.rarity ?? 'none';
  root.replaceChildren(
    ...[
      item && title(item),
      ...(traded ? onExchange(view.check, dataset, settings) : kind ? offTheExchange(view, dataset, settings) : []),
      !kind && problem && h('p', { class: 'problem' }, problem),
      page && h('p', { class: 'again' }, ...(view.isOpening ? ['Opening the trade site…'] : [h('kbd', {}, displayHotkey(settings.checkHotkey)), ' again opens the trade site'])),
      (traded || kind) && h('p', { class: 'source' }, [sourceOf(view.check), league].filter(Boolean).join(', ')),
    ].filter(Boolean),
  );
  place(root, view);
}

function title({ name, type }) {
  return h('div', { class: 'title' }, h('h1', {}, name ?? type), name && type && h('p', {}, type));
}

function sourceOf({ traded, value, seen }) {
  if (traded) return 'Currency Exchange';
  if (value) return 'Instant buyouts';
  return seen.length ? 'poe2scout' : null;
}

function onExchange({ item, traded }, dataset, { reference }) {
  const details = quote(traded, dataset, reference);
  const stack = item.properties.stack?.[0] ?? 1;
  const worth = traded.price * stack;
  return [
    h('div', { class: 'value' }, priceTag(traded.price, details.unit), trend(details)),
    stack > 1 && note(`Stack of ${stack.toLocaleString('en-US')}: `, priceTag(worth, pickUnit(worth, dataset.refs, reference))),
    note(`${traded.traded.toLocaleString('en-US')} traded in its last recorded hour`),
    details.warning && h('p', { class: 'problem' }, details.warning),
  ];
}

function offTheExchange({ check, isOpening }, dataset, { reference }) {
  const { item, kind, compared, needed, seen, total, value, offers, sample, isShort, problem } = check;
  const isSearching = check.isSearching && !isOpening; // opening the site ends the app's own search
  const one = item.candidates ? null : seen[0];
  const headline = value ? asOffered(value, total, dataset, reference) : one && total !== 0 ? asSeen(item, one, dataset, reference) : [];
  const isUnknown = !headline.length && !item.candidates && total === undefined;
  return [
    ...headline,
    isUnknown && note(withoutPrice(item, kind)),
    total === 0 && note(`Nobody is selling ${kind === 'same' ? 'this' : 'anything similar'} right now.`),
    problem && h('p', { class: 'problem' }, problem),
    isSearching && note('Searching the trade site…'),
    offers?.length ? listOf(HEADINGS[sample], offers.map(offered)) : one && !isSearching && listOf('Cheapest offer each day', daily(one, dataset, reference)),
    isShort && note('The trade site only allows so many searches. Newer offers can be shown again in a few minutes.'),
    item.candidates && listOf('It can be one of these', possible(item.candidates, seen, dataset, reference)),
    kind === 'similar' && basis(compared, needed),
  ];
}

const HEADINGS = { all: 'All offers', today: 'Cheapest offers since yesterday', cheapest: 'Cheapest offers' };

/** The price poe2scout has for a unique, which is that of a single offer. */
function asSeen({ category, corrupted }, { price, offers }, dataset, reference) {
  return [
    h('div', { class: 'value' }, h('span', { class: 'about' }, 'from'), priceTag(price, pickUnit(price, dataset.refs, reference))),
    note(offers === 1 ? 'The only one on sale' : `The cheapest of ${offers.toLocaleString('en-US')} on sale, whatever its rolls`),
    // See prices.js for what poe2scout counts.
    corrupted && category !== 'jewel' && note('Corrupted ones like this aren’t counted.'),
  ];
}

/** The value according to the offers there are right now. */
function asOffered({ price, low, high, count }, total, dataset, reference) {
  const inUnit = (base) => {
    const unit = pickUnit(base, dataset.refs, reference);
    return [formatPrice(base / unit.inBase), unit.short];
  };
  const [from, to] = [inUnit(low), inUnit(high)];
  // "2 to 3 div", but "12 ex to 2 div"
  const range = low === high ? to.join(' ') : `${from[1] === to[1] ? from[0] : from.join(' ')} to ${to.join(' ')}`;
  const which = count < total ? `the ${count} cheapest of ${total.toLocaleString('en-US')}` : `the ${count} on sale`;
  return [
    h('div', { class: 'value' }, h('span', { class: 'about' }, '≈'), priceTag(price, pickUnit(price, dataset.refs, reference))),
    note(total === 1 ? 'The only one on sale' : `${range} for ${which}`),
  ];
}

function withoutPrice({ rarity }, kind) {
  if (kind === 'similar') return 'No list has a price for this one, as no two rolled items are alike.';
  return rarity === 'unique' ? 'poe2scout has no price for this one.' : 'No list has prices for this kind of item.';
}

const note = (...content) => h('p', { class: 'note' }, ...content);

function listOf(heading, rows) {
  return h('section', {}, h('h2', {}, heading), h('ol', {}, ...rows.map((columns) => h('li', {}, ...columns))));
}

function offered({ amount, name, picture, listedAt }) {
  const age = formatAge(Date.now() - listedAt);
  return [amountTag(amount, name, picture), when(age === 'just now' ? age : `${age} ago`)];
}

/** One row per day, newest first, in the currency of the headline and at that day's rates. */
function daily(unique, dataset, reference) {
  const unit = pickUnit(unique.price, dataset.refs, reference);
  const days = historyIn(unique, unit, dataset.uniques.rates).reverse();
  return days.map(({ price, stepsAgo }) => [amountTag(price, unit.short, unit.icon), when(['today', 'yesterday'][stepsAgo] ?? `${stepsAgo} days ago`)]);
}

function possible(names, seen, dataset, reference) {
  const others = names.filter((name) => !seen.some((unique) => unique.name === name));
  return [
    ...seen.map(({ name, price }) => [name, priceTag(price, pickUnit(price, dataset.refs, reference))]),
    ...others.map((name) => [name, when('no price')]),
  ];
}

const when = (text) => h('span', { class: 'when' }, text);

function amountTag(amount, name, picture) {
  return h('span', { class: 'price-tag' }, h('b', {}, formatPrice(amount)), icon(picture, name, 'orb'), h('span', { class: 'currency' }, name));
}

/** What makes the offers comparable. The player should be able to judge that. */
function basis(compared, needed) {
  const heading = needed === compared.length ? 'Similar items have at least' : `Similar items have ${needed} of these, or better`;
  return h('section', { class: 'basis' }, h('h2', {}, heading), h('ul', {}, ...compared.map((text) => h('li', {}, text))));
}

/** Beside the tooltip, on the side with more room. */
function place(root, { box, at, area }) {
  const { width, height } = root.getBoundingClientRect();
  const gap = 10;
  const margin = 8;
  // Without a tooltip, keep clear of the cursor instead.
  const { x, y, width: across } = box ?? { x: at.x - 12, y: at.y + 26, width: 24 };
  const isRight = area.width - (x + across) >= x;
  const left = isRight ? x + across + gap : x - gap - width;
  root.style.left = `${Math.min(Math.max(left, margin), area.width - width - margin)}px`;
  root.style.top = `${Math.max(Math.min(y, area.height - height - margin), margin)}px`;
}
