// The panel beside an item once the player wants to change something in it: every modifier with a
// tick and the least and the most it may have, a button to search again, and all offers. Each shows
// its details beside the panel while the mouse is on it. A click keeps them there, with the way to
// the seller.
//
// The layout follows the price check of Exiled Exchange 2:
// https://github.com/Kvan7/Exiled-Exchange-2

import { displayHotkey } from '../shared/hotkey.js';
import { formatPrice, pickUnit } from '../shared/pricing.js';
import { formatAge } from '../trade/estimate.js';
import { aboutRefusal, amountTag, asEstimated, comparison, daily, demandFor, headline, listOf, note, percent, place, title, when } from './check.js';
import { h, svg } from './dom.js';
import { tierTags } from './parts.js';

const CLOSENESS = {
  wide: ['Loose', 'Allows much lower rolls: 60% of yours, or 30% of the range less on uniques'],
  close: ['Close', 'Allows somewhat lower rolls: 80% of yours, or 10% of the range less on uniques'],
  near: ['Near', 'Only a little lower: 90% of yours, or as high as yours on uniques'],
  exact: ['Same', 'At least as good as yours in everything ticked'],
};
const CHOICES = {
  corrupted: [['no', 'Not corrupted'], ['yes', 'Corrupted'], ['any', 'Corrupted or not']],
  listed: [['any', 'Listed any time'], ['day', 'Listed since yesterday'], ['days', 'Listed in 3 days'], ['week', 'Listed in a week']],
};

// What is being edited. The page is sent the whole check again and again while the app finds out
// more, and none of that may undo what the player did in the meantime.
let number = null;
let edits = null;
let isTouched = false;
let showsAll = false;
let shownForm = null; // what the form was built from
let pinned = null; // the id of the offer that was clicked
let latest = null; // the arguments of the last call

export function renderEditor(root, view, data, settings) {
  const { check } = view;
  latest = { root, view, data, settings };
  if (check.number !== number || !root.querySelector('.editor')) {
    // Once closed it starts over, even for the same item.
    number = check.number;
    [edits, isTouched, showsAll, shownForm, pinned] = [null, false, false, null, null];
    root.dataset.rarity = check.item.rarity;
    root.replaceChildren(
      title(check.item),
      h('div', { class: 'editor' }, h('div', { class: 'summary' }), h('form', { onsubmit: submit }), h('div', { class: 'results' })),
    );
  }
  if (!isTouched) edits = structuredClone(check.search.edits);
  if (formKey() !== shownForm) {
    shownForm = formKey();
    renderForm(root.querySelector('form'), check);
  }
  renderSummary();
  renderResults();
  place(root, view);
}

/** What the form depends on. Once the player has changed something, it is only rebuilt for them. */
function formKey() {
  const { view, settings } = latest;
  return JSON.stringify([isTouched ? 'mine' : edits, settings.offersInPanel, view.check.search.filters]);
}

function changed({ rebuild = false } = {}) {
  isTouched = true;
  // Rebuilding the form with the next news would take the focus away while someone is typing.
  shownForm = formKey();
  bridge.send('changeSearch', edits);
  if (rebuild) rebuildForm();
  else latest.root.querySelector('.reset').hidden = false;
}

function submit(event) {
  event.preventDefault();
  if (!latest.settings.offersInPanel) return openSite();
  bridge.send('searchOffers', edits);
}

const openSite = () => bridge.send('openOffers', edits);

// ---- The search -------------------------------------------------------------------------------

