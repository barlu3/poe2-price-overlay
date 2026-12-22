"""Trains the letter reader on what lines.py drew, and writes it in the form the app reads.

    python train.py "<sets>/*.npz" <net.npz> <reader.bin> <steps> [<net.npz to start from>]

A small convolutional network looks at a line and says, for every second column, which character
is there or none. The "connectionist temporal classification" loss (Graves et al., 2006) finds the
alignment itself, so the answers only have to say what the text is, not where each letter stands.
"""
import glob
import json
import sys
import time
from pathlib import Path

import jax
import jax.numpy as jnp
import numpy as np
import optax
from PIL import Image

from lines import CHARS, ROWS

PICTURES = Path(__file__).parents[2] / 'test' / 'pictures'
HELD_BACK = 1000  # drawn lines that are only used for checking
BATCH = 64

A, B, C, D = 24, 48, 64, 128
KERNELS = {  # rows, columns, channels in, channels out. In the order of the finished file
    'c1': (5, 5, 1, A),
    'd2': (3, 3, 1, A), 'p2': (1, 1, A, B),
    'd3': (3, 3, 1, B), 'p3': (1, 1, B, C),
    'd4': (1, 3, 1, C * 3), 'p4': (1, 1, C * 3, D),
    'd5': (1, 7, 1, D), 'p5': (1, 1, D, D),
    'd6': (1, 7, 1, D), 'p6': (1, 1, D, D),
    'out': (1, 1, D, len(CHARS) + 1)}
NORMED = {'c1': A, 'p2': B, 'p3': C, 'p4': D, 'p5': D, 'p6': D}


def start(seed):
    keys = jax.random.split(jax.random.key(seed), len(KERNELS))
    p = {n: jax.random.normal(k, s) * np.sqrt(2 / (s[0] * s[1] * s[2])) for k, (n, s) in zip(keys, KERNELS.items())}
    p['out'], p['out_b'] = p['out'] * .1, jnp.zeros(len(CHARS) + 1)
    for n, c in NORMED.items(): p[n + '_g'], p[n + '_b'] = jnp.ones(c), jnp.zeros(c)
    return p, {n: (jnp.zeros(c), jnp.ones(c)) for n, c in NORMED.items()}


def conv(x, w, stride=(1, 1), pad=((0, 0), (0, 0))):
    return jax.lax.conv_general_dilated(x, w, stride, pad, dimension_numbers=('NHWC', 'HWIO', 'NHWC'))


def each(x, w, stride=1, pad=((0, 0), (0, 0))):
    """A convolution of each channel for itself. The library's own version is very slow on a CPU."""
    x = jnp.pad(x, ((0, 0), *pad, (0, 0)))
    rows, columns = (x.shape[1] - w.shape[0]) // stride + 1, x.shape[2] - w.shape[1] + 1
    return sum(x[:, i:i + rows * stride:stride, j:j + columns][:, :rows] * w[i, j, 0] for i in range(w.shape[0]) for j in range(w.shape[1]))


def forward(p, stats, x, training):
    new = {}

    def norm(n, x):  # batch normalisation, then cutting off everything below zero
        if training:
            m, v = x.mean((0, 1, 2)), x.var((0, 1, 2))
            new[n] = (stats[n][0] * .98 + m * .02, stats[n][1] * .98 + v * .02)
        else: m, v = stats[n]
        return jax.nn.relu((x - m) / jnp.sqrt(v + 1e-3) * p[n + '_g'] + p[n + '_b'])

    around, along, wide = ((1, 1), (1, 1)), ((0, 0), (1, 1)), ((0, 0), (3, 3))
    x = norm('c1', conv(x, p['c1'], (2, 2), ((2, 2), (2, 2))))      # 12 rows, half as many columns
    x = norm('p2', conv(each(x, p['d2'], 2, around), p['p2']))      # 6 rows
    x = norm('p3', conv(each(x, p['d3'], 2, around), p['p3']))      # 3 rows
    x = x.transpose(0, 2, 1, 3).reshape(x.shape[0], 1, x.shape[2], -1)  # 1 row, all three side by side
    x = norm('p4', conv(each(x, p['d4'], 1, along), p['p4']))
    x = x + norm('p5', conv(each(x, p['d5'], 1, wide), p['p5']))
    x = x + norm('p6', conv(each(x, p['d6'], 1, wide), p['p6']))
    return (conv(x, p['out']) + p['out_b'])[:, 0], new


def scaled(x):
    return x[..., None].astype(jnp.float32) / 200


def loss(p, stats, x, w, y, n):
    logits, new = forward(p, stats, scaled(x), True)
    beyond = jnp.arange(logits.shape[1])[None] >= jnp.ceil(w / 2)[:, None]
    unused = jnp.arange(y.shape[1])[None] >= n[:, None]
    return optax.ctc_loss(logits, beyond.astype(jnp.float32), y, unused.astype(jnp.float32)).mean() / 20, new


