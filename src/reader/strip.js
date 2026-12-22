// Turns one line of a tooltip into the picture the letter recogniser expects: always as tall, the
// letters always at the same height and size, and always equally bright.

export const ROWS = 24;
// Rows from the top of the strip to the last row of the letters.
const ABOVE = 17;
// Some room at both ends, so the first and last letter are seen whole.
const MARGIN = 5;

/**
 * @param line  { left, right, baseline, size }, with the size of its letters relative to the
 *              normal text of a tooltip
 * @returns { data, width }: ROWS rows of brightness, one after the other
 */
export function cutStrip({ v, width: stride, height }, { left, right, baseline, size }) {
  const width = Math.ceil((right - left + 1) / size) + 2 * MARGIN;
  const data = new Uint8Array(ROWS * width);
  const at = (x, y) => (x < 0 || y < 0 || x >= stride || y >= height ? 0 : v[y * stride + x]);

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < width; x++) {
      const px = left + (x - MARGIN) * size;
      const py = baseline + (y - ABOVE) * size;
      if (size === 1) data[y * width + x] = at(px, py);
      else {
        // Blend the four nearest pixels.
        const [x0, y0] = [Math.floor(px), Math.floor(py)];
        const [fx, fy] = [px - x0, py - y0];
        data[y * width + x] =
          (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
      }
    }
  }

  // The brightest 4 % of a line are the insides of its letters. Bring those to a fixed level.
  const count = Math.max(1, Math.floor(data.length / 25));
  const level = Math.max(Uint8Array.from(data).sort()[data.length - count], 40);
  for (let i = 0; i < data.length; i++) data[i] = Math.min(255, (data[i] / level) * 200);
  return { data, width };
}
