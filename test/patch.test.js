import assert from 'node:assert/strict';
import test from 'node:test';
import { cutOut, isStillThere } from '../src/main/patch.js';

const [WIDTH, HEIGHT] = [200, 120];
const BOX = { x: 30.4, y: 20, width: 100, height: 70 };

/** A dark picture with the pixels in these areas at that brightness, and noise everywhere. */
function picture(areas = [], noise = 0) {
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let i = 0; i < data.length; i++) data[i] = 10 + ((i * 7919) % (noise + 1));
  for (const [left, top, width, height, light] of areas)
    for (let y = top; y < top + height; y++) data.fill(light, (y * WIDTH + left) * 4, (y * WIDTH + left + width) * 4);
  return { data, width: WIDTH, height: HEIGHT };
}
const TEXT = [40, 30, 50, 10, 200];

test('sees that a tooltip is still there', () => {
  const patch = cutOut(picture([TEXT]), BOX);
  assert.deepEqual([patch.across, patch.down], [100, 70]);
  assert.equal(isStillThere(picture([TEXT]), patch), true);
  assert.equal(isStillThere(picture([TEXT], 4), patch), true, 'the game moves a little behind it');
  assert.equal(isStillThere(picture([TEXT, [150, 0, 40, 120, 255]]), patch), true, 'what is beside it doesn’t matter');
});

test('sees a single other digit, and that it has moved by a pixel', () => {
  const patch = cutOut(picture([TEXT]), BOX);
  assert.equal(isStillThere(picture([TEXT, [60, 60, 2, 9, 200]]), patch), false);
  assert.equal(isStillThere(picture([[41, 30, 50, 10, 200]]), patch), false);
  assert.equal(isStillThere(picture(), patch), false);
  assert.equal(isStillThere(picture([TEXT, [128, 88, 2, 2, 255]]), patch), false, 'the corner counts too');
});

test('knows nothing without a first picture or in a smaller window', () => {
  assert.equal(isStillThere(picture(), null), false);
  const patch = cutOut(picture(), BOX);
  assert.equal(isStillThere({ data: new Uint8Array(100 * 100 * 4), width: 100, height: 100 }, patch), false);
  const atEdge = cutOut(picture(), { x: -5, y: 100, width: 300, height: 90 });
  assert.deepEqual([atEdge.left, atEdge.across, atEdge.down], [0, WIDTH, 20]);
  assert.equal(isStillThere(picture(), atEdge), true);
});