function renderForm(form, { search: { filters, canChooseBase }, item }) {
  const lines = (group) => filters.map((filter, i) => ({ filter, i })).filter(({ filter }) => filter.group === group);
  const [main, other, own] = ['main', 'other', 'item'].map(lines);
  // Ticked ones must never be out of sight.
  const hidden = other.filter(({ i }) => !edits.lines[i].isOn);
  const shown = showsAll || !main.length ? other : other.filter((one) => !hidden.includes(one));
  const isFolded = hidden.length > 0 && shown.length < other.length;
  const hasNumbers = filters.some(({ limits, group }) => limits && group !== 'item');
  const { offersInPanel } = latest.settings;
  form.replaceChildren(
    ...[
      hasNumbers &&
        h(
          'div',
          { class: 'closeness', role: 'group', 'aria-label': 'How close the rolls have to be' },
          h('span', {}, 'Rolls'),
          ...Object.entries(CLOSENESS).map(([name, [label, explanation]]) => h('button', { type: 'button', 'data-tip': explanation, onclick: () => setAll(name) }, label)),
        ),
      h(
        'div',
        { class: 'lines' },
        ...[...main, ...shown].map(line),
        isFolded &&
          h(
            'button',
            { type: 'button', class: 'link more', onclick() { showsAll = true; rebuildForm(); } },
            `Show ${hidden.length} more ${hidden.length === 1 ? 'modifier' : 'modifiers'}`,
          ),
        ...own.map(line),
      ),
      h(
        'div',
        { class: 'choices' },
        canChooseBase && choice('Base', [['any', 'Any base'], ['exact', `Only ${item.type}`]], edits.isExactBase ? 'exact' : 'any', (value) => { edits.isExactBase = value === 'exact'; }),
        item.rarity !== 'gem' && choice('Corrupted', CHOICES.corrupted, edits.corrupted, (value) => { edits.corrupted = value; }),
        choice('Listed', CHOICES.listed, edits.listed, (value) => { edits.listed = value; }),
      ),
      h(
        'div',
        { class: 'actions' },
        offersInPanel && h('button', { type: 'submit', class: 'main' }, 'Search'),
        h('button', { type: 'button', class: offersInPanel ? '' : 'main', onclick: openSite }, 'Open trade site'),
        h('button', { type: 'button', class: 'link reset', hidden: !isTouched, onclick: reset }, 'Reset'),
      ),
    ].filter(Boolean),
  );
}

/** One modifier: tick, tiers, text, and its two numbers. */
function line({ filter: { words, limits, place: rolled, tiers, isAverage }, i }) {
  const edit = edits.lines[i];
  const tick = h('input', {
    type: 'checkbox',
    onchange() {
      edit.isOn = tick.checked;
      row.classList.toggle('off', !edit.isOn);
      changed();
    },
  });
  tick.checked = edit.isOn;
  const number = (name) => {
    const field = h('input', {
      type: 'number',
      step: 'any',
      placeholder: name,
      value: edit[name],
      'aria-label': `${name === 'min' ? 'Least' : 'Most'} for ${words}`,
      'data-tip': isAverage ? 'The trade site counts the average of the two numbers' : null,
      onfocus: () => field.select(),
      oninput() {
        edit[name] = field.value === '' ? null : Number(field.value);
        // Nobody types a number for something that shouldn't count.
        edit.isOn = tick.checked = true;
        row.classList.remove('off');
        changed();
      },
    });
    return field;
  };
  const row = h(
    'div',
    { class: `line${edit.isOn ? '' : ' off'}` },
    h('label', {}, tick, h('span', { class: 'words' }, words), tiers.length > 0 && tierTags(tiers), rolled !== null && h('span', { class: 'when' }, percent(rolled))),
    limits && number('min'),
    limits && number('max'),
  );
  return row;
}

/** A button that goes through its options. The browser's own lists can open behind an always-on-top window. */
function choice(label, options, selected, set) {
  let at = options.findIndex(([value]) => value === selected);
  const button = h(
    'button',
    {
      type: 'button',
      'data-tip': `${label}: ${options.map(([, text]) => text.toLowerCase()).join(' / ')}. Click for the next one.`,
      onclick() {
        at = (at + 1) % options.length;
        button.textContent = options[at][1];
        set(options[at][0]);
        changed();
      },
    },
    options[at][1],
  );
  return button;
}

/** Sets the numbers of all modifiers, ticked or not. */
function setAll(closeness) {
  latest.view.check.search.filters.forEach(({ limits, isWorse, group }, i) => {
    if (limits && group !== 'item') Object.assign(edits.lines[i], isWorse ? { min: null, max: limits[closeness] } : { min: limits[closeness], max: null });
  });
  changed({ rebuild: true });
}

function reset() {
  edits = structuredClone(latest.view.check.search.edits);
  changed({ rebuild: true });
}

function rebuildForm() {
  const { root, view } = latest;
  renderForm(root.querySelector('form'), view.check);
  place(root, view);
}

// ---- The answer -------------------------------------------------------------------------------

/** What the player's own search has found so far. */
function outcome({ total, isLoose, looked, found, isSearching }) {
  if (total === 0) return 'Nobody is selling one like this. Untick something or lower a number.';
  if (!isLoose) return `${total.toLocaleString('en-US')} on sale ${total === 1 ? 'matches' : 'match'} your search`;
  const enough = found.length === 0 ? 'none has' : found.length === 1 ? 'one has' : `${found.length} have`;
  const rest = found.length || isSearching ? '' : ' “Open trade site” goes through all of them, if you are signed in there.';
  return `The trade site found this search too complex, so the app went through the offers itself. Of the ${looked} cheapest that came into question, ${enough} what you asked for.${rest}`;
}