infer = jax.jit(lambda p, stats, x: forward(p, stats, scaled(x), False)[0])


def decode(logits, width):
    best = np.asarray(logits)[:int(np.ceil(width / 2))].argmax(1)
    return ' '.join(''.join(CHARS[c - 1] for c, before in zip(best, [0, *best]) if c and c != before).split())


def distance(a, b):
    """How many letters have to be added, taken out or changed to get from a to b"""
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        row, last = [i], row
        for j, y in enumerate(b, 1): row.append(min(last[j] + 1, row[-1] + 1, last[j - 1] + (x != y)))
    return row[-1]


def real_lines():
    sheet = np.asarray(Image.open(PICTURES / 'lines.png'))
    for i, (text, width) in enumerate(json.loads((PICTURES / 'lines.json').read_text())):
        x = np.zeros((1, ROWS, 640), np.uint8)
        x[0, :, :width] = sheet[i * ROWS:(i + 1) * ROWS, :width]
        yield x, width, text


def check(p, stats, drawn, real, show=False):
    wrong = letters = right = 0
    for at in range(0, HELD_BACK, 100):
        x, y, n, w = (part[at:at + 100] for part in drawn)
        for logits, answer, length, width in zip(infer(p, stats, x), y, n, w):
            text = ''.join(CHARS[c - 1] for c in answer[:length])
            read = decode(logits, width)
            wrong, letters, right = wrong + distance(text, read), letters + len(text), right + (text == read)
    misread = [(text, read) for x, width, text in real for read in [decode(infer(p, stats, x)[0], width)] if read != text]
    print(f'    drawn: {100 * right / HELD_BACK:.1f} % of the lines perfect, {100 * wrong / letters:.2f} % of the letters wrong'
          f'   real: {len(real) - len(misread)} of {len(real)} perfect', flush=True)
    if show: print('\n'.join(f'      {text}\n   -> {read}' for text, read in misread), flush=True)


def save(p, stats, net, finished):
    np.savez(net, **{k: np.asarray(v) for k, v in p.items()}, **{n + s: np.asarray(v) for n, pair in stats.items() for s, v in zip(('_m', '_v'), pair)})
    # The app needs no normalisation: it is a multiplication and an addition, so both can go into
    # the weights and the bias.
    parts = []
    for n in KERNELS:
        if n in NORMED:
            mean, variance = stats[n]
            scale = p[n + '_g'] / jnp.sqrt(variance + 1e-3)
            parts += [p[n] * scale, p[n + '_b'] - mean * scale]
        else: parts += [p[n], p['out_b']] if n == 'out' else [p[n]]
    np.concatenate([np.asarray(part).astype('<f4').ravel() for part in parts]).tofile(finished)


if __name__ == '__main__':
    sets, net, finished, steps = *sys.argv[1:4], int(sys.argv[4])
    parts = [np.load(file) for file in sorted(glob.glob(sets))]
    X, Y, N, W = (np.concatenate([part[k] for part in parts]) for k in 'xynw')
    Y, real = Y.astype(np.int32), list(real_lines())
    p, stats = start(0)
    if len(sys.argv) > 5:
        saved = np.load(sys.argv[5])
        p = {k: jnp.asarray(saved[k]) for k in p}
        stats = {n: (jnp.asarray(saved[n + '_m']), jnp.asarray(saved[n + '_v'])) for n in stats}

    rate = optax.warmup_cosine_decay_schedule(0, 3e-3, min(200, steps // 4), steps, 3e-5)
    optimiser = optax.chain(optax.clip_by_global_norm(1), optax.adamw(rate, weight_decay=1e-4))
    state = optimiser.init(p)

    @jax.jit
    def step(p, stats, state, x, w, y, n):
        (value, stats), grads = jax.value_and_grad(loss, has_aux=True)(p, stats, x, w, y, n)
        updates, state = optimiser.update(grads, state, p)
        return optax.apply_updates(p, updates), stats, state, value

    order, begin, total = np.random.default_rng(0), time.time(), 0
    for i in range(1, steps + 1):
        pick = order.integers(HELD_BACK, len(X), BATCH)
        p, stats, state, value = step(p, stats, state, X[pick], W[pick], Y[pick], N[pick])
        total += float(value)
        if i % 250 == 0:
            print(f'step {i}: loss {total / 250:.4f} after {time.time() - begin:.0f} s', flush=True)
            total = 0
        if i % 1000 == 0 or i == steps:
            check(p, stats, (X, Y, N, W), real, show=i == steps)
            save(p, stats, net, finished)
