// The panel beside an item's tooltip in the game: what the item is worth, which of its modifiers
// that depends on, and the latest offers. It is sent again whenever more is known (see
// price-check.js, which also explains what is sent). editor.js has the same with a search to change.

import { displayHotkey } from '../shared/hotkey.js';
import { formatPrice, historyIn, pickUnit, quote } from '../shared/pricing.js';
import { average, formatAge } from '../trade/estimate.js';
import { h, icon } from './dom.js';
import { markets, priceTag, tierTags, trend } from './parts.js';

const MARGIN = 8; // to the edges of the game's window
const GLUE = '\u00a0'; // a space that keeps a number and its unit on the same line

export function renderCheck(root, view, { dataset }, settings) {
  const { item, league, traded, kind, page, problem, offers } = view.check;
  root.dataset.rarity = item?.rarity ?? 'none';
  root.replaceChildren(
    ...[
      item && title(item),
      ...(traded ? onExchange(view.check, dataset, settings) : kind ? offTheExchange(view, dataset, settings) : []),
      !kind && problem && h('p', { class: 'problem' }, problem),
      page && h('p', { class: 'again' }, ...(view.isOpening ? ['Opening the trade site…'] : [h('kbd', {}, displayHotkey(settings.checkHotkey)), ' again to change the search'])),
      (traded || kind) && h('p', { class: 'source' }, [sourceOf(view.check), league].filter(Boolean).join(', ')),
    ].filter(Boolean),
  );
  // If it is higher than the game, the dearest offers give way. Below them is how to see all.
  for (let count = offers?.length - 1; count > 0 && root.offsetHeight > view.area.height - 2 * MARGIN; count--) {
    root.querySelector('.offers').replaceWith(latest(view.check, count));
  }
  place(root, view);
}

export function title({ name, type }) {
  return h('div', { class: 'title' }, h('h1', {}, name ?? type), name && type && h('p', {}, type));
}

function sourceOf({ traded, value, closest, seen }) {
  if (traded) return 'Currency Exchange';
  if (value || closest) return 'Instant buyouts';
  return seen.length ? 'poe2scout' : null;
}

function onExchange({ item, traded }, dataset, { reference }) {
  const details = quote(traded, dataset, reference);
  const stack = item.properties.stack?.[0] ?? 1;
  const rows = markets(traded, details.unit, dataset.refs);
  return [
    h('div', { class: 'value' }, priceTag(details.price, details.unit), trend(details)),
    stack > 1 && note(`Stack of ${stack.toLocaleString('en-US')}: `, priceTag(details.price * stack, details.unit)),
    !rows.length && note(`${traded.traded.toLocaleString('en-US')} traded in its last recorded hour`),
    rows.length > 0 && listOf('Sold for, in the last hour', rows, 'markets'),
    details.warning && h('p', { class: 'problem' }, details.warning),
  ];
}

function offTheExchange({ check, isOpening }, dataset, settings) {
  const { item, kind, seen, offers, isShort, problem } = check;
  const { reference } = settings;
  const isSearching = check.isSearching && !isOpening; // opening the site ends the app's own search
  const one = item.candidates ? null : seen[0];
  return [
    ...headline({ check, isOpening }, dataset, settings),
    problem && h('p', { class: 'problem' }, problem),
    aboutRefusal(check, settings, ' twice'),
    isSearching && note('Searching the trade site…'),
    ...(kind === 'rolls' ? rolls(check, one, dataset, reference) : kind === 'similar' ? modifiers(check) : []),
    kind !== 'same' && item.unread.length > 0 && note(`Not counted, as this app doesn’t know it: ${item.unread.map((text) => `“${text}”`).join(', ')}`),
    !settings.offersInPanel && kind !== 'same' && note(`No estimate${kind === 'rolls' ? ' for these rolls' : ''}, because live offers are off. The settings say why (${displayHotkey(settings.hotkey)} twice).`),
    offers?.length ? latest(check) : one && !isSearching && listOf('Cheapest offer each day', daily(one, dataset, reference)),
    isShort && note('The trade site allows only so many searches at a time. In a few minutes this can be more exact.'),
    item.candidates && listOf('It can be one of these', possible(item.candidates, seen, dataset, reference)),
  ];
}

