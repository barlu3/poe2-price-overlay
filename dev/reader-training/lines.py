"""Draws lines of item text the way the game does, with the exact text as the answer.

    python lines.py <fonts> <texts> <scenes> <out.npz> <count> <seed>

Every line comes out as the app's reader sees it: 24 rows, the baseline in the same row, one byte
of brightness per pixel, and the text scaled to its size in a 1080 pixel high window. What varies
from line to line is what varies in the game: where a line sits by a fraction of a pixel, how bold
it is, what shines through the tooltip, dotted underlines, and the size of the window.
"""
import json
import random
import re
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROWS, ABOVE = 24, 18  # rows per line, and how many of them are above the baseline
SIZE = 19.05          # the game's font size in a 1080 pixel high window
WIDTH = 320           # training pictures are this wide; the network accepts any width
LONGEST = 60          # characters
CHARS = " abcdefghijklmnopqrstuvwxyz0123456789%+-.,':()/"
FOLD = str.maketrans({'’': "'", '–': '-', '—': '-', 'ö': 'o', 'ó': 'o', 'í': 'i', 'ä': 'a', 'é': 'e', 'û': 'u'})

LABELS = """Quality|Armour|Evasion Rating|Energy Shield|Block chance|Physical Damage|Cold Damage|Fire Damage
Lightning Damage|Chaos Damage|Elemental Damage|Critical Hit Chance|Attacks per Second|Weapon Range|Reload Time
Stack Size|Level|Item Level|Waystone Tier|Waystone Drop Chance|Spirit|Charm Slots|Area Level|Revives Available
Monster Pack Size|Item Rarity|Limited to|Radius|Sockets|Mana Cost|Monster Rarity|Monster Effectiveness
Number of Monsters|Uses remaining|Quality (Fire Modifiers)""".replace('\n', '|').split('|')
CLASSES = """Helmet|Boots|Gloves|Body Armour|Ring|Amulet|Belt|Wand|Staff|Quarterstaff|Bow|Quiver|Crossbow|Sceptre
Focus|Shield|Buckler|Spear|Flail|One Hand Mace|Two Hand Mace|Jewel|Charm|Life Flask|Mana Flask|Waystone|Tablet
Relic|Corrupted|Mirrored|Unidentified|Sanctified|Talisman""".replace('\n', '|').split('|')
# Modifiers that start with a number, but never with a plus or minus
UNSIGNED = r'[\d.]+(\([^)]*\))?%? (increased|reduced|more|less|of|chance|faster|slower)'


def clean(text):
    """The answer for a text: lower case, as the font only has capitals of two sizes."""
    return re.sub(r'\s+', ' ', ''.join(c for c in text.translate(FOLD).lower() if c in CHARS)).strip()


