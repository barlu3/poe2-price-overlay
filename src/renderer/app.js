// The page inside the overlay window: the price table and everything around it.
// The two things shown beside an item are in card.js (exchange price) and check.js (value of any
// item). Messages to and from the main process go through `bridge`.

import { displayHotkey, hotkeyFromEvent, hotkeyProblem } from '../shared/hotkey.js';
import { explainMissing, findItem, formatPrice, formatRate, priceIn, quote, searchItems } from '../shared/pricing.js';
import { renderCard } from './card.js';
import { renderCheck } from './check.js';
import { h, hideTip, icon } from './dom.js';
import { hideOffer, releaseOffer, renderEditor } from './editor.js';
import { OLD_DATA_HOURS, dataAge, priceTag, timeOf, trend } from './parts.js';

const $ = (id) => document.getElementById(id);

// Latest state from the main process.
let data = { dataset: null, leagues: [], status: { loading: true, error: null } };
let settings = { hotkey: '', checkHotkey: '', takenHotkeys: [], reference: 'exalted' };
let view = { mode: 'hidden' };

// What the player is looking at in the table.
let category = null;
let sort = { by: 'price', descending: true };
let searchSort = null; // null keeps search results in order of relevance
let selectedId = null;
let quantity = 1;
let gameItem = null; // an item from the game that is still to be looked up or has no price
let choosingHotkey = null; // the setting a new key is being chosen for

bridge.on('data', (next) => {
  data = next;
  render();
});
bridge.on('settings', (next) => {
  settings = next;
  render();
});
bridge.on('view', (next) => {
  view = next;
  document.body.dataset.mode = view.mode;
  hideTip();
  closePopovers();
  if (view.mode !== 'edit') {
    hideOffer();
    // Nothing of it may still be there for the next item.
    $('check').querySelector('.editor')?.remove();
  }
  if (view.mode === 'hidden') {
    // Two frames later the now empty page has been painted and the window may disappear.
    requestAnimationFrame(() => requestAnimationFrame(() => bridge.send('blank')));
    return;
  }
  if (view.mode === 'table') openTable(view.item);
  render();
  if (view.showsSettings) $('settings-button').click();
});

function openTable(item) {
  $('search').value = '';
  searchSort = null;
  selectedId = null;
  quantity = 1;
  gameItem = item;
  $('search').focus();
}

// ---- Rendering --------------------------------------------------------------------------------

function render() {
  if (view.mode === 'card') return renderCard($('card'), view, data, settings);
  if (view.mode === 'check') return renderCheck($('check'), view, data, settings);
  if (view.mode === 'edit') return renderEditor($('check'), view, data, settings);
  if (view.mode !== 'table') return;

  const focused = document.activeElement.id;
  showGameItem();
  renderHeader();
  renderNotices();
  renderCategories();
  renderRows();
  renderDetail();
  renderFooter();
  // Rebuilding a focused button would otherwise drop keyboard focus.
  if (focused && document.activeElement.id !== focused) $(focused)?.focus();
}

/** Jumps to the item the table was opened for, once there is data to find it in. */
function showGameItem() {
  if (!gameItem || !data.dataset) return;
  const item = findItem(data.dataset.items, gameItem);
  if (!item) return; // renderDetail() says why
  category = item.category;
  selectedId = item.id;
  quantity = gameItem.stack;
  gameItem = null;
}

function renderHeader() {
  const { dataset, leagues } = data;
  if (dataset) $('league-name').textContent = dataset.league.value;
  const ordered = [...leagues].sort((a, b) => b.isCurrent - a.isCurrent);
  $('league-list').replaceChildren(
    ...ordered.map(({ value }) =>
      h(
        'button',
        {
          type: 'button',
          role: 'option',
          'aria-selected': String(value === dataset?.league.value),
          onclick() {
            $('league-name').textContent = value;
            closePopovers();
            bridge.send('setLeague', value);
          },
        },
        value,
      ),
    ),
  );
  $('units').replaceChildren(
    ...(dataset?.refs ?? []).map((ref) =>
      h(
        'button',
        {
          type: 'button',
          id: `unit-${ref.id}`,
          role: 'radio',
          'aria-checked': String(ref.id === settings.reference),
          'data-tip': `Show small prices in ${ref.name}s`,
          onclick: () => bridge.send('setReference', ref.id),
        },
        icon(ref.icon, ref.short, 'orb'),
        ref.short,
      ),
    ),
  );
  if (!choosingHotkey) {
    for (const button of document.querySelectorAll('.hotkey')) button.textContent = displayHotkey(settings[button.id]);
    $('hotkey-help').textContent = 'Click one to change it. They work while the game is focused.';
  }
  $('offers-in-panel').checked = settings.offersInPanel;
  $('account').hidden = !settings.offersInPanel && !settings.isSignedIn;
  $('account-state').textContent = settings.isSignedIn ? 'Trade site: signed in' : 'Trade site account';
  $('account-button').textContent = settings.isSignedIn ? 'Sign out' : 'Sign in…';
  $('account-help').textContent = settings.isSignedIn
    ? 'The app’s searches run under your account. Signing out removes the login from this PC.'
    : 'The site takes bigger searches from players who are signed in. This opens GGG’s own login page. The app doesn’t read your password and keeps only the login cookie, on this PC. Its searches then run under your account, so the risk above is higher.';
  $('version').textContent = `Version ${settings.version}. Not affiliated with or endorsed by Grinding Gear Games in any way.`;
}

