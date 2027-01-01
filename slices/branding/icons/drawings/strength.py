"""Strength: a dumbbell loaded with slices of log."""

from icongen.botany import *
from icongen.plate import MOTTLE, WAVER, Plate, polygon
import numpy as np

BARK = ('#B78D62', '#6E4A2C', '#2B1A0E')
END_GRAIN = ('#F6DDAE', '#DDB377', '#9A6B34')


def draw(size):
    p = Plate()
    # Left to right, so each slice's cut face covers the bar before it and the bar leaves its middle.
    _bar(p, 40, 150)
    _slice(p, 165, 28, 165)
    _slice(p, 278, 36, 250)
    _bar(p, 312, 700)
    _slice(p, 700, 36, 250)
    _slice(p, 818, 28, 165)
    _bar(p, 846, 985)
    return p.fit(size, fill=0.94, rotate=20)


def _bar(p, x0, x1):
    m = tube([(x0, 512), (x1, 512)], 58)
    p.shape(m, WOOD, round_tone(across(m, 'h')), Y + WAVER * 4, gap=11, line=5.5)


def _slice(p, x, half, r):
    rx = r * 0.27
    side = polygon([(x - half, 512 - r), (x + half, 512 - r), (x + half, 512 + r), (x - half, 512 + r)])
    m = np.max([ellipse(x - half, 512, rx, r), ellipse(x + half, 512, rx, r), side], axis=0)
    rough = X * 0.35 + Y * 0.1 + WAVER * 5 + MOTTLE * 2
    p.shape(m, BARK, np.clip(round_tone(across(m, 'h')) + 0.05, 0, 1), rough, gap=9, line=6.5, hatch_from=0.1)
    p.shape(ellipse(x + half, 512, rx, r), END_GRAIN, np.clip((Y - 300) / 700, 0, 0.7), line=5)
    a = np.linspace(0, 2 * np.pi, 60)[::5]
    for k in (0.8, 0.6, 0.41, 0.24):
        ring = np.stack([x + half + rx * k * np.cos(a) + 2, 512 + r * k * np.sin(a)], 1)
        p.stroke(ring, 4.5, 4.5, '#8A5A2A', 0.85)