/** What to do if the trade site refuses even small searches. "times" is how often to press the key for the table. */
export function aboutRefusal({ isRefused }, { hotkey, isSignedIn }, times) {
  if (!isRefused) return null;
  const where = `the settings at the top right of the price table (${displayHotkey(hotkey)}${times})`;
  return note(
    isSignedIn
      ? `It should take more, as you are signed in. Perhaps your login has run out. To renew it, open ${where}, sign out and sign in again.`
      : `It takes more from players who are signed in. To sign in, open ${where}. Or search in your browser if you are signed in there.`,
  );
}

/** The value as far as it is known, or why it isn't. */
export function headline({ check, isOpening }, dataset, { reference }) {
  const { item, kind, seen, total, value, isSearching } = check;
  const one = item.candidates ? null : seen[0];
  const isDone = !isSearching || isOpening;
  const isUnknown = !one && kind !== 'similar' && !item.candidates && total === undefined;
  let known = one ? asSeen(item, one, dataset, reference) : [];
  if (value) known = asEstimated(check, dataset, reference);
  else if (total === 0 && isDone) known = withoutMatch(check, dataset, reference);
  return [
    ...known,
    isUnknown && note(item.rarity === 'unique' ? 'poe2scout has no price for this one.' : 'No list has prices for this kind of item.'),
    demandFor(check),
  ].filter(Boolean);
}

/** Whether somebody buys it for that price, with what says so, and how many there are. */
export function demandFor({ kind, isEdited, demand, total, isAbout, fresh }) {
  if (!demand) return null;
  const { level, proof, newest, oldest } = demand;
  const isAny = isEdited || kind === 'same'; // the player asked for these, or they are all alike
  const since = (time) => formatAge(Math.max(Date.now() - time, 60_000)).replace(' ', GLUE); // not "just now"
  let grounds = 'Too few on sale to tell.';
  if (level === 'low') {
    const which = isAny ? 'One' : kind === 'rolls' ? 'One with every roll as good' : 'One that matches';
    grounds = `${which} hasn’t sold for ${formatPrice(proof.amount)}${GLUE}${proof.name} in ${since(proof.listedAt)}.`;
  } else if (level) {
    const range = [...new Set([since(newest), since(oldest)])].join(' to ');
    grounds = `Offers at this price or below were listed ${level === 'high' ? 'only ' : ''}${range} ago.`;
  }
  const matches = isAny ? '' : total === 1 ? ' match' : ' matches';
  return h(
    'section',
    { class: 'demand' },
    h('h2', {}, 'Demand: ', h('span', { class: level ?? '' }, level ?? 'unclear')),
    note(grounds),
    // The panel with the search says that itself.
    !isEdited && note(`${isAbout ? 'About ' : ''}${total.toLocaleString('en-US')}${matches} on sale${fresh === undefined ? '' : `, ${fresh || 'none'} since yesterday`}`),
  );
}

/** So many of the cheapest offers, the newest first. If hardly any match, the closest ones, the best first. */
function latest({ kind, sample, offers }, count = offers.length) {
  const shown = offers.slice(0, count);
  if (sample !== 'closest') shown.sort((a, b) => b.listedAt - a.listedAt);
  const what = kind === 'same' ? 'offers' : 'matches';
  const headings = { all: `All ${what}`, today: kind === 'same' ? 'Cheapest since yesterday' : 'Cheapest matches since yesterday', cheapest: `Cheapest ${what}`, closest: 'Closest offers' };
  const heading = headings[sample === 'all' && count < offers.length ? 'cheapest' : sample];
  const list = listOf(heading, shown.map((offer) => offered(offer, kind)), kind !== 'same' && 'compared');
  list.className = 'offers';
  return list;
}

/** The price poe2scout has for a unique, which is that of a single offer. */
function asSeen({ category, corrupted }, { price, offers }, dataset, reference) {
  return [
    h('div', { class: 'value' }, h('span', { class: 'about' }, 'from'), priceTag(price, pickUnit(price, dataset.refs, reference))),
    note(offers === 1 ? 'The only one on sale' : `The cheapest of ${offers.toLocaleString('en-US')} on sale, whatever its rolls`),
    // See prices.js for what poe2scout counts.
    corrupted && category !== 'jewel' && note('Corrupted ones like this aren’t counted.'),
  ];
}