function renderNotices() {
  const { dataset, status } = data;
  const notices = [];
  if (settings.needsAdmin) {
    notices.push('Path of Exile 2 is running as administrator, so items can\'t be read from it. Restart this app as administrator too.');
  }
  for (const hotkey of settings.takenHotkeys) {
    notices.push(`${displayHotkey(hotkey)} is already used by another program. Choose a different hotkey in settings.`);
  }
  if (dataset && status.error) {
    notices.push(['Could not refresh: ', status.error, '. ', retryButton()]);
  } else if (dataset?.failed.length) {
    notices.push(['Could not refresh ', dataset.failed.join(', '), '. ', retryButton()]);
  } else if (dataset?.tradesUntil && dataAge(dataset) >= OLD_DATA_HOURS) {
    notices.push(`The newest trades poe2scout has are ${dataAge(dataset)} hours old.`);
  }
  $('notices').replaceChildren(...notices.map((notice) => h('p', {}, ...[notice].flat())));
}

const retryButton = () => h('button', { type: 'button', class: 'link', onclick: () => bridge.send('refresh') }, 'Try again');

function renderCategories() {
  const categories = data.dataset?.categories ?? [];
  if (!categories.some(({ id }) => id === category)) category = categories[0]?.id ?? null;
  const searching = $('search').value.trim() !== '';
  $('categories').replaceChildren(
    ...categories.map(({ id, label, icon: url }) =>
      h(
        'button',
        {
          type: 'button',
          id: `category-${id}`,
          'aria-current': !searching && id === category ? 'true' : null,
          onclick() {
            category = id;
            $('search').value = '';
            $('list').scrollTop = 0;
            render();
          },
        },
        icon(url, label),
        label,
      ),
    ),
  );
}

const SORT_KEYS = {
  name: (item) => item.name,
  price: (item) => quote(item, data.dataset, settings.reference).price ?? -1,
  traded: (item) => item.traded,
  change: (item) => quote(item, data.dataset, settings.reference).change ?? -Infinity,
};

/** The rows to show: search results across every category, or else the current category. */
function visibleItems() {
  const { items } = data.dataset;
  const query = $('search').value.trim();
  const list = query ? searchItems(items, query) : items.filter((item) => item.category === category);
  const { by, descending } = (query ? searchSort : sort) ?? {};
  if (!by) return list;
  const keyed = list.map((item) => ({ item, key: SORT_KEYS[by](item) }));
  keyed.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) * (descending ? -1 : 1));
  return keyed.map(({ item }) => item);
}

