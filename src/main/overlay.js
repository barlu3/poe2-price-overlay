// The one window this app has: transparent, frameless, and laid over the whole game.
//
// It stays there for as long as the game is in front, mostly with nothing in it. A key press only
// changes what the page shows. Showing and hiding a window of that size each time would flicker:
// Windows needs a moment for it, and may also switch to another way of bringing the game to the
// screen. Exiled Exchange 2 keeps its window in the same way.
//
//   hidden  nothing. Clicks pass through
//   card    small price card by the cursor. The game keeps focus and clicks pass through
//   check   value and offers for one item, beside its tooltip in the game. Otherwise like the card
//   edit    the check, once the player wants to change something in it. Takes focus like the table
//   opening the check, while the browser opens. Takes focus, but clicks still pass through
//   table   the full price table. Takes focus, and a click beside it closes it instead of
//           reaching the game, where it could move the character or grab an item

import { EventEmitter } from 'node:events';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { BrowserWindow, screen } from 'electron';

const PRELOAD = fileURLToPath(new URL('../preload/preload.cjs', import.meta.url));
const PAGE = fileURLToPath(new URL('../renderer/index.html', import.meta.url));

// Card and check belong to the item under the cursor, so they go away once the cursor leaves. This is
// a bit less than the smallest items measure on a screen with 1080 lines. With more, the game draws
// them bigger.
const LEASH = 48;
const LEASH_LINES = 1080;
const LEASH_CHECK = 50;
// What was just cleared stays on the screen until Windows draws the next frame. The same goes for
// leaving the window out of pictures.
const TWO_FRAMES = 35;
// The page mostly needs a few hundredths of a second to clear itself.
const CLEARING = 150;
// Going back to the game, the focus takes a moment to arrive there.
const ON_ITS_WAY = 250;
// Since Windows 10 version 2004, a window can stay on the screen and still be missing in pictures.
const CAN_STAY = process.platform === 'win32' && Number(os.release().split('.')[2]) >= 19041;

/**
 * Emits "focus" and "blur" with the window, "modifierUp" when Ctrl, Shift or Alt is released in
 * it, and "checkClosed" when the check goes away.
 */
export class Overlay extends EventEmitter {
  mode = 'hidden';
  /** The game item the card is showing, or null. */
  cardItem = null;

  #leash;
  #pictures = 0; // that are being taken without the check in them
  #view = { mode: 'hidden' };
  #isSending = false;
  #gone = Promise.resolve();
  #home = null; // where the game is, while it is in front
  #leaving;
  #placed = {}; // the bounds it was given last, and those it got
  #takesClicks = null;

