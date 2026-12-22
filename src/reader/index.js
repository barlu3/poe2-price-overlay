// From a screenshot to the text of the tooltip in it. Runs in a worker thread (worker.js), as it
// takes long enough to be felt if the app did nothing else meanwhile.

import { inkOf, nameColour } from './colour.js';
import { STANDARD_HEIGHT, standardise } from './picture.js';
import { cutStrip } from './strip.js';
import { findTooltip } from './tooltip.js';

// How far from the cursor a tooltip can reach, in the pixels of a 1080 pixel high window.
const REACH = 1000;
// Lines are 22 pixels apart, or 30 and more with one of the thin separators in between.
const SECTION_GAP = 26;

/**
 * @param frame        { data, width, height } of the whole game window, 4 bytes per pixel (BGRA)
 * @param cursor       { x, y } in pixels of the frame
 * @param readLetters  from createLetterReader()
 * @returns { box, lines } or null if there is no tooltip. The box is in pixels of the frame, the
 *          lines are [{ text, confidence, colour, inFrame, startsSection }] from top to bottom
 */
export function readTooltip(frame, cursor, readLetters) {
  const scale = frame.height / STANDARD_HEIGHT;
  const left = Math.max(0, Math.round(cursor.x - REACH * scale));
  const right = Math.min(frame.width, Math.round(cursor.x + REACH * scale));
  const picture = standardise(frame, { x: left, y: 0, width: right - left, height: frame.height }, scale);

  // Whole pixels, as the search counts from there.
  const at = { x: Math.round((cursor.x - left) / scale), y: Math.round(cursor.y / scale) };
  const tooltip = findTooltip(picture, at);
  if (!tooltip) return null;

  const lines = tooltip.lines.map((line, i, { [i - 1]: above }) => ({
    ...readLetters(cutStrip(picture, line)),
    colour: nameColour(inkOf(picture, line).shares),
    inFrame: line.inFrame,
    startsSection: !above || above.inFrame !== line.inFrame || line.baseline - above.baseline > SECTION_GAP,
  }));
  const box = {
    x: left + tooltip.left * scale,
    y: tooltip.top * scale,
    width: (tooltip.right - tooltip.left) * scale,
    height: (tooltip.bottom - tooltip.top) * scale,
  };
  return { box, lines: lines.filter((line) => line.text) };
}
