// What the item under the cursor is worth, from one picture of the game:
//
//   picture of the window -> text of the item's tooltip -> offers on the trade site -> panel
//
// One picture per key press and never one by itself. GGG's rules for tools demand that: "Reading
// from the screen or clipboard may only be performed once per manual key press."
// (https://www.pathofexile.com/developer/docs) So nothing but the hotkey may call start().

import { setTimeout as sleep } from 'node:timers/promises';
import { screen } from 'electron';
import { TradeError } from '../trade/site.js';

// A window that was just hidden stays on the screen until Windows draws the next frame.
const TWO_FRAMES = 35;

export class ItemCheck {
  #controller = null;

  /**
   * @param game     GameWindow
   * @param overlay  Overlay
   * @param reader   TooltipReader
   * @param prices   PriceService, for the league and to convert between currencies
   * @param check    PriceCheck
   */
  constructor({ game, overlay, reader, prices, check, settings, log }) {
    Object.assign(this, { game, overlay, reader, prices, check, settings, log });
    // The player moved on, so whatever is still on its way isn't needed any more.
    overlay.on('checkClosed', () => this.#controller?.abort());
  }

  /** Gets everything slow out of the way before the first item. */
  prepare() {
    this.reader.start();
    this.check.prepare().catch((error) => this.log(`trade site: ${error.message}`));
  }

  async start() {
    // Whatever the overlay shows would be in the picture, and may cover the tooltip.
    const hidden = this.overlay.mode === 'hidden' ? null : this.overlay.hide().then(() => sleep(TWO_FRAMES));
    const controller = new AbortController();
    const { signal } = controller;
    this.#controller?.abort();
    this.#controller = controller;
    await hidden;
    if (signal.aborted) return;

    const { bounds } = this.game;
    const cursor = screen.getCursorScreenPoint();
    let isShown = false;
    let box = null;
    const show = (content) => {
      if (signal.aborted) return;
      if (isShown) this.overlay.updateCheck(content);
      else this.overlay.showCheck(bounds, cursor, box, content);
      isShown = true;
    };

    try {
      const picture = this.game.takePicture();
      if (isBlack(picture)) {
        this.log('the picture of the game is black');
        return show({ problem: 'The game can’t be seen from outside. Set its display mode to “Windowed Fullscreen” in the graphics options.' });
      }
      const tooltip = await this.reader.read(picture, this.game.toPicture(cursor));
      if (!tooltip) {
        this.log('no item tooltip found in the picture');
        return show({ problem: 'No item found here. Hover it until its description shows, then press the key again.' });
      }
      const scale = bounds.width / picture.width;
      box = Object.fromEntries(Object.entries(tooltip.box).map(([name, value]) => [name, value * scale]));

      const item = await this.check.identify(tooltip.lines);
      if (!item) {
        const title = tooltip.lines.filter(({ inFrame }) => inFrame).map(({ text }) => text).join(', ');
        this.log(`not an item the trade site knows: ${title}`);
        return show({ problem: `The trade site has no item called “${title}”.` });
      }

      const { dataset } = this.prices;
      const league = dataset?.league.value ?? this.settings.get('league');
      if (!league) return show({ item, problem: "The league isn't known yet. Try again in a moment." });
      show({ item, league });
      await this.check.run(item, { league, dataset, signal, onStep: (step) => show({ item, league, ...step }) });
    } catch (error) {
      if (signal.aborted) return;
      this.log(error instanceof TradeError ? error.message : error.stack);
      show({ problem: error instanceof TradeError ? error.message : 'Something went wrong. The log file has the details.' });
    }
  }
}

/** A game that has the screen for itself (exclusive fullscreen) leaves nothing to copy. */
function isBlack({ data }) {
  // About a thousand pixels spread over the picture. The step is odd, so they don't line up.
  const step = 4 * (Math.floor(data.length / 4 / 1000) | 1);
  for (let i = 0; i < data.length; i += step) if (data[i] > 8 || data[i + 1] > 8 || data[i + 2] > 8) return false;
  return true;
}