function renderRows() {
  const { dataset, status } = data;
  const query = $('search').value.trim();
  const items = dataset ? visibleItems() : [];
  const activeSort = query ? searchSort : sort;
  for (const heading of document.querySelectorAll('th')) {
    const isActive = heading.dataset.sort === activeSort?.by;
    heading.ariaSort = isActive ? (activeSort.descending ? 'descending' : 'ascending') : 'none';
  }

  $('rows').replaceChildren(...items.map(row));
  document.querySelector('tr[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });

  const empty = $('empty');
  empty.hidden = items.length > 0;
  if (items.length) return;
  if (dataset && query) empty.replaceChildren(`Nothing on the Currency Exchange matches “${query}”.`);
  else if (dataset) empty.replaceChildren(`No trades recorded in ${dataset.league.value} yet.`);
  else if (status.error) empty.replaceChildren('Sorry, ', status.error, '. ', retryButton());
  else empty.replaceChildren('Loading prices from poe2scout…');
}

function row(item) {
  const { reference } = settings;
  const details = quote(item, data.dataset, reference);
  return h(
    'tr',
    { 'data-id': item.id, 'aria-selected': String(item.id === selectedId) },
    h('td', { class: 'name' }, icon(item.icon, item.name), item.name),
    h(
      'td',
      { class: 'price' },
      details.warning && h('span', { class: 'doubt', 'data-tip': details.warning }, '!'),
      priceTag(details.price, details.unit),
    ),
    h('td', { class: 'traded' }, item.traded.toLocaleString('en-US')),
    h('td', {}, trend(details)),
  );
}

/** The bar under the table: what a number of the selected item is worth. */
function renderDetail() {
  const { dataset } = data;
  const item = dataset?.items.find(({ id }) => id === selectedId);
  if (!item) {
    const text = gameItem && dataset ? h('span', {}, h('b', {}, gameItem.name), `  ${explainMissing(gameItem, dataset, displayHotkey(settings.checkHotkey))}`) : 'Select an item to see what a stack is worth.';
    $('detail').replaceChildren(h('p', { class: 'hint' }, text));
    return;
  }

  const { unit, price, warning } = quote(item, dataset, settings.reference);
  const totals = h('span', { id: 'totals' });
  const showTotals = () => {
    totals.replaceChildren(
      ...dataset.refs
        .map((ref) => ({ ref, ...priceIn(item, ref) }))
        .filter(({ amount }) => amount * quantity >= 0.001)
        .map(({ ref, amount, isConverted }) =>
          h('span', { 'data-tip': explainPrice(item, ref, isConverted) }, priceTag(amount * quantity * ref.inBase, ref)),
        ),
    );
  };
  showTotals();
  const input = h('input', {
    id: 'quantity',
    type: 'text',
    inputmode: 'numeric',
    maxlength: 9,
    value: quantity,
    'aria-label': `Number of ${item.name}`,
    oninput() {
      // Tolerates pasted text like "1,200x".
      quantity = Number(input.value.replace(/\D/g, ''));
      showTotals();
    },
  });
  $('detail').replaceChildren(
    ...[
      h('div', { class: 'sum' }, input, '×', icon(item.icon, item.name), h('b', {}, item.name), '=', totals),
      item.price && h('span', { class: 'rate' }, `Rate: ${formatRate(price, unit)}`),
      warning && h('p', { class: 'warning' }, warning),
    ].filter(Boolean),
  );
}

/** The totals don't simply convert into each other, which looks like a mistake unless explained. */
function explainPrice(item, ref, isConverted) {
  if (isConverted) return item.key === ref.id ? null : `Converted, as too few were sold for ${ref.name}s in the last hour`;
  return `What ${item.markets[ref.id].traded.toLocaleString('en-US')} were sold for in ${ref.name}s in the last hour`;
}

function renderFooter() {
  const { dataset, status } = data;
  const site = h('button', { type: 'button', class: 'link', onclick: () => bridge.send('openSite') }, 'poe2scout.com');
  $('freshness').replaceChildren(
    'Hourly averages from ',
    site,
    dataset?.tradesUntil ? `, up to ${timeOf(dataset.tradesUntil)}` : '',
    status.loading ? '  ·  Refreshing…' : '',
  );
  const [hotkey, checkHotkey] = [settings.hotkey, settings.checkHotkey].map(displayHotkey);
  $('keys').textContent = settings.gameFound
    ? `${checkHotkey} over any item for its value  ·  Esc to close`
    : `Waiting for Path of Exile 2  ·  In game: ${hotkey} opens this, ${checkHotkey} values an item`;
}

// ---- Interaction ------------------------------------------------------------------------------

function select(id) {
  selectedId = id;
  gameItem = null;
  for (const element of $('rows').children) element.ariaSelected = String(element.dataset.id === String(id));
  document.querySelector('tr[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  renderDetail();
}

function moveSelection(step) {
  const rows = [...$('rows').children];
  if (!rows.length) return;
  const current = rows.findIndex((element) => element.ariaSelected === 'true');
  const next = current === -1 ? 0 : Math.min(Math.max(current + step, 0), rows.length - 1);
  select(Number(rows[next].dataset.id));
}

function closePopovers() {
  let closed = false;
  for (const popover of document.querySelectorAll('.popover:not([hidden])')) {
    popover.hidden = true;
    popover.previousElementSibling.ariaExpanded = 'false';
    closed = true;
  }
  stopChoosingHotkey();
  return closed;
}

for (const popover of document.querySelectorAll('.popover')) {
  const button = popover.previousElementSibling;
  button.addEventListener('click', () => {
    const open = popover.hidden;
    closePopovers();
    popover.hidden = !open;
    button.ariaExpanded = String(open);
  });
}

$('search').addEventListener('input', () => {
  searchSort = null;
  selectedId = null;
  gameItem = null;
  $('list').scrollTop = 0;
  render();
  // Select the best match, so its stack value is one Enter away.
  if ($('search').value.trim()) moveSelection(0);
});

$('rows').addEventListener('click', ({ target }) => {
  const id = target.closest('tr')?.dataset.id;
  if (id) select(Number(id));
});

document.querySelector('thead').addEventListener('click', ({ target }) => {
  const by = target.closest('th')?.dataset.sort;
  if (!by) return;
  const searching = $('search').value.trim() !== '';
  const active = searching ? searchSort : sort;
  const next = { by, descending: active?.by === by ? !active.descending : by !== 'name' };
  if (searching) searchSort = next;
  else sort = next;
  renderRows();
});

// Clicking anything but a text field leaves the cursor in the search box, so typing always works.
$('panel').addEventListener('mousedown', (event) => {
  if (!event.target.closest('input')) event.preventDefault();
  if (!event.target.closest('.menu')) closePopovers();
});
$('backdrop').addEventListener('mousedown', () => bridge.send('close'));
$('close').addEventListener('click', () => bridge.send('close'));
$('quit').addEventListener('click', () => bridge.send('quit'));
$('show-log').addEventListener('click', () => bridge.send('showLog'));
$('offers-in-panel').addEventListener('change', ({ target }) => bridge.send('setOffersInPanel', target.checked));
$('account-button').addEventListener('click', () => bridge.send(settings.isSignedIn ? 'signOut' : 'signIn'));

document.addEventListener('keydown', (event) => {
  if (view.mode === 'edit' && event.key === 'Escape' && !releaseOffer()) bridge.send('close');
  if (view.mode !== 'table') return;
  if (choosingHotkey) return chooseHotkey(event);

  const inPopover = event.target.closest('.popover');
  if (event.key === 'Escape') {
    if (!closePopovers()) bridge.send('close');
  } else if (event.key === 'ArrowDown' && !inPopover) moveSelection(1);
  else if (event.key === 'ArrowUp' && !inPopover) moveSelection(-1);
  else if (event.key === 'PageDown' && !inPopover) moveSelection(8);
  else if (event.key === 'PageUp' && !inPopover) moveSelection(-8);
  else if (event.key === 'Enter' && event.target.id === 'search') {
    $('quantity')?.focus();
    $('quantity')?.select();
  } else if (event.key === 'Enter' && event.target.id === 'quantity') {
    $('search').focus();
    $('search').select();
  } else {
    // Typing with focus on a button starts a search.
    const isText = event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.altKey && !event.metaKey;
    if (isText && !event.target.closest('input')) $('search').focus();
    return;
  }
  event.preventDefault();
});

// ---- Choosing a hotkey ------------------------------------------------------------------------

for (const button of document.querySelectorAll('.hotkey')) {
  button.addEventListener('click', () => {
    stopChoosingHotkey();
    choosingHotkey = button.id;
    // Otherwise pressing the current hotkey would close the table instead of arriving here.
    bridge.send('pauseHotkeys', true);
    button.textContent = 'Press keys…';
    $('hotkey-help').textContent = 'For example Ctrl+G, Alt+D or F7. Esc keeps the current one.';
  });
}

function chooseHotkey(event) {
  event.preventDefault();
  if (event.key === 'Escape') return stopChoosingHotkey();
  const hotkey = hotkeyFromEvent(event);
  if (!hotkey) return; // only Ctrl, Alt or Shift so far
  const other = choosingHotkey === 'hotkey' ? 'checkHotkey' : 'hotkey';
  const problem = hotkeyProblem(hotkey) ?? (hotkey === settings[other] ? `${displayHotkey(hotkey)} is already the other hotkey.` : null);
  if (problem) {
    $('hotkey-help').textContent = problem;
    return;
  }
  bridge.send('setHotkey', { name: choosingHotkey, hotkey });
  choosingHotkey = null;
}

function stopChoosingHotkey() {
  if (!choosingHotkey) return;
  choosingHotkey = null;
  bridge.send('pauseHotkeys', false);
  renderHeader();
}

bridge.send('ready');