function renderSummary() {
  const { root, view, data, settings } = latest;
  const { isEdited, total, value, isSearching, problem } = view.check;
  const { dataset } = data;
  const parts = [];
  if (view.isOpening) parts.push(note('Opening the trade site…'));
  if (!isEdited) parts.push(...headline(view, dataset, settings));
  else if (value) parts.push(...asEstimated(view.check, dataset, settings.reference));
  if (isEdited && total !== undefined) parts.push(note(outcome(view.check)));
  if (isEdited && view.check.demand) parts.push(demandFor(view.check));
  if (problem) parts.push(h('p', { class: 'problem' }, problem));
  parts.push(...[aboutRefusal(view.check, settings, '')].filter(Boolean));
  if (isSearching && !view.isOpening) parts.push(note('Searching the trade site…'));
  if (!settings.offersInPanel) parts.push(note(`Live offers are off, so this opens your search in the browser. The settings say why (${displayHotkey(settings.hotkey)}, then the gear).`));
  root.querySelector('.summary').replaceChildren(...parts);
}

function renderResults() {
  const { root, view, data, settings } = latest;
  const { found, kind, seen, item } = view.check;
  const results = root.querySelector('.results');
  // The list comes again as more offers arrive. That must not close the one the player clicked.
  if (!found?.some(({ id }) => id === pinned)) {
    pinned = null;
    hideOffer();
  }
  if (!found?.length) {
    const one = !item.candidates && !settings.offersInPanel && seen[0];
    return results.replaceChildren(...(one ? [listOf('Cheapest offer each day', daily(one, data.dataset, settings.reference))] : []));
  }
  const canCompare = kind !== 'same';
  const heads = [
    ['price', 'Price'],
    canCompare && (kind === 'rolls' ? ['match', 'Rolled', '100% is a perfect roll'] : ['match', 'Match', 'It has at least this much of everything that counts on yours. Green: a match']),
    item.rarity === 'gem' ? ['level', 'Level', 'Level of the gem'] : ['level', 'iLvl', 'Item level'],
    ['listed', 'Listed', 'How long ago'],
    ['seller', 'Seller'],
  ].filter(Boolean);
  results.replaceChildren(
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, ...heads.map(([name, text, tip]) => h('th', { class: name, 'data-tip': tip }, text)))),
      h('tbody', {}, ...found.map((offer) => offerRow(offer, kind, canCompare))),
    ),
  );
}

function offerRow(offer, kind, canCompare) {
  const { dataset } = latest.data;
  const { id, amount, name, picture, match, isMatch, level, listedAt, seller, inBase } = offer;
  // For prices in an unusual currency, what they come to in the usual one.
  const unit = inBase && pickUnit(inBase, dataset.refs, latest.settings.reference);
  const converted = unit && unit.short !== name ? `≈ ${formatPrice(inBase / unit.inBase)} ${unit.short}` : '';
  const row = h(
    'tr',
    {
      class: id === pinned && 'pinned',
      tabindex: 0,
      onpointerenter: () => peek(offer, row),
      onpointerleave: () => peek(null),
      onfocus: () => peek(offer, row),
      onblur: () => peek(null),
      onclick: () => pin(offer, row),
      onkeydown(event) {
        if (event.key !== 'Enter') return;
        event.preventDefault(); // it would press the button as well
        pin(offer, row);
        document.querySelector('#offer .main')?.focus();
      },
    },
    h('td', {}, amountTag(amount, name, picture), converted && when(converted)),
    canCompare && h('td', { class: isMatch && kind !== 'rolls' ? 'good' : '' }, match === null ? '–' : percent(match)),
    h('td', {}, level ?? '–'),
    h('td', {}, formatAge(Date.now() - listedAt)),
    h('td', { class: 'seller' }, seller ?? ''),
  );
  return row;
}

/** Shows an offer while the mouse is on it, unless one has been clicked. */
function peek(offer, row) {
  if (pinned) return;
  if (offer) showOffer(offer, row);
  else hideOffer();
}

/** Keeps an offer open. The mouse has to leave its row to get to the button beside the panel. */
function pin(offer, row) {
  releaseOffer();
  pinned = offer.id;
  row.classList.add('pinned');
  showOffer(offer, row);
}

