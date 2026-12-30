// User settings: a small JSON file in Electron's per-user data folder.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { hotkeyProblem } from '../shared/hotkey.js';

const DEFAULTS = {
  hotkey: 'Ctrl+G', // exchange prices
  checkHotkey: 'Ctrl+D', // value of one item. The key other price checkers use as well
  // Whether the app searches the trade site itself. GGG's rules don't allow it, see trade/site.js.
  offersInPanel: false,
  // Whether it searches with the player's login. Set by account.js, which has the login itself.
  isSignedIn: false,
  // null follows whichever league poe2scout treats as the main one, so a new league needs no setup.
  league: null,
  // Currency that small prices are shown in. Large ones always switch to Divines.
  reference: 'exalted',
  // Only needs changing for clients whose window is titled differently.
  gameWindowTitle: 'Path of Exile 2',
  // poe2scout asks regular API users for a way to reach them. Sent to them only if filled in.
  contact: '',
};

const isText = (value) => typeof value === 'string' && value.length > 0;
const VALID = {
  hotkey: (value) => hotkeyProblem(value) === null,
  checkHotkey: (value) => hotkeyProblem(value) === null,
  offersInPanel: (value) => typeof value === 'boolean',
  isSignedIn: (value) => typeof value === 'boolean',
  league: (value) => value === null || isText(value),
  reference: isText,
  gameWindowTitle: isText,
  contact: (value) => typeof value === 'string',
};

export class Settings {
  #file;
  #values = { ...DEFAULTS };

  constructor(file) {
    this.#file = file;
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      // Checked one by one, so a typo in one value does not reset the others.
      for (const key of Object.keys(DEFAULTS)) if (VALID[key](saved[key])) this.#values[key] = saved[key];
    } catch {
      // First run, or edited by hand into invalid JSON. The defaults work.
    }
    // One key can't do both, and someone may have chosen the other default for the first one.
    if (this.#values.checkHotkey === this.#values.hotkey) {
      this.#values.checkHotkey = [DEFAULTS.checkHotkey, DEFAULTS.hotkey].find((hotkey) => hotkey !== this.#values.hotkey);
    }
  }

  get(key) {
    return this.#values[key];
  }

  set(key, value) {
    if (!VALID[key]?.(value)) throw new Error(`Invalid setting ${key}: ${value}`);
    this.#values[key] = value;
    // Write-then-rename, so a crash halfway never leaves a truncated file behind.
    writeFileSync(`${this.#file}.tmp`, JSON.stringify(this.#values, null, 2));
    renameSync(`${this.#file}.tmp`, this.#file);
  }
}
