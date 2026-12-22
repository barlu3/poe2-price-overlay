// Reads the text in a strip (see strip.js) with a small neural network made for the game's font.
//
// General text recognition stumbles over this font: its digits have different heights, 0 looks
// like a small o, and dotted lines run under some words. A network that only ever has to know
// this one font can be tiny, so plain JavaScript is fast enough and nothing has to be installed.
//
// It slides over the strip and says for every second column which character is there, or that
// none is ("blank"). How it was made: dev/reader-training.

import { ROWS } from './strip.js';

const CHARS = " abcdefghijklmnopqrstuvwxyz0123456789%+-.,':()/";

// Channels after each step. The training script has the same numbers.
const [A, B, C, D] = [24, 48, 64, 128];
const OUT = CHARS.length + 1;

// Each convolution, in the order the file holds them. "norm" ones are followed by a bias and
// have everything below zero cut off.
const SHAPES = {
  c1: 25 * A, c1_b: A,
  d2: 9 * A, p2: A * B, p2_b: B,
  d3: 9 * B, p3: B * C, p3_b: C,
  d4: 9 * C, p4: 3 * C * D, p4_b: D,
  d5: 7 * D, p5: D * D, p5_b: D,
  d6: 7 * D, p6: D * D, p6_b: D,
  out: D * OUT, out_b: OUT,
};

/** @param bytes  the contents of assets/reader.bin: every weight as a 32 bit number */
export function createLetterReader(bytes) {
  const all = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const w = {};
  let at = 0;
  for (const [name, size] of Object.entries(SHAPES)) w[name] = all.subarray(at, (at += size));
  if (at !== all.length) throw new Error('reader.bin does not fit this version of the reader');

  /** @returns { text, confidence }, the latter from 0 to 1 for the least certain character */
  return function readLetters({ data, width }) {
    const frames = Math.ceil(width / 2);
    let x = edges(data, width, frames, w.c1, w.c1_b);
    x = mix(halve(x, 12, frames, A, w.d2), w.p2, w.p2_b, A, B);
    x = mix(halve(x, 6, frames, B, w.d3), w.p3, w.p3_b, B, C);
    x = mix(slide(stack(x, frames), frames, 3 * C, w.d4, 1), w.p4, w.p4_b, 3 * C, D);
    x = add(x, mix(slide(x, frames, D, w.d5, 3), w.p5, w.p5_b, D, D));
    x = add(x, mix(slide(x, frames, D, w.d6, 3), w.p6, w.p6_b, D, D));
    return spell(mix(x, w.out, w.out_b, D, OUT, false), frames);
  };
}

/** The first look at the pixels: 5 x 5 windows, two pixels apart. */
function edges(data, width, frames, weights, bias) {
  const out = new Float32Array(12 * frames * A);
  for (let row = 0; row < 12; row++) {
    for (let frame = 0; frame < frames; frame++) {
      const o = (row * frames + frame) * A;
      for (let ky = 0; ky < 5; ky++) {
        const y = row * 2 + ky - 2;
        if (y < 0 || y >= ROWS) continue;
        for (let kx = 0; kx < 5; kx++) {
          const px = frame * 2 + kx - 2;
          if (px < 0 || px >= width) continue;
          const value = data[y * width + px] / 200;
          if (value === 0) continue;
          const k = (ky * 5 + kx) * A;
          for (let c = 0; c < A; c++) out[o + c] += value * weights[k + c];
        }
      }
      for (let c = 0; c < A; c++) out[o + c] = Math.max(0, out[o + c] + bias[c]);
    }
  }
  return out;
}

/** 3 x 3 windows on every second row, each channel for itself. */
function halve(input, rows, frames, channels, weights) {
  const half = rows / 2;
  const out = new Float32Array(half * frames * channels);
  for (let row = 0; row < half; row++) {
    for (let ky = 0; ky < 3; ky++) {
      const y = row * 2 + ky - 1;
      if (y < 0 || y >= rows) continue;
      for (let frame = 0; frame < frames; frame++) {
        const o = (row * frames + frame) * channels;
        for (let kx = 0; kx < 3; kx++) {
          const from = frame + kx - 1;
          if (from < 0 || from >= frames) continue;
          const i = (y * frames + from) * channels;
          const k = (ky * 3 + kx) * channels;
          for (let c = 0; c < channels; c++) out[o + c] += input[i + c] * weights[k + c];
        }
      }
    }
  }
  return out;
}

/** Puts the three remaining rows of a frame side by side. */
function stack(input, frames) {
  const out = new Float32Array(input.length);
  for (let row = 0; row < 3; row++) {
    for (let frame = 0; frame < frames; frame++) {
      const from = (row * frames + frame) * C;
      out.set(input.subarray(from, from + C), (frame * 3 + row) * C);
    }
  }
  return out;
}

/** Windows along the line only, each channel for itself. */
function slide(input, frames, channels, weights, reach) {
  const out = new Float32Array(frames * channels);
  for (let frame = 0; frame < frames; frame++) {
    const o = frame * channels;
    for (let kx = -reach; kx <= reach; kx++) {
      if (frame + kx < 0 || frame + kx >= frames) continue;
      const i = (frame + kx) * channels;
      const k = (kx + reach) * channels;
      for (let c = 0; c < channels; c++) out[o + c] += input[i + c] * weights[k + c];
    }
  }
  return out;
}

/** Combines the channels of each place into new ones. This is where most of the time goes. */
function mix(input, weights, bias, from, to, cut = true) {
  const places = input.length / from;
  const out = new Float32Array(places * to);
  for (let place = 0; place < places; place++) {
    const i = place * from;
    const o = place * to;
    for (let c = 0; c < to; c++) out[o + c] = bias[c];
    for (let k = 0; k < from; k++) {
      const value = input[i + k];
      if (value === 0) continue;
      const row = k * to;
      for (let c = 0; c < to; c++) out[o + c] += value * weights[row + c];
    }
    if (cut) for (let c = 0; c < to; c++) if (out[o + c] < 0) out[o + c] = 0;
  }
  return out;
}

function add(a, b) {
  for (let i = 0; i < a.length; i++) b[i] += a[i];
  return b;
}

/** The most likely character of each frame, with repeats and blanks taken out. */
function spell(scores, frames) {
  let text = '';
  let confidence = 1;
  let before = 0;
  let certainty = 0;
  for (let frame = 0; frame < frames; frame++) {
    const row = scores.subarray(frame * OUT, (frame + 1) * OUT);
    let best = 0;
    for (let c = 1; c < OUT; c++) if (row[c] > row[best]) best = c;
    let sum = 0;
    for (let c = 0; c < OUT; c++) sum += Math.exp(row[c] - row[best]);
    if (best !== before) {
      // A character spans a few frames. It is as certain as its clearest one.
      if (before) confidence = Math.min(confidence, certainty);
      certainty = 0;
      if (best) text += CHARS[best - 1];
    }
    certainty = Math.max(certainty, 1 / sum);
    before = best;
  }
  if (before) confidence = Math.min(confidence, certainty);
  return { text: text.replace(/ +/g, ' ').trim(), confidence };
}
