// The one window this app has: transparent, frameless, and laid over the whole game while in use.
//
//   hidden  not on screen at all, so it can't cost frames or swallow clicks
//   card    small price card by the cursor. The game keeps focus and clicks pass through
//   table   the full price table. Takes focus, and a click beside it closes it instead of
//           reaching the game, where it could move the character or grab an item

import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { BrowserWindow, screen } from 'electron';

const PRELOAD = fileURLToPath(new URL('../preload/preload.cjs', import.meta.url));
const PAGE = fileURLToPath(new URL('../renderer/index.html', import.meta.url));

// The card belongs to the item under the cursor, so it goes away once the cursor leaves.
const CARD_LEASH = 48;
const CARD_CHECK = 50;

/** Emits "focus" and "blur" with the window, and "modifierUp" when Ctrl, Shift or Alt is released in it. */
export class Overlay extends EventEmitter {
  mode = 'hidden';
  /** The game item the card is showing, or null. */
  cardItem = null;

  #cardTimer;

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
      if (this.mode === 'table') this.hide();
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

  send(channel, payload) {
    this.window.webContents.send(channel, payload);
  }

  showCard(bounds, item, cursor) {
    this.#place(bounds);
    this.mode = 'card';
    this.cardItem = item;
    this.send('view', {
      mode: 'card',
      item,
      at: { x: cursor.x - bounds.x, y: cursor.y - bounds.y },
      // Sent along because the page may hear about the window's new size only after this.
      area: { width: bounds.width, height: bounds.height },
    });
    this.window.setIgnoreMouseEvents(true);
    this.window.showInactive();
    this.window.setAlwaysOnTop(true, 'screen-saver');

    clearInterval(this.#cardTimer);
    this.#cardTimer = setInterval(() => {
      const now = screen.getCursorScreenPoint();
      if (Math.hypot(now.x - cursor.x, now.y - cursor.y) > CARD_LEASH) this.hide();
    }, CARD_CHECK);
  }

  /** @param item the game item to select in the table, or null to start with an empty search */
  showTable(bounds, item) {
    this.#leaveCard();
    this.#place(bounds);
    this.mode = 'table';
    this.send('view', { mode: 'table', item });
    this.window.setIgnoreMouseEvents(false);
    this.window.show();
    this.window.setAlwaysOnTop(true, 'screen-saver');
    this.window.focus();
  }

  async hide() {
    if (this.mode === 'hidden') return;
    this.#leaveCard();
    this.mode = 'hidden';
    this.window.setIgnoreMouseEvents(true);
    // Windows shows a window's last frame until it paints a new one. Paint an empty one before
    // hiding, or the next card would open with a flash of this content.
    this.send('view', { mode: 'hidden' });
    await Promise.race([new Promise((resolve) => this.once('blank', resolve)), sleep(150)]);
    if (this.mode !== 'hidden') return; // opened again in the meantime
    this.window.hide();
  }

  #leaveCard() {
    clearInterval(this.#cardTimer);
    this.cardItem = null;
  }

  #place(bounds) {
    this.window.setBounds(bounds);
    // Moving to a monitor with another scale factor applies the size using the old one. By now
    // the window is on the new monitor, so repeating the call corrects it.
    this.window.setBounds(bounds);
  }
}
