// "What if" in the panel: what the item would sell for with other modifiers on it, side by side. For
// example with each of the three that a desecration offers, as the player can take only one of them.
//
// What can be added comes from the list in optionsFor(), and what it does to the price from
// PriceCheck.compare(). Only the player starts that, with the button or Enter.

import { formatPrice, pickUnit } from '../shared/pricing.js';
import { note } from './check.js';
import { h, update } from './dom.js';
import { priceTag, tierTags } from './parts.js';

const KINDS = { with: 'Add a modifier', roll: 'Change a roll', without: 'Remove one' };
// Each takes one or two searches, and the site allows only a few at a time.
const MOST = 4;
// The guesses are typically off by this much, so smaller differences say nothing.
const NOTICEABLE = 1.1;

// Each alternative is { id, parts: [{ kind, option, values }] }, with "option" from optionsFor(). It gets
// another id with every change, so that an answer that is still on its way for the old one goes nowhere.
let alternatives = [];
let lastId = 0;
let kind = 'with';
let typed = '';
let at = 0; // the place of the entry in the list that Enter takes
let extended = null; // the alternative that gets the next modifier as well, instead of a new one
let latest = null; // the arguments of the last call

/** For another item. */
export function startOver() {
  [alternatives, kind, typed, at, extended] = [[], 'with', '', 0, null];
}

/**
 * @param onBack    called when the player wants to see the search again
 * @param onResize  called when it may have become higher
 */
export function renderWhatIf(root, view, data, settings, { onBack, onResize }) {
  latest = { root, view, data, settings, onResize };
  const { whatIf } = view.check;
  if (!root.childNodes.length) {
    const field = h('input', { class: 'find', type: 'text', maxlength: 60, spellcheck: 'false', 'aria-label': 'Find a modifier', onkeydown: chooseByKey, oninput() { [typed, at] = [field.value, 0]; renderList(); } });
    root.append(
      h('div', { class: 'kinds', role: 'group', 'aria-label': 'What to change' }, h('h2', {}, 'What if'), ...Object.entries(KINDS).map(([name, label]) => h('button', { type: 'button', 'data-kind': name, onclick: () => show(name) }, label))),
      field,
      h('ul', { class: 'choose' }),
      h('div', { class: 'alternatives' }),
      h('div', { class: 'explain' }),
      h('div', { class: 'actions' }, settings.offersInPanel && h('button', { type: 'submit', class: 'main' }, 'Compare'), h('button', { type: 'button', onclick: onBack }, 'Back to the search')),
    );
    root.addEventListener('submit', compare);
    renderAlternatives();
  }
  if (root.options !== whatIf?.options) {
    root.options = whatIf.options;
    renderList();
  }
  renderOutcomes();
}

function show(name) {
  [kind, typed, at] = [name, '', 0];
  renderList();
  latest.root.querySelector('.find').focus();
}

// ---- The list to choose from ------------------------------------------------------------------

/** What the list shows, as far as it has all the words that the player typed. */
function entries() {
  if (isFull()) return [];
  const { options } = latest.view.check.whatIf ?? {};
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const textOf = ({ words: text, affixes, isDesecrated }) => `${text} ${affixes.join(' ')} ${isDesecrated ? 'desecrated' : ''}`.toLowerCase();
  const all = options ? (kind === 'with' ? options.more : options.own) : [];
  return all.filter((option) => (kind !== 'roll' || option.values.flat().length > 0) && words.every((word) => textOf(option).includes(word)));
}

/** Whether there is no place for another alternative. */
const isFull = () => alternatives.length === MOST && !extended;

function renderList() {
  const { root, view } = latest;
  for (const button of root.querySelectorAll('.kinds button')) button.ariaPressed = String(button.dataset.kind === kind);
  const field = root.querySelector('.find');
  if (field.value !== typed) field.value = typed;
  field.placeholder = extended
    ? `What else changes on number ${alternatives.indexOf(extended) + 1}?`
    : kind === 'with' ? 'Type a part of it, such as “chaos res”' : 'Type a part of it, or click one';
  const { whatIf } = view.check;
  const list = entries();
  at = Math.min(at, Math.max(list.length - 1, 0));
  root.querySelector('.choose').replaceChildren(
    ...list.map((option, i) =>
      h(
        'li',
        {},
        h(
          'button',
          {
            type: 'button',
            tabindex: -1,
            'aria-current': typed && i === at ? 'true' : null,
            onmousedown: (event) => event.preventDefault(), // the next one can be typed right away
            onclick: () => choose(option),
          },
          h('span', { class: 'words' }, kind === 'without' ? option.whole : option.words),
          h('span', { class: 'when' }, [option.isDesecrated && 'desecrated', ...new Set(option.affixes)].filter(Boolean).join(' ')),
        ),
      ),
    ),
    ...(list.length || !whatIf ? [] : [h('li', { class: 'note' }, whyEmpty(whatIf))]),
  );
  root.querySelector('.choose [aria-current]')?.scrollIntoView({ block: 'nearest' });
}