/** @returns whether there was an offer that had been clicked */
export function releaseOffer() {
  if (!pinned) return false;
  pinned = null;
  latest.root.querySelector('.pinned')?.classList.remove('pinned');
  hideOffer();
  return true;
}

/** The item of an offer, with what the player's one has of the same beside every modifier. */
function showOffer(offer, row) {
  const { page, title: itsName, type, seller, level, isCorrupted, properties, totals, mods, missing, match } = offer;
  const { view } = latest;
  const { item, kind } = view.check;
  const root = document.getElementById('offer');
  const isPinned = offer.id === pinned;
  root.dataset.rarity = item.rarity;
  root.classList.toggle('pinned', isPinned);
  root.replaceChildren(
    ...[
      title({ name: offerName(itsName, item), type: type || item.type }),
      isPinned && h('button', { type: 'button', class: 'close', 'aria-label': 'Close this offer', onclick: releaseOffer }, svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: 'm6 6 12 12M18 6 6 18' }))),
      h(
        'div',
        { class: 'details' },
        h('p', { class: 'note' }, [seller && `Sold by ${seller}`, level && `${item.rarity === 'gem' ? '' : 'item '}level ${level}`, isCorrupted && 'corrupted', kind === 'similar' && comparison(match, kind)].filter(Boolean).join('  ·  ')),
        properties.length > 0 && h('ul', { class: 'properties' }, ...properties.map((text) => h('li', {}, text))),
        totals.length > 0 && h('ul', { class: 'mods' }, ...totals.map((total) => besideMine(total, item))),
        mods.length > 0 && h('ul', { class: 'mods' }, ...mods.map((mod) => besideMine(mod, item))),
        missing.length > 0 && h('section', {}, h('h2', {}, 'Only on yours'), h('ul', {}, ...missing.map((text) => h('li', {}, text)))),
      ),
      page && (isPinned ? wayTo(offer, item) : h('p', { class: 'source' }, 'Click to travel to the seller’s hideout')),
    ].filter(Boolean),
  );
  root.hidden = false;
  beside(root, latest.root.getBoundingClientRect(), row.getBoundingClientRect(), view.area);
}

/** Something an offer has, and what the player's item has of the same. */
function besideMine({ text, tiers = [], mine, difference }, { rarity }) {
  const [kind, words] =
    mine === null ? ['when', rarity === 'gem' ? '' : 'not on yours'] : difference === 0 ? ['when', 'same as yours'] : [difference > 0 ? 'better' : 'worse', `yours ${mine.map(formatNumber).join(' to ')}`];
  return h('li', {}, tierTags(tiers), h('span', { class: 'words' }, text), h('span', { class: kind }, words));
}

/**
 * How to get to the seller of an offer. The trade site has a button that takes the player's character
 * there. This app may not press it: that takes the player's login, and GGG allows it to no other
 * program. So it goes as far as the page with that button on it.
 */
function wayTo({ id, amount, name }, { rarity }) {
  // Random modifiers tell an item from anything else its seller has. All copies of a unique have the
  // same ones, though, and the page then lists every copy that the seller has of that level.
  const canHaveTwins = !['magic', 'rare'].includes(rarity);
  const button = h(
    'button',
    {
      type: 'button',
      class: 'main',
      onclick() {
        button.disabled = true;
        button.textContent = 'Opening the trade site…';
        bridge.send('visitSeller', id);
      },
    },
    'Open this offer on the trade site',
  );
  const hints = [
    'Press “Travel to Hideout” there and go back to the game. That button only shows if you are signed in.',
    canHaveTwins && `If the page lists several, look for the one that costs ${formatPrice(amount)} ${name}.`,
    'If it finds nothing, the item was just sold.',
  ];
  return h('section', { class: 'visit' }, h('h2', {}, 'Travel to the seller’s hideout'), button, h('p', {}, hints.filter(Boolean).join(' ')));
}

/** All copies of a unique have the same name, so the title has it already. Rares are told apart by theirs. */
const offerName = (name, item) => name ?? (item.rarity === 'unique' ? item.name : null);

const formatNumber = (value) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });

export function hideOffer() {
  document.getElementById('offer').hidden = true;
}

function beside(root, panel, row, area) {
  const { width, height } = root.getBoundingClientRect();
  const gap = 8;
  const isRight = area.width - panel.right >= panel.left;
  const left = isRight ? panel.right + gap : panel.left - gap - width;
  root.style.left = `${Math.min(Math.max(left, gap), area.width - width - gap)}px`;
  root.style.top = `${Math.max(Math.min(row.top - 40, area.height - height - gap), gap)}px`;
}
