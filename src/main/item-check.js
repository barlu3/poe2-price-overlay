// What the item under the cursor is worth, from one picture of the game:
//
//   picture of the window -> text of the item's tooltip -> prices and a search -> panel
//
// A second press over the same item opens that search on the trade site, in the player's browser.
//
// One picture per key press and never one by itself. GGG's rules for tools demand that: "Reading
// from the screen or clipboard may only be performed once per manual key press."
// (https://www.pathofexile.com/developer/docs) So nothing but the hotkey may call press().

import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

// A window that was just hidden stays on the screen until Windows draws the next frame.
const TWO_FRAMES = 35;
// A hand resting on the mouse moves it a little. The smallest slots in the game, those of a quad
// tab, are more than 20 pixels wide.
const STILL = 6;

/** Emits "open" with the address of the search that the browser should show. */
export class ItemCheck extends EventEmitter {
  #controller = null;
  #latest = null; // { cursor, item, page, isShown, isPressedAgain }

  /**
   * @param game     GameWindow
   * @param overlay  Overlay
   * @param reader   TooltipReader
   * @param prices   PriceService
   * @param check    PriceCheck
   */
  constructor({ game, overlay, reader, prices, check, settings, log }) {
    super();
    Object.assign(this, { game, overlay, reader, prices, check, settings, log });
    // The player moved on, so whatever is still on its way isn't needed any more.
    overlay.on('checkClosed', () => this.#controller?.abort());
  }

  /** Starts the reader ahead of time, so the first item doesn't have to wait for it. */
  prepare() {
    this.reader.start();
  }

  /** @param cursor  where it is on the screen */
  press(cursor) {
    const latest = this.#latest;
    const isOpen = this.overlay.mode === 'check';
    const isStill = latest && Math.hypot(cursor.x - latest.cursor.x, cursor.y - latest.cursor.y) <= STILL;
    if (isStill && !latest.isShown) latest.isPressedAgain = true; // still being read
    else if (isStill && isOpen && latest.page) this.#open(latest.page);
    else this.#lookUp(cursor, isOpen ? latest.item : null);
  }

  /** @param shown  the item in the panel. If it turns out to be the same, this is a second press */
  async #lookUp(cursor, shown) {
    // Whatever the overlay shows would be in the picture, and may cover the tooltip.
    const hidden = this.overlay.mode === 'hidden' ? null : this.overlay.hide().then(() => sleep(TWO_FRAMES));
    this.#controller?.abort();
    this.#controller = new AbortController();
    const { signal } = this.#controller;
    const latest = { cursor, item: null, page: null, isShown: false, isPressedAgain: false };
    this.#latest = latest;
    await hidden;
    if (signal.aborted) return;

    const { bounds } = this.game;
    let box = null;
    const show = (content) => {
      if (signal.aborted) return;
      if (latest.isShown) this.overlay.updateCheck(content);
      else this.overlay.showCheck(bounds, cursor, box, content);
      latest.isShown = true;
    };

    try {
      const picture = this.game.takePicture();
      if (isBlack(picture)) {
        this.log('the picture of the game is black');
        return show({ problem: 'The game can’t be seen from outside. Set its display mode to “Windowed Fullscreen” in the graphics options.' });
      }
      const tooltip = await this.reader.read(picture, this.game.toPicture(cursor));
      if (signal.aborted) return;
      // The player may have gone on to something else while it was being read.
      if (this.overlay.mode !== 'hidden' || !this.game.hasFocus || this.overlay.hasLeft(cursor)) {
        this.#latest = null;
        return;
      }
      if (!tooltip) {
        this.log('no item tooltip found in the picture');
        return show({ problem: 'No item found here. Hover it until its description shows, then press the key again.' });
      }
      const scale = bounds.width / picture.width;
      box = Object.fromEntries(Object.entries(tooltip.box).map(([name, value]) => [name, value * scale]));

      const { dataset } = this.prices;
      const item = this.check.identify(tooltip.lines, dataset);
      if (!item) {
        const title = tooltip.lines.filter(({ inFrame }) => inFrame).map(({ text }) => text).join(', ');
        this.log(`not a known item: ${title}`);
        return show({ problem: `“${title}” isn’t an item this app knows.` });
      }

      const league = dataset?.league.value ?? this.settings.get('league');
      if (!league) return show({ item, problem: 'The league isn’t known yet. Try again in a moment.' });
      latest.item = item;
      const offersInPanel = this.settings.get('offersInPanel');
      const onStep = (step) => {
        const isSecond = !latest.isShown && (latest.isPressedAgain || isDeepStrictEqual(item, shown));
        latest.page = step.page;
        show({ item, league, ...step });
        if (isSecond && step.page) this.#open(step.page);
      };
      await this.check.run(item, { league, dataset, offersInPanel, signal, onStep });
    } catch (error) {
      if (signal.aborted) return;
      this.log(error.stack);
      show({ problem: 'Something went wrong. The log file has the details.' });
    }
  }

  #open(page) {
    this.#controller.abort();
    this.#latest = null;
    this.overlay.showOpening();
    this.emit('open', page);
  }
}

/** A game that has the screen for itself (exclusive fullscreen) leaves nothing to copy. */
function isBlack({ data }) {
  // About a thousand pixels spread over the picture. The step is odd, so they don't line up.
  const step = 4 * (Math.floor(data.length / 4 / 1000) | 1);
  for (let i = 0; i < data.length; i += step) if (data[i] > 8 || data[i + 1] > 8 || data[i + 2] > 8) return false;
  return true;
}
