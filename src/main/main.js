// Entry point. Connects the pieces and decides what a hotkey press means.
//
// The first hotkey is for prices on the Currency Exchange:
//
//   over an item             price card next to the cursor
//   over the same item again full table with that item selected
//   over nothing             full table, ready to search
//   while the table is open  back to the game
//
// The second one is for any item (see item-check.js):
//
//   over an item             panel with its value beside its tooltip
//   over the same item again the panel stays, and the search in it can be changed
//   once more                that search on the trade site, in the browser
//
//   GameWindow   is the game focused, where is it, and what does it show?
//   ItemGrabber  which item is under the cursor? (first hotkey, through the clipboard)
//   ItemCheck    what is the item under the cursor worth? (second hotkey, from a picture)
//   PriceService what do uniques and everything on the exchange cost?
//   Account      the player's login to the trade site, if they want the app to use it
//   Overlay      the window that shows it (page in ../renderer)

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, net, screen, session, shell, Tray } from 'electron';
import uiohook from 'uiohook-napi';
import { TapFilter, displayHotkey, parseHotkey, toAccelerator } from '../shared/hotkey.js';
import { PriceCheck } from '../trade/price-check.js';
import { TradeSite } from '../trade/site.js';
import { Account } from './account.js';
import { GameWindow } from './game-window.js';
import { ItemCheck } from './item-check.js';
import { ItemGrabber } from './item-grabber.js';
import { Overlay } from './overlay.js';
import { PriceService } from './prices.js';
import { Settings } from './settings.js';
import { TooltipReader } from './tooltip-reader.js';

const API = process.env.POE2_OVERLAY_API ?? 'https://api.poe2scout.com';
const TRADE = process.env.POE2_OVERLAY_TRADE ?? 'https://www.pathofexile.com';
const SITE = 'https://poe2scout.com';
const TRAY_ICON = fileURLToPath(new URL('../../assets/tray.png', import.meta.url));
const NAMES = new URL('../../assets/names.json', import.meta.url);
const TIERS = new URL('../../assets/tiers.json', import.meta.url);

// Copying normally takes a frame or two. After this long there is probably nothing under the
// cursor, so open the table instead of making the player wait out the full timeout.
const PROBABLY_NOTHING = 200;
// Enough for a browser that wasn't running yet, even on a slow disk.
const BROWSER_START = 10_000;
const MINUTE = 60_000;

// Drawing on the CPU leaves the graphics card to the game. It also avoids transparent windows
// turning black, which happens with some drivers.
app.disableHardwareAcceleration();

if (app.requestSingleInstanceLock()) {
  // Not a top-level await: Electron only becomes ready once this module has finished loading.
  app.whenReady().then(start);
} else {
  app.quit(); // the running instance gets "second-instance" and opens its table
}