function whyEmpty({ options }) {
  if (isFull()) return `${MOST} at a time is the most. Remove one with ✕ to try another.`;
  if (!options) return 'This app has no list of modifiers for this kind of item.';
  return kind === 'with' ? 'Nothing like that can be added to this item.' : 'The item has nothing like that.';
}

function chooseByKey(event) {
  const list = entries();
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) at = Math.min(Math.max(at + step, 0), list.length - 1);
  // With nothing typed, Enter compares.
  else if (event.key !== 'Enter' || !typed.trim()) return;
  event.preventDefault();
  if (step) renderList();
  else if (list[at]) choose(list[at]);
}

function choose(option) {
  const part = { kind, option, values: option.values.map((line) => [...line]) };
  const isSame = (other) => other.option.family === option.family && other.option.mod === option.mod;
  if (extended) {
    // The last choice counts, such as removing a modifier instead of changing its roll.
    extended.parts = [...extended.parts.filter((other) => !isSame(other)), part];
    touch(extended);
  } else alternatives.push({ id: ++lastId, parts: [part] });
  [typed, at, extended] = ['', 0, null];
  renderAll();
}

function renderAll() {
  renderAlternatives();
  renderList();
  renderOutcomes();
  latest.onResize();
}

// ---- What the player chose --------------------------------------------------------------------

/** Call when an alternative has changed. What was said about it no longer counts. */
function touch(alternative) {
  alternative.id = ++lastId;
}

const changesOf = ({ parts }) =>
  parts.map(({ kind: what, option: { family, mod }, values }) => ({ with: { kind: what, family, values }, roll: { kind: what, mod, values: values[0] }, without: { kind: what, mod } })[what]);

function compare(event) {
  event.preventDefault();
  if (alternatives.length && latest.settings.offersInPanel) bridge.send('compare', alternatives.map((one) => ({ id: one.id, changes: changesOf(one) })));
}

function renderAlternatives() {
  const { root } = latest;
  root.querySelector('.alternatives').replaceChildren(
    ...alternatives.map((one, i) =>
      h(
        'div',
        { class: one === extended ? 'alternative extended' : 'alternative' },
        h('span', { class: 'number' }, i + 1),
        h('div', { class: 'parts' }, ...one.parts.map((part, n) => describe(part, one, n === 0))),
        h('button', { type: 'button', class: 'link remove', 'aria-label': `Remove number ${i + 1}`, 'data-tip': 'Remove', onclick: () => remove(one) }, '✕'),
        h('div', { class: 'outcome' }),
        h(
          'div',
          { class: 'more' },
          h('button', { type: 'button', class: 'link', 'data-tip': 'Change something else on this one as well, such as what it replaces', onclick: () => extend(one) }, 'and…'),
          h('button', { type: 'button', class: 'link', 'data-tip': 'Open a search for items like this one', onclick: () => bridge.send('openAlternative', changesOf(one)) }, 'trade site'),
        ),
        h('p', { class: 'obstacle', hidden: true }),
      ),
    ),
  );
}

function remove(one) {
  alternatives = alternatives.filter((other) => other !== one);
  if (extended === one) extended = null;
  renderAll();
}

function extend(one) {
  extended = extended === one ? null : one;
  [...latest.root.querySelectorAll('.alternative')].forEach((row, i) => row.classList.toggle('extended', alternatives[i] === extended));
  renderList();
  latest.root.querySelector('.find').focus();
}

/** One change, with a field for every number in it. */
function describe({ kind: what, option, values }, one, isFirst) {
  if (what === 'without') return h('p', { class: 'part' }, isFirst ? 'Without ' : 'without ', option.whole);
  const { lines, tiers } = option;
  const fields = [];
  const line = (text, l) => {
    let n = 0;
    return text.split(/(#)/).map((piece) => {
      if (piece !== '#') return piece;
      const place = n++;
      const sign = place === 0 && /^#%? to/.test(text) && '+'; // as the game writes it
      const field = h('input', {
        type: 'number',
        step: 'any',
        value: values[l][place],
        'aria-label': text,
        onfocus: () => field.select(),
        oninput() {
          if (field.value === '') return;
          values[l][place] = Number(field.value);
          touch(one);
          showTier();
          renderOutcomes();
        },
      });
      fields.push(() => { field.value = values[l][place]; });
      return [sign, field];
    });
  };
  const texts = lines.flatMap((text, l) => [l > 0 && ', ', ...line(text, l).flat()]).filter(Boolean);

  // Which tier it is, with buttons to go to the next one.
  const isIn = ({ ranges }) => ranges.every((numbers, l) => numbers.every(([low, high], n) => low <= values[l][n] && values[l][n] <= high));
  const current = () => tiers.findIndex(isIn);
  const badge = h('span', { class: 'tiers' });
  const go = (step) => {
    const from = current();
    const to = from < 0 ? 0 : from + step;
    if (!tiers[to]) return;
    tiers[to].values.forEach((numbers, l) => { values[l] = [...numbers]; });
    for (const refresh of fields) refresh();
    touch(one);
    showTier();
    renderOutcomes();
  };
  const [better, worse] = [[-1, '‹', 'A better tier'], [1, '›', 'A worse tier']].map(([step, sign, label]) => h('button', { type: 'button', class: 'link step', 'aria-label': label, 'data-tip': label, onclick: () => go(step) }, sign));
  const showTier = () => {
    const place = current();
    const number = tiers[place]?.number;
    update(badge, ...(number ? tierTags([{ best: number, worst: number, of: Math.max(...tiers.map((tier) => tier.number)), isSure: true }]).childNodes : [h('span', { class: 'tier', 'data-rank': 'only', 'data-tip': 'No tier has these numbers' }, '–')]));
    better.disabled = place === 0;
    worse.disabled = place === tiers.length - 1;
  };
  if (tiers.length) showTier();
  return h('p', { class: 'part' }, tiers.length > 1 && h('span', { class: 'stepper' }, better, badge, worse), tiers.length === 1 && badge, ...texts);
}

