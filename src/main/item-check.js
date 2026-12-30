// What the item under the cursor is worth, from one picture of the game:
//
//   picture of the window -> text of the item's tooltip -> prices and a search -> panel
//
// A second press over the same item keeps the panel open, so that the player can change the search in
// it. If the cursor has moved a little, only another picture can tell whether it is the same item. The
// panel stays on the screen meanwhile, or it would seem to close and open again. A third press opens
// that search on the trade site, in the player's browser. A button beside each offer does the same
// with only that offer, to get to its seller from there.
//
// One picture per key press and never one by itself. GGG's rules for tools demand that: "Reading
// from the screen or clipboard may only be performed once per manual key press."
// (https://www.pathofexile.com/developer/docs) So nothing but the hotkey may call press().

import { EventEmitter } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { cutOut, isStillThere } from './patch.js';

// A hand resting on the mouse moves it a little. The smallest slots in the game, those of a quad
// tab, are more than 20 pixels wide.
const STILL = 6;

/**
 * Emits "edit" once the panel waits for clicks, and "open" with the address of the search that the
 * browser should show.
 */
export class ItemCheck extends EventEmitter {
  // Two look-ups: { number, cursor, controller, patch, item, league, dataset, content, edits, isPressedAgain }
  #shown = null; // the one in the panel
  #pending = null; // the one after it, which has nothing to show yet
  #count = 0;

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
    overlay.on('checkClosed', () => {
      for (const one of [this.#shown, this.#pending]) one?.controller.abort();
      this.#shown = this.#pending = null;
    });
  }

  /** Starts the reader ahead of time, so the first item doesn't have to wait for it. */
  prepare() {
    this.reader.start();
  }

  /** @param cursor  where it is on the screen */
  press(cursor) {
    const isAt = (one) => one && Math.hypot(cursor.x - one.cursor.x, cursor.y - one.cursor.y) <= STILL;
    if (this.overlay.mode === 'edit') return this.open(this.#shown.edits);
    if (isAt(this.#pending)) this.#pending.isPressedAgain = true;
    else if (this.overlay.mode === 'check' && isAt(this.#shown) && this.#shown.content.page) this.#edit();
    else this.#lookUp(cursor);
  }

  async #lookUp(cursor) {
    const before = this.#shown;
    const next = { cursor, number: ++this.#count, controller: new AbortController(), patch: null, item: null, league: null, dataset: null, content: null, edits: null, isPressedAgain: false };
    const { signal } = next.controller;
    let mode;
    // The player may go on to something else at any time, and then this isn't needed any more.
    const isOver = () => {
      if (!signal.aborted && this.overlay.mode === mode && this.game.hasFocus && !this.overlay.hasLeft(cursor, this.game.bounds)) return false;
      next.controller.abort();
      if (this.#pending === next) this.#pending = null; // or the next press here would only count as the second one
      return true;
    };

    const { bounds } = this.game;
    let box = null;
    const show = (content) => {
      if (signal.aborted) return;
      if (next.content) this.overlay.updateCheck(content);
      else {
        this.#shown?.controller.abort();
        this.#shown = next;
        this.#pending = null;
        this.overlay.showCheck(bounds, cursor, box, content);
      }
      next.content = content;
    };

    try {
      // Whatever the overlay shows would be in the picture, and may cover the tooltip. So would a panel
      // that has only just been closed, because the player moved on to the next item.
      const onItsWay = this.overlay.clearFor(cursor, () => {
        mode = this.overlay.mode === 'check' ? 'check' : 'hidden';
        return isOver() ? null : this.game.takePicture();
      });
      this.#pending?.controller.abort();
      this.#pending = next; // only now, as this one must go on if the panel had to be closed for it
      const picture = await onItsWay;
      if (!picture) return;
      if (isBlack(picture)) {
        this.log('the picture of the game is black');
        return show({ problem: 'The game can’t be seen from outside. Set its display mode to “Windowed Fullscreen” in the graphics options.' });
      }
      // Reading takes a moment, but seeing that nothing has changed doesn't.
      if (isStillThere(picture, before?.patch) && this.#goOnWith(before, cursor)) return;
      const at = this.game.toPicture(cursor);
      const tooltip = await this.reader.read(picture, at, this.prices.dataset);
      if (isOver()) return;
      const place = ({ x, y }) => `${Math.round(x)},${Math.round(y)}`;
      const where = `with the cursor at ${place(at)} in ${picture.width}x${picture.height}`;
      if (!tooltip) {
        this.log(`no item found ${where}`);
        return show({ problem: 'No item found here. Hover it until its description shows, then press the key again.' });
      }
      const scale = bounds.width / picture.width;
      box = Object.fromEntries(Object.entries(tooltip.box).map(([name, value]) => [name, value * scale]));
      next.patch = cutOut(picture, tooltip.box);

      const { dataset } = this.prices;
      const item = this.check.identify(tooltip.lines, dataset);
      if (!item) {
        const title = tooltip.lines.filter(({ inFrame }) => inFrame).map(({ text }) => text).join(', ');
        this.log(`not a known item: ${title}, read at ${place(tooltip.box)} ${where}`);
        return show({ problem: `“${title}” isn’t an item this app knows.` });
      }

      const league = dataset?.league.value ?? this.settings.get('league');
      if (!league) return show({ item, problem: 'The league isn’t known yet. Try again in a moment.' });
      Object.assign(next, { item, league, dataset });
      const isSame = isDeepStrictEqual(item, before?.item);
      if (isSame && this.#goOnWith(before, cursor)) return;
      const offersInPanel = this.settings.get('offersInPanel');
      const onStep = (step) => {
        const isSecond = !next.content && (next.isPressedAgain || isSame);
        show({ item, league, number: next.number, ...step });
        if (isSecond && step.page) this.#edit();
      };
      await this.check.run(item, { league, dataset, offersInPanel, signal, onStep });
    } catch (error) {
      if (signal.aborted) return;
      this.log(error.stack);
      show({ problem: 'Something went wrong. The log file has the details.' });
    }
  }

  /**
   * Makes a press on the item in the panel the second one, if the panel is still there and complete.
   * @returns whether it was
   */
  #goOnWith(shown, cursor) {
    if (shown !== this.#shown || !(shown.content.page || shown.content.traded)) return false;
    this.#pending.controller.abort();
    this.#pending = null;
    shown.cursor = cursor;
    if (shown.content.page) this.#edit(); // what the exchange sells has no search
    return true;
  }

  #edit() {
    this.#pending?.controller.abort();
    this.#pending = null;
    this.overlay.showEditor();
    this.emit('edit');
  }

  /** The player changed something in the panel. */
  change(edits) {
    if (this.overlay.mode === 'edit') this.#shown.edits = edits;
  }

  /** Searches for what the player put together, instead of anything that is still going on. */
  async search(edits) {
    if (this.overlay.mode !== 'edit' || !this.settings.get('offersInPanel')) return;
    const shown = this.#shown;
    const { item, league, dataset } = shown;
    this.change(edits);
    shown.controller.abort();
    shown.controller = new AbortController();
    const { signal } = shown.controller;
    const show = (more) => {
      if (signal.aborted) return;
      shown.content = { ...shown.content, ...more };
      this.overlay.updateCheck(shown.content);
    };
    try {
      await this.check.searchEdited(item, edits, { league, dataset, signal, onStep: show });
    } catch (error) {
      if (signal.aborted) return;
      this.log(error.stack);
      show({ isEdited: true, isSearching: false, problem: 'Something went wrong. The log file has the details.' });
    }
  }

  /** @param edits  what the player put together, or null for the app's own search */
  open(edits) {
    if (this.overlay.mode !== 'edit') return;
    const { item, content, ...where } = this.#shown;
    this.#open(edits ? this.check.pageFor(item, edits, where) : content.page);
  }

  /**
   * Opens a single offer, for its button to travel to the seller.
   * @param id  of an offer in the panel. The page only says which one, never what to open
   */
  visit(id) {
    if (this.overlay.mode !== 'edit') return;
    const offer = this.#shown.content.found?.find((one) => one.id === id);
    if (offer?.page) this.#open(offer.page);
  }

  #open(page) {
    this.#shown.controller.abort();
    this.#shown = null;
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
