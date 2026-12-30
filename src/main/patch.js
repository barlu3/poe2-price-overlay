// Whether something in a picture of the screen is still the same in the next one.
// Pictures are { data, width, height } with 4 bytes per pixel.

// Letters are thin, so another one makes little difference in a whole tooltip. In a small square it does.
const SIDE = 16;
// The game shows through the tooltip a little, and it moves. This much per pixel and colour is still
// the same.
const NOISE = 3;

/** Keeps that part of the picture. */
export function cutOut({ data, width, height }, box) {
  const left = Math.max(0, Math.round(box.x));
  const top = Math.max(0, Math.round(box.y));
  const across = Math.min(width, Math.round(box.x + box.width)) - left;
  const down = Math.min(height, Math.round(box.y + box.height)) - top;
  const kept = new Uint8Array(across * down * 4);
  for (let y = 0; y < down; y++) kept.set(data.subarray(((top + y) * width + left) * 4, ((top + y) * width + left + across) * 4), y * across * 4);
  return { left, top, across, down, data: kept };
}

/** @param patch  from cutOut(), or null */
export function isStillThere({ data, width, height }, patch) {
  if (!patch) return false;
  const { left, top, across, down } = patch;
  if (left + across > width || top + down > height) return false; // the window is smaller now
  for (let y = 0; y < down; y += SIDE) {
    for (let x = 0; x < across; x += SIDE) {
      const [toX, toY] = [Math.min(x + SIDE, across), Math.min(y + SIDE, down)];
      let difference = 0;
      for (let row = y; row < toY; row++) {
        let [now, before] = [((top + row) * width + left + x) * 4, (row * across + x) * 4];
        for (let col = x; col < toX; col++, now += 4, before += 4) {
          for (let colour = 0; colour < 3; colour++) difference += Math.abs(data[now + colour] - patch.data[before + colour]);
        }
      }
      if (difference > NOISE * 3 * (toX - x) * (toY - y)) return false;
    }
  }
  return true;
}