/** What keeps a change from happening in the game, as far as this app can tell. */
function obstacleTo({ parts }, { room, taken }) {
  const count = (what, affix) => parts.filter((part) => part.kind === what && part.option.affixes.length === 1 && part.option.affixes[0] === affix).length;
  const full = ['prefix', 'suffix'].find((affix) => count('with', affix) > 0 && taken[affix] - count('without', affix) + count('with', affix) > room[affix]);
  return full && `All ${room[full]} ${full}es are taken, so one has to go for it.`;
}

// ---- What it comes to -------------------------------------------------------------------------

function renderOutcomes() {
  const { root, view, settings } = latest;
  const { item, whatIf } = view.check;
  const answers = alternatives.map(({ id }) => whatIf?.results?.find((result) => result.id === id));
  const gains = answers.map((answer) => answer?.gain ?? 0);
  const isDone = answers.length > 1 && answers.every((answer) => answer && !answer.isSearching);
  const [first, second] = gains.toSorted((a, b) => b - a);
  const best = isDone && first >= second * NOTICEABLE ? gains.indexOf(first) : -1;
  [...root.querySelectorAll('.alternative')].forEach((row, i) => {
    const obstacle = whatIf?.options && obstacleTo(alternatives[i], whatIf.options);
    row.classList.toggle('best', i === best);
    update(row.querySelector('.outcome'), ...outcome(answers[i], i === best));
    Object.assign(row.querySelector('.obstacle'), { hidden: !obstacle, textContent: obstacle ?? '' });
  });

  const isOver = item.mirrored ? 'Mirrored' : item.sanctified ? 'Sanctified' : item.corrupted && 'Corrupted';
  const isKnown = answers.some((answer) => answer?.gain);
  update(
    root.querySelector('.explain'),
    isOver && note(`${isOver} items can’t be changed any more, so this only says what others are worth.`),
    !settings.offersInPanel
      ? note('Live offers are off, so the app can’t compare prices. “trade site” opens a search for each one.')
      : isKnown
        ? note(...aboutPrices(whatIf.value), isDone && best < 0 ? 'The best are too close to tell apart.' : 'Less than 10% apart is too close to tell.')
        : !alternatives.length && note('Add what you can choose from, such as all three that a desecration offers. Then compare what the item would sell for.'),
  );
  const button = root.querySelector('.actions .main');
  if (button) button.disabled = !alternatives.length || answers.every((answer) => answer && !answer.problem);
}

function aboutPrices(value) {
  const { data, settings } = latest;
  return value ? ['As it is, the item is worth ', tagFor(value.price, data.dataset, settings), '. '] : ['Nothing on sale matches the item, so there is no price, only how much more or less it would be. '];
}

/** A price with as many digits as a guess can keep. */
function tagFor(price, dataset, { reference }) {
  const unit = pickUnit(price, dataset.refs, reference);
  return h('span', { class: 'guess' }, '≈ ', priceTag(Number((price / unit.inBase).toPrecision(2)) * unit.inBase, unit));
}

function outcome(answer, isBest) {
  if (!answer) return [];
  const { isSearching, problem, gain, price, isRough } = answer;
  if (isSearching) return [h('span', { class: 'when' }, 'Comparing…')];
  if (problem) return [h('span', { class: 'failure' }, problem)];
  if (!gain) return [h('span', { class: 'when' }, 'Too few on sale to compare with')];
  const { data, settings } = latest;
  const isSame = gain < NOTICEABLE && gain > 1 / NOTICEABLE;
  return [
    price && tagFor(price, data.dataset, settings),
    isSame ? h('span', { class: 'when' }, 'about the same') : h('span', { class: gain > 1 ? 'better' : 'worse' }, inWords(gain)),
    isRough && h('span', { class: 'when', 'data-tip': 'Only a few on sale have it' }, 'rough guess'),
    isBest && h('span', { class: 'tag' }, 'best'),
  ].filter(Boolean);
}

/** "+35%", "−20%" or "3.2×" */
function inWords(gain) {
  if (gain >= 3) return `${formatPrice(Number(gain.toPrecision(2)))}×`;
  return `${gain > 1 ? '+' : '−'}${Math.round(Math.abs(gain - 1) * 100)}%`;
}