function start() {
  // Stops Chromium from downloading a spelling dictionary from Google. Turning the spell checker
  // off is not enough: the download is already queued by the time that is possible.
  session.defaultSession.setSpellCheckerLanguages([]);

  const userData = app.getPath('userData');
  const log = createLog(path.join(userData, 'overlay.log'));
  const settings = new Settings(path.join(userData, 'settings.json'));
  const game = new GameWindow();
  const overlay = new Overlay();
  const taps = new TapFilter();
  const grabber = new ItemGrabber({
    clipboard,
    toggleKey: (key, direction) => uiohook.uIOhook.keyToggle(uiohook.UiohookKey[key], direction),
  });
  const prices = new PriceService({
    fetch: net.fetch,
    base: API,
    userAgent: userAgent(settings.get('contact')),
    cacheDir: userData,
    league: settings.get('league'),
  });
  const account = new Account({
    base: TRADE,
    settings,
    log,
    home: session.defaultSession, // the one that net.fetch uses
    trial: session.fromPartition('sign-in'), // without "persist:" in its name, it is never on the disk
    openWindow: (options) => new BrowserWindow(options),
  });
  const priceCheck = new PriceCheck({
    names: JSON.parse(readFileSync(NAMES, 'utf8')),
    tiers: JSON.parse(readFileSync(TIERS, 'utf8')),
    site: new TradeSite({ fetch: net.fetch, base: TRADE, log }),
    base: TRADE,
  });
  const itemCheck = new ItemCheck({
    game,
    overlay,
    prices,
    settings,
    log,
    reader: new TooltipReader(),
    check: priceCheck,
  });

  // ---- Hotkeys ------------------------------------------------------------------------------

  const hotkeys = { hotkey: onHotkey, checkHotkey: onCheckHotkey };
  let hotkeysOn = false;
  let hotkeysPaused = false; // while the player is choosing a new one
  let takenHotkeys = [];

  /** Claims the hotkeys only while the game or the overlay is focused, so other programs keep them. */
  function syncHotkeys() {
    const wanted = (game.hasFocus || overlay.hasFocus) && !hotkeysPaused;
    if (wanted === hotkeysOn) return;
    hotkeysOn = wanted;
    globalShortcut.unregisterAll();
    if (!wanted) return;
    const taken = Object.keys(hotkeys)
      .filter((name) => !globalShortcut.register(toAccelerator(settings.get(name)), hotkeys[name]))
      .map((name) => settings.get(name));
    if (String(taken) !== String(takenHotkeys)) {
      takenHotkeys = taken;
      if (taken.length) log(`${taken.join(' and ')} already taken by another program`);
      sendSettings();
    }
  }

  const checkTaps = new TapFilter();
  async function onCheckHotkey() {
    const tap = checkTaps.trigger();
    // Connecting takes a moment, and so does reading the item. The two can go on at the same time.
    if (tap && settings.get('offersInPanel')) session.defaultSession.preconnect({ url: TRADE });
    if (tap && (await tap) && (game.hasFocus || overlay.mode === 'edit')) itemCheck.press(screen.getCursorScreenPoint());
  }

  itemCheck.on('edit', () => {
    openedFromGame = true;
    gameMissedRelease = true;
    takeFocus('checkHotkey');
  });

  let openings = 0;
  itemCheck.on('open', async (page) => {
    const number = ++openings;
    openedFromGame = true;
    gameMissedRelease = true;
    // With the focus here, the rest of a long key press doesn't reach the game while the browser
    // starts. It also makes sure that Windows lets the browser come to the front.
    await takeFocus('checkHotkey');
    // Still held down, Ctrl+D would mean "bookmark this page" to the browser.
    const { mods, key } = parseHotkey(settings.get('checkHotkey'));
    for (const name of [key, ...mods]) grabber.toggleKey(name, 'up');
    try {
      await shell.openExternal(page);
      await sleep(BROWSER_START); // it takes the focus long before that, which closes the panel
    } catch (error) {
      log(`can't open the browser: ${error.message}`);
    }
    if (overlay.mode === 'opening' && number === openings) backToGame();
  });

  async function onHotkey() {
    const tap = taps.trigger();
    if (!tap) return;
    if (overlay.mode === 'table') {
      gameMissedRelease = false; // Ctrl is down right now, and must stay so for the next press
      if (await tap) backToGame();
      return;
    }
    if (overlay.mode === 'edit') {
      // The focus is here already, so only what is shown changes.
      if (await tap) overlay.showTable(game.bounds, null);
      return;
    }
    if (!game.hasFocus) return;

    const cursor = screen.getCursorScreenPoint();
    const copy = grabber.grab(parseHotkey(settings.get('hotkey')));
    if (!(await tap)) return;

    const shown = overlay.cardItem;
    const item = await Promise.race([copy, sleep(PROBABLY_NOTHING, 'waiting')]);
    if (item === 'waiting') {
      openTable(shown);
      const late = await copy;
      if (late && !shown && overlay.mode === 'table') overlay.send('view', { mode: 'table', item: late });
      if (!late) log('no item under the cursor');
    } else if (item && !isSameItem(item, shown)) {
      overlay.showCard(game.bounds, item, cursor);
    } else {
      openTable(item ?? shown);
    }
  }

  // ---- Overlay ------------------------------------------------------------------------------

  let openedFromGame = false;

  /** @param showsSettings  whether the settings in it are open as well */
  function openTable(item = null, { showsSettings = false } = {}) {
    openedFromGame = game.hasFocus;
    const area = openedFromGame ? game.bounds : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    overlay.showTable(area, item, { showsSettings });
    if (openedFromGame) {
      gameMissedRelease = true;
      takeFocus('hotkey');
    }
    prices.refreshIfStale();
  }

  /**
   * Windows lets a program take the focus only if it got or sent the latest key press or click.
   * Right after the hotkey that is a race: the player letting go of the keys counts as input to
   * the game, and then the table would be open while the typing still goes to the game. Sending a
   * key release makes this app the latest sender. The game ignores it, as that key is already up.
   * https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-setforegroundwindow
   * @param name  the hotkey that was pressed, as in the settings
   */
  async function takeFocus(name) {
    const { key } = parseHotkey(settings.get(name));
    for (let tries = 0; tries < 10; tries++) {
      grabber.toggleKey(key, 'up');
      overlay.window.focus();
      await sleep(50);
      if (!game.hasFocus || !overlay.takesFocus) return;
    }
    log(`Windows kept the focus on the game, so the ${overlay.mode === 'opening' ? 'browser may stay behind it' : 'overlay needs a click before typing'}`);
  }

  function backToGame() {
    overlay.hide();
    if (openedFromGame && game.isFound) game.focus();
  }

  // The overlay takes the focus while the hotkey's Ctrl is still down. If it comes up before the
  // game has the focus again, the game would go on treating it as pressed.
  let gameMissedRelease = false;
  overlay.on('modifierUp', () => {
    gameMissedRelease = true;
  });

  overlay.on('focus', syncHotkeys);
  // Focus moving between the game and the overlay passes through a moment where neither has it.
  overlay.on('blur', () => setTimeout(syncHotkeys, 50));

  game.on('found', () => {
    log(`game window found${game.needsAdmin ? ', but it runs as administrator' : ''}`);
    prices.refreshIfStale();
    itemCheck.prepare();
    sendSettings();
  });
  game.on('focus', () => {
    overlay.stayOver(game.bounds);
    syncHotkeys();
    if (gameMissedRelease) {
      gameMissedRelease = false;
      const mods = Object.keys(hotkeys).flatMap((name) => parseHotkey(settings.get(name)).mods);
      for (const mod of new Set(mods)) grabber.toggleKey(mod, 'up');
    }
  });
  game.on('blur', () => {
    overlay.leave();
    setTimeout(syncHotkeys, 50);
  });
  game.on('move', () => game.hasFocus && overlay.stayOver(game.bounds));

  // ---- Page ---------------------------------------------------------------------------------

  const sendData = () => {
    overlay.send('data', { dataset: prices.dataset, leagues: prices.leagues, status: prices.status });
  };
  const sendSettings = () => {
    overlay.send('settings', {
      hotkey: settings.get('hotkey'),
      checkHotkey: settings.get('checkHotkey'),
      offersInPanel: settings.get('offersInPanel'),
      isSignedIn: account.isSignedIn,
      reference: settings.get('reference'),
      version: app.getVersion(),
      gameFound: game.isFound,
      takenHotkeys,
      needsAdmin: game.needsAdmin,
    });
  };

  const requests = {
    ready() {
      sendSettings();
      sendData();
    },
    blank: () => overlay.emit('blank'),
    close: backToGame,
    refresh: () => prices.refresh(),
    changeSearch: (edits) => itemCheck.change(edits),
    searchOffers: (edits) => itemCheck.search(edits),
    openOffers: (edits) => itemCheck.open(edits),
    visitSeller: (id) => itemCheck.visit(id),
    showOptions: () => itemCheck.showOptions(),
    compare: (alternatives) => itemCheck.compare(alternatives),
    openAlternative: (changes) => itemCheck.openAlternative(changes),
    signIn: () => account.signIn(),
    signOut: () => account.signOut(),
    openSite: () => shell.openExternal(SITE),
    showLog: () => shell.showItemInFolder(log.file),
    quit: () => app.quit(),
    setReference(id) {
      settings.set('reference', id);
      sendSettings();
    },
    setOffersInPanel(on) {
      settings.set('offersInPanel', on);
      sendSettings();
    },
    setLeague(league) {
      // Picking the main league means "keep following it" rather than being stuck on it
      // when the next one starts.
      settings.set('league', league === prices.defaultLeague ? null : league);
      prices.setLeague(settings.get('league'));
    },
    pauseHotkeys(paused) {
      hotkeysPaused = paused;
      syncHotkeys();
    },
    /** @param name  "hotkey" or "checkHotkey", as in the settings */
    setHotkey({ name, hotkey }) {
      settings.set(name, hotkey);
      hotkeysPaused = false;
      hotkeysOn = false;
      syncHotkeys();
      sendSettings();
      updateTray();
    },
  };
  ipcMain.on('ui', (_event, type, payload) => requests[type]?.(payload));

  prices.on('change', () => {
    if (prices.status.error) log(prices.status.error);
    sendData();
  });

  account.on('change', (isSignedIn) => {
    priceCheck.forgetLimits();
    sendSettings();
    // The login window has closed by itself, so this says what came of it.
    if (isSignedIn) openTable(null, { showsSettings: true });
  });

  // ---- Tray ---------------------------------------------------------------------------------

  const tray = new Tray(TRAY_ICON);
  function updateTray() {
    const [exchange, check] = ['hotkey', 'checkHotkey'].map((name) => displayHotkey(settings.get(name)));
    tray.setToolTip(`PoE2 prices. In game: ${exchange} for currency, ${check} for the value of an item`);
  }
  updateTray();
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open prices', click: () => openTable() },
      { label: 'Refresh now', click: () => prices.refresh() },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );
  tray.on('click', () => openTable());

  app.on('second-instance', () => openTable());
  app.on('will-quit', () => globalShortcut.unregisterAll());

  let quitting = false;
  app.on('before-quit', () => {
    quitting = true;
  });
  overlay.window.on('close', (event) => {
    if (quitting) return;
    // Alt+F4 on the overlay means "close this", not "stop checking prices".
    event.preventDefault();
    backToGame();
  });

  // ---- Go -----------------------------------------------------------------------------------

  log(`started, version ${app.getVersion()}`);
  game.track(settings.get('gameWindowTitle'));
  prices.start();
  account.start();
  // One refresh an hour while playing, so prices are already current when the hotkey is pressed.
  setInterval(() => game.isFound && prices.refreshIfStale(), MINUTE);
  // Showing the table at launch proves the app is running and is where the hotkey is explained.
  overlay.ready.then(() => openTable());
}

const isSameItem = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function userAgent(contact) {
  // Header values must be plain ASCII.
  const suffix = contact.replace(/[^\x20-\x7e]/g, '').trim();
  return `poe2-price-overlay/${app.getVersion()} (${suffix || 'personal desktop app'})`;
}

/**
 * A packaged app has no console, so this file is the only trace of what went wrong in game.
 * It starts over on every launch and never contains clipboard text.
 */
function createLog(file) {
  writeFileSync(file, '');
  const log = (message) => appendFileSync(file, `${new Date().toISOString()} ${message}\n`);
  log.file = file;
  process.on('uncaughtException', (error) => log(error.stack));
  process.on('unhandledRejection', (error) => log(error?.stack ?? error));
  return log;
}
