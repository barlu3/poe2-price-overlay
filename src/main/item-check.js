// What the item under the cursor is worth, from one picture of the game:
//
//   picture of the window -> text of the item's tooltip -> prices and a search -> panel
//
// A second press over the same item keeps the panel open, so that the player can change the search in
// it. A third one opens that search on the trade site, in the player's browser. A button beside each
// offer does the same with only that offer, to get to its seller from there.
//
// One picture per key press and never one by itself. GGG's rules for tools demand that: "Reading
// from the screen or clipboard may only be performed once per manual key press."
// (https://www.pathofexile.com/developer/docs) So nothing but the hotkey may call press().

import { EventEmitter } from 'node:events';
import { isDeepStrictEqual } from 'node:util';

// A hand resting on the mouse moves it a little. The smallest slots in the game, those of a quad
// tab, are more than 20 pixels wide.
const STILL = 6;

/**
 * Emits "edit" once the panel waits for clicks, and "open" with the address of the search that the
 * browser should show.
 */
export class ItemCheck extends EventEmitter {
  #controller = null;
  #latest = null; // { number, cursor, item, league, dataset, content, edits, isPressedAgain }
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
    overlay.on('checkClosed', () => this.#controller?.abort());
  }

  /** Starts the reader ahead of time, so the first item doesn't have to wait for it. */
  prepare() {
    this.reader.start();
  }

  /** @param cursor  where it is on the screen */
  press(cursor) {
    const latest = this.#latest;
    if (this.overlay.mode === 'edit') return this.open(latest.edits);
    const isOpen = this.overlay.mode === 'check';
    const isStill = latest && Math.hypot(cursor.x - latest.cursor.x, cursor.y - latest.cursor.y) <= STILL;
    if (isStill && !latest.content) latest.isPressedAgain = true; // still being read
    else if (isStill && isOpen && latest.content.page) this.#edit();
    else this.#lookUp(cursor, isOpen ? latest.item : null);
  }

  /** @param shown  the item in the panel. If it turns out to be the same, this is a second press */
  async #lookUp(cursor, shown) {
    // Whatever the overlay shows would be in the picture, and may cover the tooltip. So would a panel
    // that has only just been closed, because the player moved on to the next item.
    const gone = this.overlay.hide();
    this.#controller?.abort();
    this.#controller = new AbortController();
    const { signal } = this.#controller;
    const latest = { cursor, number: ++this.#count, item: null, league: null, dataset: null, content: null, edits: null, isPressedAgain: false };
    this.#latest = latest;
    // The player may go on to something else at any time, and then this isn't needed any more.
    const isOver = () => {
      if (signal.aborted) return true;
      if (this.overlay.mode === 'hidden' && this.game.hasFocus && !this.overlay.hasLeft(cursor)) return false;
      this.#latest = null; // or the next press here would only count as the second one
      return true;
    };
    await gone;
    if (isOver()) return;

    const { bounds } = this.game;
    let box = null;
    const show = (content) => {
      if (signal.aborted) return;
      if (latest.content) this.overlay.updateCheck(content);
      else this.overlay.showCheck(bounds, cursor, box, content);
      latest.content = content;
    };

    try {
      const picture = this.game.takePicture();
      if (isBlack(picture)) {
        this.log('the picture of the game is black');
        return show({ problem: 'The game can’t be seen from outside. Set its display mode to “Windowed Fullscreen” in the graphics options.' });
      }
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

      const { dataset } = this.prices;
      const item = this.check.identify(tooltip.lines, dataset);
      if (!item) {
        const title = tooltip.lines.filter(({ inFrame }) => inFrame).map(({ text }) => text).join(', ');
        this.log(`not a known item: ${title}, read at ${place(tooltip.box)} ${where}`);
        return show({ problem: `“${title}” isn’t an item this app knows.` });
      }

      const league = dataset?.league.value ?? this.settings.get('league');
      if (!league) return show({ item, problem: 'The league isn’t known yet. Try again in a moment.' });
      Object.assign(latest, { item, league, dataset });
      const offersInPanel = this.settings.get('offersInPanel');
      const onStep = (step) => {
        const isSecond = !latest.content && (latest.isPressedAgain || isDeepStrictEqual(item, shown));
        show({ item, league, number: latest.number, ...step });
        if (isSecond && step.page) this.#edit();
      };
      await this.check.run(item, { league, dataset, offersInPanel, signal, onStep });
    } catch (error) {
      if (signal.aborted) return;
      this.log(error.stack);
      show({ problem: 'Something went wrong. The log file has the details.' });
    }
  }

  #edit() {
    this.overlay.showEditor();
    this.emit('edit');
  }

  /** The player changed something in the panel. */
  change(edits) {
    if (this.overlay.mode === 'edit') this.#latest.edits = edits;
  }

  /** Searches for what the player put together, instead of anything that is still going on. */
  async search(edits) {
    if (this.overlay.mode !== 'edit' || !this.settings.get('offersInPanel')) return;
    const latest = this.#latest;
    const { item, league, dataset } = latest;
    this.change(edits);
    this.#controller.abort();
    this.#controller = new AbortController();
    const { signal } = this.#controller;
    const show = (more) => {
      if (signal.aborted) return;
      latest.content = { ...latest.content, ...more };
      this.overlay.updateCheck(latest.content);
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
    const { item, content, ...where } = this.#latest;
    this.#open(edits ? this.check.pageFor(item, edits, where) : content.page);
  }

  /**
   * Opens a single offer, for its button to travel to the seller.
   * @param id  of an offer in the panel. The page only says which one, never what to open
   */
  visit(id) {
    if (this.overlay.mode !== 'edit') return;
    const offer = this.#latest.content.found?.find((one) => one.id === id);
    if (offer?.page) this.#open(offer.page);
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
