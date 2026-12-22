// Cuts the part around the cursor out of a screenshot and brings it to one standard size.
//
// The game draws its interface in proportion to the window's height. Scaling every screenshot to
// what it would be in a 1080 pixel high window means the rest of the reader only has to know one
// size of frame, line and letter.

export const STANDARD_HEIGHT = 1080;

/**
 * @param frame   { data, width, height }, 4 bytes per pixel in the order blue, green, red, unused
 * @param region  { x, y, width, height } in whole pixels of the frame
 * @param scale   pixels of the frame per pixel of the result
 * @returns { width, height, scale, v, colourAt }: v is one byte of brightness per pixel,
 *          colourAt(x, y) the [red, green, blue] at a place in the result
 */
export function standardise(frame, region, scale) {
  const width = Math.floor(region.width / scale);
  const height = Math.floor(region.height / scale);
  const v = scale === 1 ? copy(frame, region) : resize(frame, region, scale, width, height);

  const colourAt = (x, y) => {
    const px = Math.min(region.x + Math.floor((x + 0.5) * scale), frame.width - 1);
    const py = Math.min(region.y + Math.floor((y + 0.5) * scale), frame.height - 1);
    const i = (py * frame.width + px) * 4;
    return [frame.data[i + 2], frame.data[i + 1], frame.data[i]];
  };
  return { width, height, scale, v, colourAt };
}

/**
 * The brightness of one row: the strongest of the three colours, so that text of any colour is
 * bright, even pure red or blue.
 */
function brightness({ data, width: stride }, { x, width }, y, out) {
  let i = (y * stride + x) * 4;
  for (let n = 0; n < width; n++, i += 4) {
    const [b, g, r] = [data[i], data[i + 1], data[i + 2]];
    out[n] = b > g ? (b > r ? b : r) : g > r ? g : r;
  }
}

function copy(frame, region) {
  const v = new Uint8Array(region.width * region.height);
  for (let y = 0; y < region.height; y++) {
    brightness(frame, region, region.y + y, v.subarray(y * region.width, (y + 1) * region.width));
  }
  return v;
}

function resize(frame, region, scale, width, height) {
  const columns = shares(width, scale, region.width);
  const rows = shares(height, scale, region.height);
  const source = new Uint8Array(region.width);
  const v = new Uint8Array(width * height);
  const sum = new Float32Array(width);
  // Rows of the screenshot already brought to the new width. Neighbouring results share them.
  const done = new Map();
  const line = (y) => {
    let row = done.get(y);
    if (row) return row;
    if (done.size > columns.most + 1) {
      const [oldest] = done.keys();
      row = done.get(oldest);
      done.delete(oldest);
    } else row = new Float32Array(width);
    brightness(frame, region, region.y + y, source);
    for (let x = 0, n = 0; x < width; x++) {
      let value = 0;
      for (let k = columns.first[x]; k <= columns.last[x]; k++, n++) value += source[k] * columns.share[n];
      row[x] = value;
    }
    done.set(y, row);
    return row;
  };

  for (let y = 0, n = 0; y < height; y++) {
    sum.fill(0.5); // rounds when cut to a byte
    for (let k = rows.first[y]; k <= rows.last[y]; k++, n++) {
      const row = line(k);
      const share = rows.share[n];
      for (let x = 0; x < width; x++) sum[x] += row[x] * share;
    }
    v.set(sum, y * width);
  }
  return v;
}

/** Which pixels each new pixel is made of, and the share of each: share[n] in reading order. */
function shares(count, scale, limit) {
  const first = new Int32Array(count);
  const last = new Int32Array(count);
  const share = [];
  let most = 0;
  for (let i = 0; i < count; i++) {
    if (scale > 1) {
      // Shrinking: average everything the new pixel covers, so thin strokes don't vanish.
      const from = i * scale;
      const to = Math.min(from + scale, limit);
      first[i] = Math.floor(from);
      last[i] = Math.min(Math.ceil(to - 1e-9), limit) - 1;
      for (let k = first[i]; k <= last[i]; k++) share.push((Math.min(to, k + 1) - Math.max(from, k)) / (to - from));
    } else {
      // Enlarging: blend the two nearest pixels.
      const centre = Math.min(Math.max((i + 0.5) * scale - 0.5, 0), limit - 1);
      first[i] = Math.floor(centre);
      last[i] = Math.min(first[i] + 1, limit - 1);
      if (last[i] === first[i]) share.push(1);
      else share.push(1 - (centre - first[i]), centre - first[i]);
    }
    most = Math.max(most, last[i] - first[i] + 1);
  }
  return { first, last, share: Float32Array.from(share), most };
}