def normalise(v):
    """Brings the letters to full brightness: the brightest 4 % of a line are the cores of strokes."""
    count = max(1, v.size // 25)
    level = max(np.partition(v.ravel(), -count)[-count], 40)
    return np.clip(v / level * 200, 0, 255).astype(np.uint8)


class Texts:
    """Makes up what a line says, mostly from the game's own modifiers and names."""

    def __init__(self, folder):
        rows = lambda name: [json.loads(line) for line in (Path(folder) / f'{name}.ndjson').read_text().splitlines()]
        stats = [s for row in rows('stats') for s in (row['stats'] if 'resolve' in row else [row])]
        self.stats = sorted({line for s in stats for m in s['matchers'] for line in m['string'].split('\n') if line.strip()})
        self.names = sorted({item['name'] for item in rows('items') if item.get('name')})
        self.words = sorted({word for text in self.stats + self.names for word in text.split() if word.isalpha()})

    def number(self, r):
        kind = r.random()
        if kind < .35: return str(r.randint(0, 99))
        if kind < .65: return str(r.randint(10, 299))
        if kind < .75: return str(r.randint(100, 2999))
        if kind < .93: return f'{r.randint(0, 99)}.{r.randint(0, 9)}'
        return f'{r.randint(0, 30)}.{r.randint(0, 99):02d}'

    def pick(self, r):
        """Pieces of one line with their brightness, such as [('Quality: ', .5), ('+20%', 1)]."""
        number = lambda: self.number(r)
        kind = r.random()
        if kind < .50:  # a modifier, sometimes with the ranges the game shows while Alt is held
            ranges = r.random() < .35
            text = re.sub('#', lambda _: f'{number()}({number()}-{number()})' if ranges else number(), r.choice(self.stats))
            if re.match(r'\d', text) and not re.match(UNSIGNED, text) and r.random() < .8: text = r.choice('++++-') + text
            return [(text, 1)]
        if kind < .62: return [(r.choice(self.names), 1)]
        if kind < .66: return [(f'{r.choice(self.words)} {r.choice(self.words)}'.title(), 1)]
        if kind < .78:
            n = number()
            value = r.choice([n, f'+{n}%', f'{n}%', f'{n}-{number()}', f'{n}/{number()}', f'{n} ({number()}%)', f'Level {n}', f'{n}, {number()}'])
            return [(r.choice(LABELS) + ': ', .5), (value, 1)]
        if kind < .82:
            needs = [f'Level {r.randint(1, 90)}'] + [f'{r.randint(8, 280)} {a}' for a in r.sample(['Str', 'Dex', 'Int'], r.randint(0, 2))]
            return [('Requires: ', .5), (', '.join(needs), 1)]
        if kind < .85: return [(r.choice(CLASSES), r.choice([.5, 1]))]
        if kind < .88: return [(r.choice(CLASSES) + ': ', .5), (f'Item Level {r.randint(1, 86)}', 1)]
        if kind < .94:  # numbers and signs without any words around them
            shapes = ['+#', '#%', '#', '(#-#)', '#/#', '+#%', '#,', '-#', '#-#', '#(#-#)%', '#:']
            return [(re.sub('#', lambda _: number(), ' '.join(r.choice(shapes) for _ in range(r.randint(2, 6)))), 1)]
        # and nonsense, so the network reads what is there and not what it expects
        nonsense = lambda: ''.join(r.choice('abcdefghijklmnopqrstuvwxyz') for _ in range(r.randint(2, 9)))
        return [(' '.join(r.choice([str.title, str.lower])(nonsense()) for _ in range(r.randint(1, 5))), 1)]


class Painter:
    def __init__(self, fonts, texts, scenes, seed):
        self.fonts, self.texts = Path(fonts), Texts(texts)
        self.scenes = [np.asarray(Image.open(file).convert('RGB')).max(2) for file in sorted(Path(scenes).glob('*.png'))]
        self.r, self.n = random.Random(seed), np.random.default_rng(seed)
        self.cache = {}

    def font(self, name, size):
        key = (name, round(size, 1))
        if key not in self.cache:
            self.cache[key] = ImageFont.truetype(str(self.fonts / f'Fontin-{name}-Hinted.ttf'), key[1], layout_engine=ImageFont.Layout.BASIC)
        return self.cache[key]

    def line(self):
        """Returns a picture and the text in it."""
        r = self.r
        pieces = self.texts.pick(r)
        style = r.random()
        # Story text is slanted, a few lines use the font with lower case letters.
        name, slant = ('SmallCaps', 0) if style < .86 else ('SmallCaps', r.uniform(.15, .25)) if style < .94 else ('Regular', 0)
        # Most people play at 1080 or 1440 rows, but anything from 720 to 2160 should work.
        zoom = r.choice([1, 1, 1, 4 / 3, 4 / 3, 2, r.uniform(.66, 2.1)])
        picture = self.draw(pieces, name, slant, zoom, SIZE * r.uniform(.96, 1.04))  # may shorten the pieces
        return picture, clean(''.join(text for text, _ in pieces))

    def draw(self, pieces, name, slant, zoom, size):
        r, over = self.r, 4
        font = self.font(name, size * zoom * over)
        left, base = r.uniform(3, 9), ABOVE + r.uniform(-1.3, 1.3)
        length = lambda: sum(font.getlength(text) for text, _ in pieces) / over / zoom
        while length() > WIDTH - 22:  # too long for a training picture: drop words from either end
            words = [(word + ' ', level) for text, level in pieces for word in text.split()]
            words = words[1:] if r.random() < .5 else words[:-1]
            pieces[:] = words[:-1] + [(words[-1][0].strip(), words[-1][1])]
        width = min(WIDTH, int(length() + left + r.uniform(4, 12)))
        w, h = int(np.ceil(width * zoom)), int(np.ceil(ROWS * zoom))

        # The text four times larger than needed, then averaged down: smooth edges at any position
        ink = Image.new('L', (w * over, h * over))
        pen = ImageDraw.Draw(ink)
        stroke = round(r.choice([0, 0, 0, 1]) * zoom)  # a quarter of a pixel wider on each side
        x, spans = left * zoom * over, []
        for text, level in pieces:
            fill = int(255 * level)
            pen.text((x, base * zoom * over), text, fill=fill, font=font, anchor='ls', stroke_width=stroke, stroke_fill=fill)
            for word in re.finditer(r'\S+', text):
                spans.append((x + font.getlength(text[:word.start()]), x + font.getlength(text[:word.end()]), level))
            x += font.getlength(text)
        if slant: ink = ink.transform(ink.size, Image.AFFINE, (1, slant, -slant * base * zoom * over, 0, 1, 0), Image.BILINEAR)
        a = np.asarray(ink.resize((w, h), Image.BOX), np.float32) / 255

        # The game draws bolder than a plain average does.
        weight = r.uniform(.25, 1.0)
        if len(pieces) == 1: a = pieces[0][1] * np.clip(a / pieces[0][1], 0, 1) ** weight
        else: a = np.where(a > .5, a ** weight, .5 * np.clip(a / .5, 0, 1) ** weight)

        if r.random() < .45 and spans: self.underline(a, spans, base, zoom, over)
        # What the lines above and below leave in the first and last rows
        for rows, chance in ((slice(0, max(1, int(r.uniform(.5, 2) * zoom))), .3), (slice(h - max(1, int(r.uniform(.5, 1.5) * zoom)), h), .12)):
            if r.random() < chance:
                start = r.randrange(w)
                columns = np.arange(start, min(w, start + r.randint(5, 200)))
                a[rows, columns[0]:columns[-1] + 1] = np.maximum(a[rows, columns[0]:columns[-1] + 1], ((columns // r.randint(2, 6)) % 2) * r.uniform(.3, 1))

        # Stand it on a dimmed piece of scenery, as tooltips are see-through.
        light = r.uniform(.45, 1)
        scene = self.scene(h, w) * r.choice([0, r.uniform(0, .12), r.uniform(.1, .32)]) / light
        a = scene * (1 - np.clip(a / max(level for _, level in pieces), 0, 1)) + a

        # Scale to the standard size the same way the app does.
        if zoom != 1: a = np.asarray(Image.fromarray(a.astype(np.float32), 'F').resize((width, ROWS), Image.BOX if zoom > 1 else Image.BILINEAR))
        a = a + self.n.normal(0, r.uniform(0, .02), a.shape)
        return normalise(np.clip(a * light, 0, 1) * 255)

    def underline(self, a, spans, base, zoom, over):
        """Dotted lines under words that have an explanation"""
        r = self.r
        first = r.randrange(len(spans))
        last = min(len(spans) - 1, first + r.randint(0, 3))
        y, thick = int(round((base + r.uniform(3, 5)) * zoom)), max(1, int(round(r.uniform(.8, 1.5) * zoom)))
        on, off = r.uniform(1.5, 5) * zoom, r.uniform(1.5, 4.5) * zoom
        columns = np.arange(a.shape[1])
        dots = (columns >= spans[first][0] / over) & (columns <= spans[last][1] / over) & (((columns + r.uniform(0, 9)) % (on + off)) < on)
        a[y:y + thick, dots] = np.maximum(a[y:y + thick, dots], spans[first][2] * r.uniform(.6, 1))

    def scene(self, h, w):
        source = self.r.choice(self.scenes)
        y, x = self.r.randrange(source.shape[0] - h), self.r.randrange(max(1, source.shape[1] - w))
        piece = source[y:y + h, x:x + w].astype(np.float32) / 255
        return np.pad(piece, ((0, 0), (0, w - piece.shape[1])), mode='edge')


if __name__ == '__main__':
    fonts, texts, scenes, out, count, seed = sys.argv[1:]
    painter, count, start = Painter(fonts, texts, scenes, int(seed)), int(count), time.time()
    pictures, answers = np.zeros((count, ROWS, WIDTH), np.uint8), np.zeros((count, LONGEST), np.uint8)
    lengths, widths = np.zeros(count, np.int32), np.zeros(count, np.int32)
    done = 0
    while done < count:
        picture, text = painter.line()
        if not 1 <= len(text) <= LONGEST or picture.shape[1] >= WIDTH: continue
        pictures[done, :, :picture.shape[1]] = picture
        answers[done, :len(text)] = [CHARS.index(c) + 1 for c in text]
        lengths[done], widths[done] = len(text), picture.shape[1]
        done += 1
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    np.savez(out, x=pictures, y=answers, n=lengths, w=widths)
    print(f'{out}: {count} lines in {time.time() - start:.0f} s')