const CERTAINTY = { high: 'Good estimate. ', medium: 'Rough estimate. ', low: 'Very rough estimate. ' };

/** The value according to what others ask for the same or a similar item right now. */
export function asEstimated(check, dataset, reference) {
  const { kind, isEdited, value } = check;
  const { price, isMost, trust } = value;
  const isAlike = kind === 'same' && trust !== 'medium'; // then it's simply what they cost
  const unit = pickUnit(price, dataset.refs, reference);
  // More digits would promise more than an estimate can keep.
  const shown = isAlike || isMost ? price : Number((price / unit.inBase).toPrecision(2)) * unit.inBase;
  // What the player searches for doesn't have to be as good as their item.
  const about = !isMost ? '≈' : isEdited ? 'from' : 'up to';
  return [
    h('div', { class: 'value' }, h('span', { class: 'about' }, about), priceTag(shown, unit)),
    !(isEdited && isMost) && note(groundsOf(check, dataset, reference)),
  ].filter(Boolean);
}

/** Which offers the value comes from. */
function groundsOf(check, dataset, reference) {
  const { kind, isEdited, total, isAbout, isPartial, looked, closest, value } = check;
  const { count, isMost, trust } = value;
  const range = rangeOf(value, dataset, reference);
  const certainty = isEdited || isMost || (kind === 'same' && trust === 'high') ? '' : CERTAINTY[trust];
  if (isAbout && total < 3) {
    const fit = kind === 'rolls' ? `${count === 1 ? 'has' : 'have'} every roll as good` : `${count === 1 ? 'matches' : 'match'} yours`;
    return `${certainty}Of the ${looked} cheapest that came into question, only ${count === 1 ? 'one' : count} ${fit}, for ${range}.${closest ? othersOf(closest, 'next ', dataset, reference) : ''}`;
  }
  if (!isEdited && (isMost || closest)) {
    const which = { same: ['is on sale', 'are on sale'], rolls: ['on sale has every roll as good', 'on sale have every roll as good'], similar: ['on sale matches yours', 'on sale match yours'] }[kind];
    const matches = total === 1 ? `Only one ${which[0]}` : `Only ${total} ${which[1]}`;
    return `${certainty}${matches}${isMost && total === 1 ? '' : `, for ${range}`}.${closest ? othersOf(closest, 'next ', dataset, reference) : ''}`;
  }
  const costs = `${count === 1 ? 'costs' : 'cost'} ${range}`;
  const cheapest = count === 1 ? 'The cheapest' : `The ${count} cheapest`;
  if (isEdited || kind === 'same') return `${certainty}${cheapest} ${costs}.`;
  const like = kind === 'rolls' ? 'with every roll as good' : 'that match';
  const doubt = isPartial ? ' The trade site took only a part of the search, so yours is probably worth more.' : '';
  return `${certainty}${count === total ? `The ${total}` : `${cheapest} of ${isAbout ? 'about ' : ''}${total.toLocaleString('en-US')}`} ${like} ${costs}.${doubt}`;
}

/** What to say if nothing on sale matches. A price made from other offers would only look like one. */
function withoutMatch(check, dataset, reference) {
  const { kind, basis: { by }, closest, looked, isAbout } = check;
  const isLoosest = by === 'any' || (kind === 'similar' && by === 'wide');
  if (!closest && isLoosest) return [note(kind === 'similar' ? 'Nobody is selling anything similar right now.' : 'Nobody is selling this right now.')];
  const grounds = `${isAbout ? `None of the ${looked} cheapest that came into question` : 'None on sale'} has ${kind === 'rolls' ? 'every roll as good' : 'at least 90% of everything that counts'}.`;
  return [
    h('div', { class: 'value' }, 'No match'),
    note(grounds, closest && `${othersOf(closest, '', dataset, reference)} That’s only a rough guide.`),
    isAbout && note('The trade site took only a simpler search. Your browser can go through all of them if you are signed in there.'),
  ];
}

/** What those cost that don't match, but come close. */
function othersOf(closest, next, dataset, reference) {
  const { count } = closest;
  return ` The ${count === 1 ? '' : `${count} `}${next}closest ${count === 1 ? 'costs' : 'cost'} ${rangeOf(closest, dataset, reference)}.`;
}

