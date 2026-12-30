// The one window this app has: transparent, frameless, and laid over the whole game while in use.
//
//   hidden  not on screen at all, so it can't cost frames or swallow clicks
//   card    small price card by the cursor. The game keeps focus and clicks pass through
//   check   value and offers for one item, beside its tooltip in the game. Otherwise like the card
//   edit    the check, once the player wants to change something in it. Takes focus like the table
//   opening the check, while the browser opens. Takes focus, but clicks still pass through
//   table   the full price table. Takes focus, and a click beside it closes it instead of
//           reaching the game, where it could move the character or grab an item

import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { BrowserWindow, screen } from 'electron';

const PRELOAD = fileURLToPath(new URL('../preload/preload.cjs', import.meta.url));
const PAGE = fileURLToPath(new URL('../renderer/index.html', import.meta.url));

// Card and check belong to the item under the cursor, so they go away once the cursor leaves.
const LEASH = 48;
const LEASH_CHECK = 50;
// A window that was just hidden stays on the screen until Windows draws the next frame.
const TWO_FRAMES = 35;

/**
 * Emits "focus" and "blur" with the window, "modifierUp" when Ctrl, Shift or Alt is released in
 * it, and "checkClosed" when the check goes away.
 */
export class Overlay extends EventEmitter {
  mode = 'hidden';
  /** The game item the card is showing, or null. */
  cardItem = null;

  #leash;
  #view = { mode: 'hidden' };
  #gone = Promise.resolve();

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

  send(channel, payload) {
    this.window.webContents.send(channel, payload);
  }

  /** Whether the cursor is no longer on the item that it was on at that point. */
  hasLeft(point) {
    const now = screen.getCursorScreenPoint();
    return Math.hypot(now.x - point.x, now.y - point.y) > LEASH;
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
    this.#sendView({ ...this.#view, mode: 'edit' });
    this.window.setIgnoreMouseEvents(false);
    this.window.focus();
  }

  /** Keeps the check where it is until the browser takes the focus. */
  showOpening() {
    clearInterval(this.#leash);
    this.mode = 'opening';
    this.window.setIgnoreMouseEvents(true);
    this.#sendView({ ...this.#view, isOpening: true });
  }

  /** Shows something beside the cursor, without taking anything away from the game. */
  #float(mode, bounds, cursor, content) {
    this.#leaveItem();
    this.#place(bounds);
    this.mode = mode;
    this.#sendView({
      mode,
      ...content,
      at: { x: cursor.x - bounds.x, y: cursor.y - bounds.y },
      // Sent along because the page may hear about the window's new size only after this.
      area: { width: bounds.width, height: bounds.height },
    });
    this.window.setIgnoreMouseEvents(true);
    this.window.showInactive();
    this.window.setAlwaysOnTop(true, 'screen-saver');

    this.#leash = setInterval(() => this.hasLeft(cursor) && this.hide(), LEASH_CHECK);
  }

  /**
   * @param item           the game item to select in the table, or null to start with an empty search
   * @param showsSettings  whether to open the settings in it
   */
  showTable(bounds, item, { showsSettings = false } = {}) {
    this.#leaveItem();
    this.#place(bounds);
    this.mode = 'table';
    this.#sendView({ mode: 'table', item, showsSettings });
    this.window.setIgnoreMouseEvents(false);
    this.window.show();
    this.window.setAlwaysOnTop(true, 'screen-saver');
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
    this.window.setIgnoreMouseEvents(true);
    // Windows shows a window's last frame until it paints a new one. Paint an empty one before
    // hiding, or the next card would open with a flash of this content.
    this.#sendView({ mode: 'hidden' });
    await Promise.race([new Promise((resolve) => this.once('blank', resolve)), sleep(150)]);
    if (this.mode !== 'hidden') return; // opened again in the meantime
    this.window.hide();
    await sleep(TWO_FRAMES);
  }

  #leaveItem() {
    clearInterval(this.#leash);
    this.cardItem = null;
    if (this.mode === 'check' || this.mode === 'edit') this.emit('checkClosed');
  }

  #sendView(view) {
    this.#view = view;
    this.send('view', view);
  }

  #place(bounds) {
    this.window.setBounds(bounds);
    // Moving to a monitor with another scale factor applies the size using the old one. By now
    // the window is on the new monitor, so repeating the call corrects it.
    this.window.setBounds(bounds);
  }
}
