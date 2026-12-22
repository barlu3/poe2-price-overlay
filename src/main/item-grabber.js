// Finds out which item is under the cursor, the only way the game offers: press its own
// "copy item" shortcut (Ctrl+C) and read the text it puts on the clipboard. One key press by the
// player leads to one copy, nothing is sent to the game's servers, and its memory is not touched.
//
// Key order and timings follow Exiled Exchange 2, which does this in the same game:
// https://github.com/Kvan7/Exiled-Exchange-2 (main/src/shortcuts)

import { setTimeout as sleep } from 'node:timers/promises';
import { isItemText, parseItemText } from '../shared/item-text.js';

// Reading the clipboard locks it for a moment. Polling faster than this would risk blocking the
// game right when it wants to write.
const POLL = 40;
const GIVE_UP = 500;
// The game sometimes misses a key release that directly follows a press.
const RELEASE_DELAY = 10;
// Nobody lets go of a hotkey sooner than this after pressing it.
const SHORTEST_PRESS = 40;

export class ItemGrabber {
  #running = null;

  /**
   * @param {object} system
   * @param system.clipboard Electron's clipboard
   * @param {(key: string, direction: 'down' | 'up') => void} system.toggleKey simulates a key
   */
  constructor({ clipboard, toggleKey }) {
    this.clipboard = clipboard;
    this.toggleKey = toggleKey;
  }

  /**
   * Must be called right as the hotkey fires, while its modifiers are still held.
   * @param hotkey a parsed hotkey, see parseHotkey()
   * @returns the parsed item, or null if nothing was copied within half a second
   */
  grab(hotkey) {
    this.#running ??= this.#grab(hotkey).finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #grab(hotkey) {
    const pressedAt = performance.now();
    const before = await this.#read();
    // An item copied earlier would be mistaken for this one. Anything else can stay: clearing it
    // for nothing would lose a copied image, which can't be put back the way text can.
    const cleared = isItemText(before);
    if (cleared) this.clipboard.clear();

    // Reading takes a millisecond or two, unless the program that owns the clipboard is slow to
    // hand it over. Then Ctrl may be up by now, and C on its own opens the character panel.
    const stillHeld = performance.now() - pressedAt < SHORTEST_PRESS;
    this.#pressCopy(hotkey, stillHeld);
    const text = await this.#waitForItem();

    if (before && (cleared || text)) await this.clipboard.writeText(before);
    return text && parseItemText(text);
  }

  /** Text on the clipboard. Empty if there is none or another program has it locked. */
  #read() {
    return this.clipboard.readText().catch(() => '');
  }

  async #waitForItem() {
    for (let waited = 0; waited < GIVE_UP; waited += POLL) {
      await sleep(POLL);
      const text = await this.#read();
      if (isItemText(text)) return text;
    }
    return null;
  }

  #pressCopy({ mods, key }, stillHeld) {
    // The player is still holding the hotkey, so let go of the parts that don't belong to Ctrl+C.
    this.toggleKey(key, 'up');
    if (mods.includes('Shift')) this.toggleKey('Shift', 'up');
    // Alt can stay: Ctrl+Alt+C is the game's "copy with details" and starts with the same lines.

    // If Ctrl is part of the hotkey the player is holding it. Leave it alone, or holding Ctrl
    // while checking several items in a row would stop working after the first one.
    const holdingCtrl = mods.includes('Ctrl') && stillHeld;
    if (!holdingCtrl) this.toggleKey('Ctrl', 'down');
    this.toggleKey('C', 'down');
    this.toggleKey('C', 'up');
    if (!holdingCtrl) setTimeout(() => this.toggleKey('Ctrl', 'up'), RELEASE_DELAY);
  }
}
