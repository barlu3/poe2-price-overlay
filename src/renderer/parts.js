// Pieces that both the table and the hover card are made of.

import { HOUR, STEP_HOURS, formatChange, formatPrice, marketsOf } from '../shared/pricing.js';
import { h, icon } from './dom.js';
import { sparkline } from './sparkline.js';

const PERIOD = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric' });

/** "258.5 (orb)" */
export function priceTag(basePrice, unit) {
  return h(
    'span',
    { class: 'price-tag' },
    h('b', {}, formatPrice(basePrice / unit.inBase)),
    basePrice > 0 && icon(unit.icon, unit.short, 'orb'),
    basePrice > 0 && h('span', { class: 'sr-only' }, unit.name),
  );
}

/** Sparkline plus "+12.3%". There is no history per market, so the points can differ from the price beside it. */
export function trend({ points, change, unit }) {
  const label = formatChange(change);
  const direction = change == null || label === '0%' ? 'flat' : change > 0 ? 'up' : 'down';
  const describe = ({ from, price }) => `${PERIOD.formatRange(from, from + STEP_HOURS * HOUR)}: ${formatPrice(price)} ${unit.short}, averaged over all currencies`;
  return h('span', { class: `trend ${direction}` }, sparkline(points, describe), h('span', { class: 'change' }, label));
}

/**
 * What the item sold for in each currency, as the game shows one market at a time and they differ:
 * "20.7 (orb)   ≈ 233 ex   56 traded"
 */
export function markets(item, unit, refs) {
  return marketsOf(item, refs).map(({ ref, price, traded, inBase }) => [
    priceTag(price * ref.inBase, ref),
    h('span', { class: 'when' }, ref === unit ? '' : `≈ ${formatPrice(inBase / unit.inBase)} ${unit.short}`),
    h('span', { class: 'when' }, `${traded.toLocaleString('en-US')} traded`),
  ]);
}

/**
 * The tiers of the modifiers behind a line, coloured by how good they are: "T2", "T2–3" if it can be
 * either, and "T4?" for a guess.
 * @param tiers  as in tiers.js. If they have the "words" of their modifier, they explain themselves
 */
export function tierTags(tiers) {
  return h(
    'span',
    { class: 'tiers' },
    ...tiers.map((tier) => {
      const { words, best, worst, of, isSure } = tier;
      // The only tier there is says nothing about how good a roll is.
      const rank = of === 1 ? 'only' : Math.min(worst, 8);
      return h('span', { class: `tier${isSure ? '' : ' guess'}`, 'data-rank': rank, 'data-tip': words && explain(tier) }, `T${best}${worst > best ? `–${worst}` : ''}${isSure ? '' : '?'}`);
    }),
  );
}

/** "+31% to Lightning Resistance: tier 3 of 8, a suffix. It gives 31–35, and tier 1 gives 41–45." */
function explain({ words, best, worst, of, isSure, isPart, affix, range, top }) {
  const which = of === 1 ? 'the only tier' : `tier ${best}${worst > best ? ` or ${worst}` : ''} of ${of}`;
  const format = (value) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const inWords = (ranges) => ranges.map(([low, high]) => (low === high ? format(low) : [low, high].map(format).join(low < 0 ? ' to ' : '–'))).join(' to ');
  return [
    `${words}: ${isPart ? 'a part of it is ' : ''}${isSure ? '' : 'probably '}${which}, a ${affix}.`,
    range.length > 0 && `It gives ${inWords(range)}${best > 1 ? `, and tier 1 gives ${inWords(top)}` : ''}.`,
    !isSure && 'Other modifiers could add up to the same.',
  ].filter(Boolean).join(' ');
}

/** "2:00 PM", with the date unless it is today. */
export function timeOf(timestamp) {
  const time = new Date(timestamp);
  const isToday = time.toDateString() === new Date().toDateString();
  const day = isToday ? {} : { month: 'short', day: 'numeric' };
  return time.toLocaleString(undefined, { hour: 'numeric', minute: '2-digit', ...day });
}

/** Hours since the newest trades in the dataset. */
export function dataAge({ tradesUntil }) {
  return Math.floor((Date.now() - tradesUntil) / HOUR);
}

/** Prices that are hours old are normal for the exchange feed; this many means something is stuck. */
export const OLD_DATA_HOURS = 3;
