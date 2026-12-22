// Hotkeys are stored as text like "Ctrl+G" or "F7". Electron (which listens for them) and
// uiohook (which releases them again) name some keys differently; the names here follow uiohook,
// and toAccelerator() translates for Electron.

const MODIFIERS = ['Ctrl', 'Alt', 'Shift'];

// Combinations the game or Windows already uses. Taking them over would break copying items,
// searching the stash or closing the game.
const RESERVED = new Set(['Ctrl+C', 'Ctrl+V', 'Ctrl+A', 'Ctrl+F', 'Ctrl+X', 'Ctrl+Z', 'Alt+F4']);

/** @returns {{mods: string[], key: string} | null} */
export function parseHotkey(text) {
  const parts = String(text).split('+');
  const key = parts.pop();
  if (!/^([A-Z]|\d|F([1-9]|1\d|2[0-4])|Backquote)$/.test(key)) return null;
  if (!parts.every((part, i) => MODIFIERS.includes(part) && parts.indexOf(part) === i)) return null;
  return { mods: MODIFIERS.filter((mod) => parts.includes(mod)), key };
}

/** @returns {string | null} a reason the hotkey can't be used, or null if it is fine */
export function hotkeyProblem(text) {
  const hotkey = parseHotkey(text);
  if (!hotkey) return 'Use a letter, number, F-key or ` with optional Ctrl, Alt or Shift.';
  if (RESERVED.has(formatHotkey(hotkey))) return `${formatHotkey(hotkey)} is already used by the game or Windows.`;
  const typesCharacter = !/^F\d+$/.test(hotkey.key) && !hotkey.mods.some((mod) => mod !== 'Shift');
  // The hotkey is swallowed while the game has focus, so a bare letter could no longer be
  // typed in chat or used as a skill key.
  if (typesCharacter && hotkey.key !== 'Backquote') return 'Letters and numbers need Ctrl or Alt.';
  return null;
}

export function formatHotkey({ mods, key }) {
  return [...mods, key].join('+');
}

export function displayHotkey(text) {
  return String(text).replace('Backquote', '`');
}

export function toAccelerator(text) {
  return displayHotkey(text);
}

/** Builds hotkey text from a browser keydown event, or null while only modifiers are held. */
export function hotkeyFromEvent(event) {
  const key = event.code.replace(/^(Key|Digit)/, '');
  const mods = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift'].filter(Boolean);
  if (/^(Control|Alt|Shift|Meta)(Left|Right)$/.test(event.code)) return null;
  return [...mods, key].join('+');
}

/**
 * Separates deliberate taps from key auto-repeat.
 *
 * Holding a key makes Windows fire the hotkey again after 250-1000 ms and then every ~30 ms,
 * with nothing to mark those as repeats. Since a second tap means something here (open the
 * table), a slightly long press would trigger it by accident. A real second tap is never
 * followed by another within 90 ms, while auto-repeat always is, so an ambiguous tap is only
 * confirmed after that long.
 *
 * The verdict is a promise so the caller can start work that must not wait. Copying an item is
 * the case that matters: 90 ms after a quick Ctrl+G, Ctrl may already be up again.
 */
export class TapFilter {
  #last = -Infinity;
  #cancel = null;

  constructor({ now = Date.now, repeatGap = 90, repeatDelay = 1100 } = {}) {
    this.now = now;
    this.repeatGap = repeatGap;
    this.repeatDelay = repeatDelay;
  }

  /**
   * Call for every hotkey event.
   * @returns {null | Promise<boolean>} null for an obvious repeat, otherwise whether it was a real tap
   */
  trigger() {
    const now = this.now();
    const gap = now - this.#last;
    this.#last = now;
    this.#cancel?.();
    if (gap < this.repeatGap) return null;
    if (gap > this.repeatDelay) return Promise.resolve(true); // too long after the last one to be a repeat

    return new Promise((resolve) => {
      const settle = (tap) => {
        clearTimeout(timer);
        this.#cancel = null;
        resolve(tap);
      };
      const timer = setTimeout(settle, this.repeatGap, true);
      this.#cancel = () => settle(false);
    });
  }
}