  constructor() {
    super();
    this.window = new BrowserWindow({
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      title: 'PoE2 Price Overlay',
      webPreferences: { preload: PRELOAD, sandbox: true, spellcheck: false, backgroundThrottling: false },
    });
    this.window.setMenu(null);
    this.window.on('focus', () => this.emit('focus'));
    this.window.on('blur', () => {
      this.emit('blur');
      // Switching to another window means the player is done here. Leave their new focus alone.
      if (this.takesFocus) this.hide();
    });

    this.window.on('closed', () => {
      clearInterval(this.#leash);
      clearTimeout(this.#leaving);
    });

    this.window.webContents.on('before-input-event', (_event, { type, key }) => {
      if (type === 'keyUp' && ['Control', 'Shift', 'Alt'].includes(key)) this.emit('modifierUp');
    });

    // Everything shown is local. Nothing should ever navigate away or open more windows.
    this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.window.webContents.on('will-navigate', (event) => event.preventDefault());
    this.ready = this.window.loadFile(PAGE);
  }

  get hasFocus() {
    return this.window.isFocused();
  }

  /** Whether what is shown needs the focus, which is up to the caller to get. */
  get takesFocus() {
    return ['table', 'edit', 'opening'].includes(this.mode);
  }

  /** The game is in front, and there. Call it again whenever the game moves. */
  stayOver(bounds) {
    if (!(bounds.width > 0 && bounds.height > 0)) return;
    const hasMoved = this.#home && !isSame(bounds, this.#home);
    this.#home = bounds;
    if (hasMoved && (this.mode === 'card' || this.mode === 'check')) this.hide(); // it was beside something
    this.#gone.then(() => this.#rest());
  }

  /** Something else is in front. That may be this window. */
  leave() {
    this.#home = null;
    if (this.takesFocus) return;
    if (this.mode === 'hidden') this.#gone.then(() => this.#rest());
    else this.hide();
  }

  /** Where it belongs while there is nothing in it. */
  #rest() {
    clearTimeout(this.#leaving);
    if (this.mode !== 'hidden' || this.window.isDestroyed()) return;
    if (this.#home) {
      this.#place(this.#home);
      this.#appear();
    } else {
      this.#leaving = setTimeout(() => this.mode === 'hidden' && !this.#home && this.window.hide(), ON_ITS_WAY);
    }
  }

  #appear() {
    if (this.window.isVisible()) return;
    this.window.showInactive();
    this.window.setAlwaysOnTop(true, 'screen-saver');
  }

  #takeClicks(takesClicks) {
    if (takesClicks === this.#takesClicks) return;
    this.#takesClicks = takesClicks;
    this.window.setIgnoreMouseEvents(!takesClicks);
  }

  send(channel, payload) {
    this.window.webContents.send(channel, payload);
  }

  /** Whether the cursor is no longer on the item that it was on at that point, in a game of that size. */
  hasLeft(point, { height }) {
    const now = screen.getCursorScreenPoint();
    return Math.hypot(now.x - point.x, now.y - point.y) > LEASH * Math.max(1, height / LEASH_LINES);
  }

  /**
   * Takes a picture of the screen without anything of this window in it. A check stays where the player
   * sees it, if Windows can do that. It then belongs to the item at the cursor. All else closes.
   * @param take  takes the picture. It is called once the way is clear, whatever has been opened or
   *              closed until then
   * @returns what take() does
   */
  async clearFor(cursor, take) {
    if (this.mode !== 'check' || !this.#leaveOut()) {
      await this.hide();
      return take();
    }
    this.#stayNear(cursor);
    this.#pictures++;
    try {
      await sleep(TWO_FRAMES);
      return take();
    } finally {
      // Not for longer than that, or the player's own screenshots would lack the panel as well.
      if (!--this.#pictures) this.window.setContentProtection(false);
    }
  }

  /** @returns whether it worked */
  #leaveOut() {
    if (!CAN_STAY) return false;
    this.window.setContentProtection(true);
    return this.window.isContentProtected();
  }

  showCard(bounds, item, cursor) {
    this.#float('card', bounds, cursor, { item });
    this.cardItem = item;
  }

  /**
   * @param box    the item's tooltip in the game, relative to the bounds, or null if there is none
   * @param check  what to show, see ../renderer/check.js
   */
  showCheck(bounds, cursor, box, check) {
    this.#float('check', bounds, cursor, { box, check });
  }

  /** Shows more about the same item, unless the check has been closed. */
  updateCheck(check) {
    if (this.mode === 'check' || this.mode === 'edit') this.#sendView({ ...this.#view, check });
  }

  /** Keeps the check open and lets it be clicked. */
  showEditor() {
    clearInterval(this.#leash);
    this.mode = 'edit';
    this.#takeClicks(true);
    this.#sendView({ ...this.#view, mode: 'edit' });
    this.window.focus();
  }

  /** Keeps the check where it is until the browser takes the focus. */
  showOpening() {
    clearInterval(this.#leash);
    this.mode = 'opening';
    this.#takeClicks(false);
    this.#sendView({ ...this.#view, isOpening: true });
  }

  /** Shows something beside the cursor, without taking anything away from the game. */
  #float(mode, bounds, cursor, content) {
    const isUp = mode === 'check' && this.mode === 'check';
    if (!isUp) this.#leaveItem();
    this.#place(bounds);
    this.mode = mode;
    this.#sendView({
      mode,
      ...content,
      at: { x: cursor.x - bounds.x, y: cursor.y - bounds.y },
      // Sent along because the page may hear about the window's new size only after this.
      area: { width: bounds.width, height: bounds.height },
    });
    this.#stayNear(cursor);
    this.#takeClicks(false);
    this.#appear();
  }

  /** Goes away as soon as the cursor leaves the item it is on. */
  #stayNear(cursor) {
    clearInterval(this.#leash);
    this.#leash = setInterval(() => this.hasLeft(cursor, this.window.getBounds()) && this.hide(), LEASH_CHECK);
  }

  /**
   * @param item           the game item to select in the table, or null to start with an empty search
   * @param showsSettings  whether to open the settings in it
   */
  showTable(bounds, item, { showsSettings = false } = {}) {
    this.#leaveItem();
    this.#place(bounds);
    this.mode = 'table';
    this.#takeClicks(true);
    this.#sendView({ mode: 'table', item, showsSettings });
    this.#appear();
    this.window.focus();
  }

  /**
   * The mode changes at once, but what was shown stays on the screen for a moment longer.
   * @returns a promise for the end of that moment, also for those who only call this in the middle of it
   */
  hide() {
    if (this.mode !== 'hidden') this.#gone = this.#close();
    return this.#gone;
  }

  async #close() {
    this.#leaveItem();
    this.mode = 'hidden';
    this.#takeClicks(false);
    this.#sendView({ mode: 'hidden' });
    const isBlank = await Promise.race([new Promise((resolve) => this.once('blank', () => resolve(true))), sleep(CLEARING, false)]);
    if (this.mode !== 'hidden') return; // opened again in the meantime
    // Even if the page is stuck, the old content must go. It comes back with the next view then.
    if (isBlank) this.#rest();
    else this.window.hide();
    await sleep(TWO_FRAMES);
  }

  #leaveItem() {
    clearInterval(this.#leash);
    this.cardItem = null;
    if (this.mode === 'check' || this.mode === 'edit') this.emit('checkClosed');
  }

  #sendView(view) {
    this.#view = view;
    if (this.#isSending) return;
    this.#isSending = true;
    // Only the last one of several at once. A quick second press shows the check and makes it the
    // editor right away, and the page would draw both.
    queueMicrotask(() => {
      this.#isSending = false;
      this.send('view', this.#view);
    });
  }

  #place(bounds) {
    const { wanted, got } = this.#placed;
    // Windows may have moved it, for example when a monitor was turned off.
    if (wanted && isSame(bounds, wanted) && isSame(this.window.getBounds(), got)) return;
    this.window.setBounds(bounds);
    // Moving to a monitor with another scale factor applies the size using the old one. By now
    // the window is on the new monitor, so repeating the call corrects it.
    this.window.setBounds(bounds);
    this.#placed = { wanted: bounds, got: this.window.getBounds() };
  }
}

const isSame = (a, b) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