/** "2 to 3 div", but "12 ex to 2 div" */
function rangeOf({ low, high }, dataset, reference) {
  const [from, to] = [low, high].map((base) => {
    const { inBase, short } = pickUnit(base, dataset.refs, reference);
    return [formatPrice(base / inBase), short];
  });
  return from.join() === to.join() ? to.join(GLUE) : `${from[1] === to[1] ? from[0] : from.join(GLUE)} to ${to.join(GLUE)}`;
}

/** Where each roll of a unique is between the worst and the best. */
function rolls({ traits, total }, one, dataset, reference) {
  const rows = traits.map(({ words, place }) => [h('span', {}, words), when(percent(place)), h('meter', { value: place })]);
  const overall = rows.length > 1 ? `: ${percent(average(traits.map(({ place }) => place)))}` : '';
  return [
    listOf(`How well it rolled${overall}`, rows, 'rolls'),
    total !== undefined && one && note('With any rolls from ', priceTag(one.price, pickUnit(one.price, dataset.refs, reference))),
  ];
}

/**
 * What a rare or magic item rolled, with the tiers, and what of it the price depends on. The player
 * should be able to judge the comparison.
 */
function modifiers({ item, mods, traits, basis, total }) {
  const hasValue = traits.some(({ weight }) => weight > 0);
  const count = hasValue ? (total ? basis.count : traits.filter(({ weight }) => weight >= 1).length || 1) : 0;
  const isMinor = ({ trait }) => trait < 0 || trait >= count;
  const hasTiers = mods.some(({ tiers }) => tiers.length > 0); // relics, for example, have none
  const [intro, what] = total === undefined ? ['The price depends on', 'words'] : ['A match has at least', 'least'];
  return [
    mods.length > 0 &&
      h(
        'section',
        { class: 'modifiers' },
        h('h2', {}, 'Modifiers'),
        h('ul', {}, ...mods.map((mod) => h('li', { class: isMinor(mod) && 'minor' }, hasTiers && tierTags(mod.tiers), h('span', {}, mod.words)))),
      ),
    hasValue && h('p', { class: 'note grounds' }, `${intro}: ${traits.slice(0, count).map((trait) => trait[what]).join(', ')}`),
    !hasValue && !item.unread.length && note('As far as this app knows, nobody pays more for any of its modifiers.'),
  ];
}

export const note = (...content) => h('p', { class: 'note' }, ...content);

export const percent = (share) => `${Math.round(share * 100)}%`;

/** @param rows  a list of columns for each. More than two need a class that says how wide they are */
export function listOf(heading, rows, className) {
  return h('section', {}, h('h2', {}, heading), h('ol', { class: className }, ...rows.map((columns) => h('li', {}, ...columns))));
}

function offered({ amount, name, picture, listedAt, match }, kind) {
  const age = formatAge(Date.now() - listedAt);
  return [amountTag(amount, name, picture), kind !== 'same' && when(comparison(match, kind)), when(age === 'just now' ? age : `${age} ago`)];
}

/** Only what an offer has, and not whether it is "better". That depends on what somebody needs. */
export function comparison(match, kind) {
  if (match === null) return '';
  return kind === 'rolls' ? `rolled ${percent(match)}` : `${percent(match)} match`;
}

/** One row per day, newest first, in the currency of the headline and at that day's rates. */
export function daily(unique, dataset, reference) {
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

export const when = (text) => h('span', { class: 'when' }, text);

export function amountTag(amount, name, picture) {
  return h('span', { class: 'price-tag' }, h('b', {}, formatPrice(amount)), icon(picture, name, 'orb'), h('span', { class: 'currency' }, name));
}

/** Beside the tooltip, on the side with more room. */
export function place(root, { box, at, area }) {
  const { width, height } = root.getBoundingClientRect();
  const gap = 10;
  // Without a tooltip, keep clear of the cursor instead.
  const { x, y, width: across } = box ?? { x: at.x - 12, y: at.y + 26, width: 24 };
  const isRight = area.width - (x + across) >= x;
  const left = isRight ? x + across + gap : x - gap - width;
  root.style.left = `${Math.min(Math.max(left, MARGIN), area.width - width - MARGIN)}px`;
  root.style.top = `${Math.max(Math.min(y, area.height - height - MARGIN), MARGIN)}px`;
}
