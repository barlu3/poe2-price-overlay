// The panel beside an item once the player wants to change something in it: every modifier with a
// tick and the least and the most it may have, a button to search again, and all offers, each with
// its details beside the panel while the mouse is on it.
//
// The layout follows the price check of Exiled Exchange 2:
// https://github.com/Kvan7/Exiled-Exchange-2

import { displayHotkey } from '../shared/hotkey.js';
import { formatPrice, pickUnit } from '../shared/pricing.js';
import { formatAge } from '../trade/estimate.js';
import { amountTag, comparison, daily, headline, listOf, note, percent, place, title, when } from './check.js';
import { h } from './dom.js';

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
let latest = null; // the arguments of the last call

export function renderEditor(root, view, data, settings) {
  const { check } = view;
  latest = { root, view, data, settings };
  if (check.number !== number || !root.querySelector('.editor')) {
    // Once closed it starts over, even for the same item.
    number = check.number;
    [edits, isTouched, showsAll, shownForm] = [null, false, false, null];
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
  hideOffer();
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

/** One modifier: tick, text, and its two numbers. */
function line({ filter: { words, limits, place: rolled, isAverage }, i }) {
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
    h('label', {}, tick, h('span', {}, words), rolled !== null && h('span', { class: 'when' }, percent(rolled))),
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

function renderSummary() {
  const { root, view, data, settings } = latest;
  const { isEdited, total, isSearching, problem, isLoose, found } = view.check;
  const cheapest = found?.find(({ inBase }) => inBase);
  const { dataset } = data;
  const parts = [];
  if (view.isOpening) parts.push(note('Opening the trade site…'));
  if (!isEdited) parts.push(...headline(view, dataset, settings));
  else if (cheapest) parts.push(h('div', { class: 'value' }, h('span', { class: 'about' }, 'from'), amountTag(cheapest.amount, cheapest.name, cheapest.picture)));
  if (isEdited && total !== undefined) parts.push(note(total === 0 ? 'Nobody is selling one like this. Untick something or lower a number.' : `${total.toLocaleString('en-US')} on sale match your search`));
  if (isLoose) parts.push(note('The trade site found these totals too complex. This searched for the biggest single modifier behind each instead, so some offers have less than you asked for.'));
  if (problem) parts.push(h('p', { class: 'problem' }, problem));
  if (isSearching && !view.isOpening) parts.push(note('Searching the trade site…'));
  if (!settings.offersInPanel) parts.push(note(`Live offers are off, so this opens your search in the browser. The settings say why (${displayHotkey(settings.hotkey)}, then the gear).`));
  root.querySelector('.summary').replaceChildren(...parts);
}

function renderResults() {
  const { root, view, data, settings } = latest;
  const { found, kind, seen, item } = view.check;
  const results = root.querySelector('.results');
  hideOffer();
  if (!found?.length) {
    const one = !item.candidates && !settings.offersInPanel && seen[0];
    return results.replaceChildren(...(one ? [listOf('Cheapest offer each day', daily(one, data.dataset, settings.reference))] : []));
  }
  const canCompare = kind !== 'same';
  const heads = [
    ['price', 'Price'],
    canCompare && (kind === 'rolls' ? ['match', 'Rolled', '100% is a perfect roll'] : ['match', 'Match', 'How good it is overall. Yours is 100%']),
    item.rarity === 'gem' ? ['level', 'Level', 'Level of the gem'] : ['level', 'iLvl', 'Item level'],
    ['listed', 'Listed', 'How long ago'],
    ['seller', 'Seller'],
  ].filter(Boolean);
  results.replaceChildren(
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, ...heads.map(([name, text, tip]) => h('th', { class: name, 'data-tip': tip }, text)))),
      h('tbody', {}, ...found.map((offer) => offerRow(item.rarity === 'gem' ? { ...offer, itemLevel: gemLevel(offer) } : offer, kind, canCompare))),
    ),
  );
}

const gemLevel = ({ properties }) => properties.map((text) => text.match(/^Level: (\d+)/)?.[1]).find(Boolean) ?? null;

function offerRow(offer, kind, canCompare) {
  const { dataset } = latest.data;
  const { amount, name, picture, match, itemLevel, listedAt, seller, inBase } = offer;
  // For prices in an unusual currency, what they come to in the usual one.
  const unit = inBase && pickUnit(inBase, dataset.refs, latest.settings.reference);
  const converted = unit && unit.short !== name ? `≈ ${formatPrice(inBase / unit.inBase)} ${unit.short}` : '';
  const row = h(
    'tr',
    { tabindex: 0, onpointerenter: () => showOffer(offer, row), onpointerleave: hideOffer, onfocus: () => showOffer(offer, row), onblur: hideOffer },
    h('td', {}, amountTag(amount, name, picture), converted && when(converted)),
    canCompare && h('td', { class: match >= 0.95 && kind !== 'rolls' ? 'good' : '' }, match === null ? '–' : percent(match)),
    h('td', {}, itemLevel ?? '–'),
    h('td', {}, formatAge(Date.now() - listedAt)),
    h('td', { class: 'seller' }, seller ?? ''),
  );
  return row;
}

/** The item of an offer, with what the player's one has of the same beside every modifier. */
function showOffer({ title: itsName, type, seller, itemLevel, isCorrupted, properties, mods, missing, match }, row) {
  const { view } = latest;
  const { item, kind } = view.check;
  const root = document.getElementById('offer');
  root.dataset.rarity = item.rarity;
  root.replaceChildren(
    ...[
      title({ name: offerName(itsName, item), type: type || item.type }),
      h('p', { class: 'note' }, [seller && `Sold by ${seller}`, itemLevel && `${item.rarity === 'gem' ? '' : 'item '}level ${itemLevel}`, isCorrupted && 'corrupted', kind === 'similar' && comparison(match, kind) && `overall ${comparison(match, kind)}`].filter(Boolean).join('  ·  ')),
      properties.length > 0 && h('ul', { class: 'properties' }, ...properties.map((text) => h('li', {}, text))),
      mods.length > 0 &&
        h(
          'ul',
          { class: 'mods' },
          ...mods.map(({ text, mine, difference }) => h('li', {}, h('span', {}, text), h('span', { class: mine === null ? 'when' : difference > 0 ? 'better' : difference < 0 ? 'worse' : 'when' }, mine === null ? (item.rarity === 'gem' ? '' : 'not on yours') : difference === 0 ? 'same as yours' : `yours ${formatNumber(mine)}`))),
        ),
      missing.length > 0 && h('section', {}, h('h2', {}, 'Only on yours'), h('ul', {}, ...missing.map((text) => h('li', {}, text)))),
    ].filter(Boolean),
  );
  root.hidden = false;
  beside(root, latest.root.getBoundingClientRect(), row.getBoundingClientRect(), view.area);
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
