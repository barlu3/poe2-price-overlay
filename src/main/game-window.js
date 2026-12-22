// Watches for the game window: whether it has focus, where it is, and whether it accepts our keys.
//
// electron-overlay-window can also pin a window of ours to the game permanently. Only its
// tracking half is used here, so nothing sits on top of the game while the overlay is closed.

import { EventEmitter } from 'node:events';
import { screen } from 'electron';
import overlayLibrary from 'electron-overlay-window';

const { OverlayController: tracker } = overlayLibrary;

/** Emits "focus" and "blur" as the game gains and loses focus, and "found" when it first appears. */
export class GameWindow extends EventEmitter {
  hasFocus = false;
  isFound = false;
  // Windows silently drops key presses sent to a program with more rights than the sender.
  needsAdmin = false;

  track(title) {
    tracker.events.on('attach', (event) => {
      this.isFound = true;
      this.needsAdmin = event.hasAccess === false;
      this.emit('found');
    });
    tracker.events.on('detach', () => {
      this.isFound = false;
      this.#setFocus(false);
    });
    tracker.events.on('focus', () => this.#setFocus(true));
    tracker.events.on('blur', () => this.#setFocus(false));
    tracker.attachByTitle(undefined, title);
  }

  #setFocus(hasFocus) {
    if (this.hasFocus === hasFocus) return;
    this.hasFocus = hasFocus;
    this.emit(hasFocus ? 'focus' : 'blur');
  }

  /** The area inside the game's window frame, in the scaled pixels Electron windows use. */
  get bounds() {
    const { x, y, width, height } = tracker.targetBounds;
    const bounds = { x, y, width, height };
    return process.platform === 'win32' ? screen.screenToDipRect(null, bounds) : bounds;
  }

  /**
   * What the game's window shows at this moment. Windows copies it from the screen, as it does for
   * any screenshot, so the game isn't involved.
   * @returns { data, width, height } with 4 bytes per pixel (BGRA)
   */
  takePicture() {
    const { width, height } = tracker.targetBounds;
    const data = tracker.screenshot();
    if (!width || data.length !== width * height * 4) throw new Error(`picture of ${data.length} bytes for a window of ${width} x ${height}`);
    return { data, width, height };
  }

  /** Where a point on the screen, in Electron's scaled pixels, is in such a picture. */
  toPicture(point) {
    const { x, y } = process.platform === 'win32' ? screen.dipToScreenPoint(point) : point;
    return { x: x - tracker.targetBounds.x, y: y - tracker.targetBounds.y };
  }

  focus() {
    tracker.focusTarget();
  }
}
