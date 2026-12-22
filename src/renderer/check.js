// The panel beside an item's tooltip in the game: what the item is worth, and the latest offers
// for the same or a similar one. It is sent again whenever more is known (see price-check.js).

import { formatPrice, pickUnit, quote } from '../shared/pricing.js';
import { formatAge } from '../trade/estimate.js';
import { h, icon } from './dom.js';
import { priceTag, trend } from './parts.js';

export function renderCheck(root, view, { dataset }, settings) {
  const { item, league, traded, problem } = view.check;
  root.dataset.rarity = item?.rarity ?? 'none';
  root.replaceChildren(
    ...[
      item && title(item),
      ...(problem ? [h('p', { class: 'problem' }, problem)] : traded ? onExchange(view.check, dataset, settings) : onTradeSite(view.check, dataset, settings)),
      league && !problem && h('p', { class: 'source' }, traded ? `Currency Exchange, ${league}` : `Instant buyouts, ${league}`),
    ].filter(Boolean),
  );
  place(root, view);
}

function title({ name, type, candidates }) {
  return h(
    'div',
    { class: 'title' },
    h('h1', {}, name ?? type),
    name && type && h('p', {}, type),
    candidates && h('p', {}, `One of: ${candidates.join(', ')}`),
  );
}

function onExchange({ item, traded }, dataset, { reference }) {
  const details = quote(traded, dataset, reference);
  const stack = item.properties.stack?.[0] ?? 1;
  const worth = traded.price * stack;
  return [
    h('div', { class: 'value' }, priceTag(traded.price, details.unit), trend(details)),
    stack > 1 && h('p', { class: 'note' }, `Stack of ${stack.toLocaleString('en-US')}: `, priceTag(worth, pickUnit(worth, dataset.refs, reference))),
    h('p', { class: 'note' }, `${traded.traded.toLocaleString('en-US')} traded in its last recorded hour`),
    details.warning && h('p', { class: 'problem' }, details.warning),
  ].filter(Boolean);
}

function onTradeSite({ kind, compared, needed, total, value, offers, order }, dataset, { reference }) {
  if (total === undefined) return [h('p', { class: 'note' }, 'Searching the trade site…'), basis(kind, compared, needed)];
  if (total === 0) return [h('p', { class: 'note' }, `Nobody is selling ${kind === 'same' ? 'this' : 'anything similar'} right now.`), basis(kind, compared, needed)];
  return [value && worth(value, total, dataset, reference), listOf(offers, order), basis(kind, compared, needed)].filter(Boolean);
}

function worth({ price, low, high, count }, total, dataset, reference) {
  const inUnit = (base) => {
    const unit = pickUnit(base, dataset.refs, reference);
    return [formatPrice(base / unit.inBase), unit.short];
  };
  const [from, to] = [inUnit(low), inUnit(high)];
  // "2 to 3 div", but "12 ex to 2 div"
  const range = low === high ? to.join(' ') : `${from[1] === to[1] ? from[0] : from.join(' ')} to ${to.join(' ')}`;
  const isAll = count === total;
  return h(
    'div',
    {},
    h('div', { class: 'value' }, h('span', { class: 'about' }, '≈'), priceTag(price, pickUnit(price, dataset.refs, reference))),
    h('p', { class: 'note' }, isAll ? `${range} for ${count === 1 ? 'the only one' : `all ${count}`} on sale` : `${range} for the ${count} cheapest of ${total.toLocaleString('en-US')}`),
  );
}

function listOf(offers, order) {
  return h(
    'section',
    {},
    h('h2', {}, order === 'cheapest' ? 'Cheapest offers' : 'Newest offers'),
    offers
      ? h('ol', {}, ...offers.map(offer))
      : h('p', { class: 'note' }, 'Loading…'),
    order === 'cheapest' && h('p', { class: 'note' }, 'The trade site only allows so many searches. The newest offers are back in a few minutes.'),
  );
}

function offer({ amount, name, picture, listedAt }) {
  const age = formatAge(Date.now() - listedAt);
  return h(
    'li',
    {},
    h('span', { class: 'price-tag' }, h('b', {}, formatPrice(amount)), icon(picture, name, 'orb'), h('span', { class: 'currency' }, name)),
    h('span', { class: 'age' }, age === 'just now' ? age : `${age} ago`),
  );
}

/** What makes the offers comparable. The player should be able to judge that. */
function basis(kind, compared, needed) {
  if (kind !== 'similar') return null;
  const all = needed === compared.length;
  return h(
    'section',
    { class: 'basis' },
    h('h2', {}, all ? 'Similar items have at least' : `Similar items have ${needed} of these, or better`),
    h('ul', {}, ...compared.map((text) => h('li', {}, text))),
  );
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
