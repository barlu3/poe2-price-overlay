// The small card next to the cursor, shown when the hotkey is pressed over an item.

import { displayHotkey } from '../shared/hotkey.js';
import { explainMissing, findItem, formatPrice, formatRate, quote } from '../shared/pricing.js';
import { h, icon } from './dom.js';
import { OLD_DATA_HOURS, dataAge, markets, priceTag, timeOf, trend } from './parts.js';

export function renderCard(root, view, { dataset, status }, settings) {
  const item = dataset && findItem(dataset.items, view.item);
  root.replaceChildren(
    ...(item ? priced(item, view.item.stack, dataset, settings) : unpriced(view.item, dataset, status, settings)),
    h(
      'p',
      { class: 'hint' },
      item && dataset.tradesUntil ? `Data up to ${timeOf(dataset.tradesUntil)}  ·  ` : '',
      `${displayHotkey(settings.hotkey)} again for the full table`,
    ),
  );
  place(root, view);
}

function priced(item, stack, dataset, settings) {
  const { reference } = settings;
  const details = quote(item, dataset, reference);
  const { unit, price, warning } = details;
  const rows = markets(item, unit, dataset.refs);

  // Without trades to go by, the same price converted to the other currencies, skipping amounts too small to mean anything.
  const equivalents = dataset.refs
    .filter((ref) => !rows.length && ref !== unit && item.price / ref.inBase >= 0.01)
    .map((ref) => `${formatPrice(item.price / ref.inBase)} ${ref.short}`);
  if (price < unit.inBase) equivalents.unshift(formatRate(price, unit));

  const age = dataAge(dataset);
  const old = age >= OLD_DATA_HOURS;
  return [
    h('h1', {}, icon(item.icon, item.name), item.name),
    h('div', { class: 'headline' }, priceTag(price, unit), trend(details)),
    equivalents.length > 0 && h('p', { class: 'muted' }, equivalents.join('  ·  ')),
    // In the same currency even if that gets long: Divines would promise what another market pays.
    stack > 1 && h('div', { class: 'stack' }, `Stack of ${stack.toLocaleString('en-US')}`, priceTag(price * stack, unit)),
    // "Its last recorded hour", not "the last hour": the API repeats an item's latest known hour
    // for as long as nobody trades it.
    rows.length > 0 && h('p', { class: 'muted' }, 'Sold for, in the last hour'),
    rows.length > 0 && h('ol', { class: 'markets' }, ...rows.map((columns) => h('li', {}, ...columns))),
    !rows.length && h('p', { class: 'muted' }, `${item.traded.toLocaleString('en-US')} traded in its last recorded hour`),
    warning && h('p', { class: 'warning' }, warning),
    old && h('p', { class: 'warning' }, `These prices are ${age} hours old.`),
  ].filter(Boolean);
}

function unpriced(gameItem, dataset, status, settings) {
  const reason = dataset ? explainMissing(gameItem, dataset, displayHotkey(settings.checkHotkey)) : status.error ? capitalise(status.error) : 'Loading prices…';
  return [h('h1', {}, gameItem.name), h('p', {}, reason)];
}

const capitalise = (text) => text[0].toUpperCase() + text.slice(1);

/** Below and to the right of the cursor, since the game draws its own tooltip above the item. */
function place(root, { at, area }) {
  const { width, height } = root.getBoundingClientRect();
  const margin = 8;
  let left = at.x + 22;
  let top = at.y + 26;
  if (left + width > area.width - margin) left = at.x - width - 16;
  if (top + height > area.height - margin) top = at.y - height - 16;
  root.style.left = `${Math.max(margin, left)}px`;
  root.style.top = `${Math.max(margin, top)}px`;
}
