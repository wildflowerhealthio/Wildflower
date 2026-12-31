"""Parts the drawings share, and the colours they come in."""

import numpy as np

from .plate import INK, X, Y, across, blob, ellipse, puff, round_tone, tube

# (light, mid, dark)
LEAF = ('#B9D873', '#5E9A35', '#1F4A1C')
DEEP_LEAF = ('#8CC07A', '#3A7D3F', '#12381F')
PALE_LEAF = ('#D6EE94', '#86C04A', '#2F6420')
STEM = ('#B5CF7A', '#6B9440', '#2C4E1E')
WOOD = ('#D9A873', '#8F5A30', '#3F2110')
SOIL = ('#C9A877', '#8A6540', '#46301C')
WHITE = ('#FFFFFF', '#F4F0E6', '#A9AAA0')
YELLOW = ('#FFE27A', '#E5AE2B', '#8C5E10')
AMBER = ('#FFD07A', '#E8952A', '#8E4A0A')
RED = ('#FF9A7C', '#D43A22', '#7A130C')
PINK = ('#F9B4CC', '#D6457F', '#741440')
BLUE = ('#A9C6EC', '#3F6DBE', '#152A66')
SEED_HEAD = ('#8A5A3A', '#4A2A18', '#1E0F08')


def polar(cx, cy, r, degrees):
    a = np.radians(degrees)
    return cx + r * np.cos(a), cy + r * np.sin(a)


def leaf(p, base, tip, width, colours=LEAF, bend=0, vein=True):
    """A leaf from base to tip. `width` is half its breadth; `bend` bows it sideways."""
    b, t = np.array(base, float), np.array(tip, float)
    d = t - b
    length = np.linalg.norm(d)
    d /= length
    n = np.array([-d[1], d[0]])

    def at(s, k):
        return b + d * length * s + n * (width * k + bend * np.sin(np.pi * s))

    half = [(0.18, 0.62), (0.42, 1), (0.7, 0.72)]
    m = blob([at(0, 0), *(at(*h) for h in half), at(1, 0), *(at(s, -k) for s, k in reversed(half))])
    v = (X - b[0]) * n[0] + (Y - b[1]) * n[1]
    u = (X - b[0]) * d[0] + (Y - b[1]) * d[1]
    v = v - bend * np.sin(np.pi * np.clip(u / length, 0, 1))
    tone = np.clip(puff(m, width * 1.1) * 0.75 + np.where(v > 0, 0.2, 0), 0, 1)
    p.shape(m, colours, tone, u - np.abs(v) * 0.9, gap=13, hatch_from=0.22)
    if vein:
        p.stroke([at(0.03, 0), at(0.5, 0), at(0.93, 0)], 6, 2.5, '#E4EDB0', 0.8)


def stem(p, points, w0, w1=None, colours=STEM):
    m = tube(points, w0, w1)
    p.shape(m, colours, np.clip(puff(m) * 0.95, 0, 1), X * 0.9 + Y * 0.3, gap=9)


def flower(p, cx, cy, r, petals, colours, centre=YELLOW, width=0.62, turn=0, line=5):
    """An open flower seen from above."""
    for k in range(petals):
        a = k * 360 / petals + turn
        m = ellipse(*polar(cx, cy, r * 0.58, a), r * 0.44, r * width * 0.52, a)
        tone = np.clip(puff(m) * 0.8 + 0.05, 0, 1)
        p.shape(m, colours, tone, np.arctan2(Y - cy, X - cx) * r * 1.1, gap=11, line=line)
    m = ellipse(cx, cy, r * 0.27, r * 0.27)
    p.shape(m, centre, puff(m), X + Y, gap=9, line=line * 0.9)


def bead(p, x, y, rx, ry, colours, degrees=0, line=6, gap=11):
    """A berry, seed or bud."""
    m = ellipse(x, y, rx, ry, degrees)
    p.shape(m, colours, puff(m), X + Y, gap=gap, line=line)


def ground(p, y=950, half_width=400, colours=SOIL, line=5):
    w = half_width
    m = blob(
        [
            (512 - w, y + 8), (512 - w * 0.5, y - 14), (512, y - 6), (512 + w * 0.5, y - 16),
            (512 + w, y + 8), (512 + w * 0.9, y + 36), (512, y + 44), (512 - w * 0.9, y + 36),
        ]
    )  # fmt: skip
    p.shape(m, colours, 0.45, Y, gap=9, line=line)


def scalloped(cx, cy, rx, ry, points=18, depth=0.08):
    """A clump of foliage: an oval with a bumpy edge."""
    t = np.linspace(0, 2 * np.pi, points, endpoint=False)
    k = np.arange(points) % 2
    return blob(np.stack([cx + rx * np.cos(t) * (1 + depth * k), cy + ry * np.sin(t) * (1 + depth * 1.25 * k)], 1))


__all__ = [n for n in dir() if not n.startswith('_')]
