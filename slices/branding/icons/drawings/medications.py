"""Medications: a barrel cactus in flower, in the proportions of a pill bottle."""

from icongen.botany import *
from icongen.plate import S, Plate, bulge
import numpy as np

ORANGE = ('#FFB45E', '#E4681A', '#8A2C0C')
PETAL = WHITE
RIBS = 8


def draw(size):
    p = Plate()
    ground(p, 956, 300)
    right = [(624, 300), (628, 352), (694, 384), (728, 440), (728, 640), (726, 850), (694, 926), (604, 948)]
    body = blob([(1024 - x, y) for x, y in right] + [(512, 952)] + right[::-1])
    t = across(body)
    step = bulge(t) * RIBS
    rib = np.abs(step % 1 - 0.42) * 2
    tone = np.clip(round_tone(t) * 0.62 + rib**1.7 * 0.5 - 0.05, 0, 1)
    p.shape(body, ORANGE, tone, step * 62, gap=12, line=6.5, hatch_from=0.34)
    _spines(p, body)
    _lid(p, 316, 232, 190, 10)
    return p.fit(size)


def _spines(p, body):
    inside = body > 0.5
    rows = np.flatnonzero(inside.any(1)) / S
    top, bottom = int(rows[0]), int(rows[-1])
    for k in range(RIBS):
        turn = ((k + 0.42) / RIBS - 0.5) * np.pi
        squeeze = max(0.35, np.cos(turn))
        for y in range(top + 50, bottom - 40, 84):
            y += k % 2 * 40
            if y > bottom - 34:
                continue
            row = np.flatnonzero(inside[y * S]) / S
            x = row[0] + (row[-1] - row[0]) * (np.sin(turn) + 1) / 2
            for a in np.radians((-150, -100, -50, -10, 190)):
                p.stroke([(x, y), (x + 28 * np.cos(a) * squeeze, y + 25 * np.sin(a))], 4.5, 2, '#4A2410', 0.9)
            p.tint(ellipse(x, y, 8 * squeeze + 2, 8), '#FFF1CF', 0.95)


def _lid(p, y, w, h, petals):
    """A low ring of upright petals. Frothier petals made the whole thing look like a beer."""
    top = y - h * 0.86
    p.shape(ellipse(512, top, w * 0.97, w * 0.17), PETAL, 0.55, line=5)
    for a in np.linspace(0, 2 * np.pi, 22, endpoint=False):
        c, s = np.cos(a), np.sin(a)
        p.stroke([(512 + w * 0.25 * c, top + w * 0.05 * s), (512 + w * 0.92 * c, top + w * 0.155 * s)], 4, 3, '#7F837B', 0.7)
    p.shape(ellipse(512, top, w * 0.24, w * 0.05), ('#FFF6D8', '#E9D79A', '#A88B45'), 0.4, line=4)
    for k in sorted(range(petals), key=lambda k: -abs(k - (petals - 1) / 2)):
        a = ((k + 0.5) / petals - 0.5) * np.pi
        x, half = 512 + w * np.sin(a), max(20, w * np.pi / petals * np.cos(a) * 0.62)
        foot = y + w * 0.15 * np.cos(a)
        side = [(0.8, 0), (1, -0.5), (0.8, -0.86)]
        m = blob(
            [(x - half * i, foot + h * j) for i, j in side]
            + [(x, foot - h)]
            + [(x + half * i, foot + h * j) for i, j in side[::-1]]
            + [(x, foot + 12)]
        )
        tone = np.interp(np.sin(a), [-1, -0.4, 0.3, 1], [0.45, 0.05, 0.3, 0.85]) + puff(m, 40) * 0.25
        p.shape(m, PETAL, np.clip(tone, 0, 1), X, gap=12, line=5, hatch_from=0.35)
