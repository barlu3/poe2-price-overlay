# How the letter reader is made

`assets/reader.bin` holds the weights of a small neural network (72,000 numbers) that reads the
game's font. It never saw a real item while it learned. It was trained on lines drawn by
`lines.py`, which imitates the game, and only checked against lines from real screenshots
(`test/pictures`).

You need this again only if the game changes its font, or to add characters of another language.

## What goes in

Two things are not in this repository, as they belong to others. Both are in the public repository
of [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2):

| Folder | Files | From |
|---|---|---|
| `fonts/` | `Fontin-SmallCaps-Hinted.ttf`, `Fontin-Regular-Hinted.ttf` | `renderer/src/assets/font` |
| `texts/` | `items.ndjson`, `stats.ndjson` | `renderer/public/data/en` |
| `scenes/` | a few PNG screenshots of the game without any text, at least 330 pixels wide | the game |

## Running it

Any computer with Python 3.11 or newer will do, no graphics card needed.

```
pip install numpy pillow jax optax
python lines.py fonts texts scenes sets/1.npz 25000 1
python lines.py fonts texts scenes sets/2.npz 25000 2
python lines.py fonts texts scenes sets/3.npz 25000 3
python lines.py fonts texts scenes sets/4.npz 25000 4
python train.py "sets/*.npz" net.npz reader.bin 6000
```

The last number of `lines.py` is a seed and has to differ between the sets. Training takes about an
hour on four cores and prints how well it does every 1000 steps. The present weights read 99.7 % of
the drawn lines without a single mistake.

Then copy `reader.bin` to `assets/` and run `npm test`.

## If you change something

- **Characters** are listed in `lines.py` (`CHARS`) and in `src/reader/letters.js`. Both lists must
  be the same.
- **The shape of the network** is in `train.py` (`KERNELS`) and in `src/reader/letters.js`
  (`SHAPES`).
- **The shape of a line** (24 rows, letters standing on the 18th, brightness) is in `lines.py` and
  in `src/reader/strip.js`.
