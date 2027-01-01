"""Synthetic Data Loader: a plastic office plant.

The only icon with no grain, hatching or wobble. Looking wrong beside the
others is the point, so keep it that way.
"""

from icongen.botany import *
from icongen.plate import Plate, polygon, rounded_rect
import numpy as np

GREEN = ('#5FD08A', '#1FA463', '#0C6B43')
POT = ('#FFFFFF', '#E9ECEC', '#B4BEC2')
CROWN = (512, 650)


def draw(size):
    p = Plate()
    for angles, length, width in (((-172, -8), 350, 72), ((-141, -39), 420, 80), ((-112, -68), 470, 80), ((-90,), 500, 78)):
        for a in angles:
            _leaf(p, a, length, width)
    _pot(p, polygon([(322, 680), (702, 680), (668, 968), (356, 968)]), 0.82)
    _pot(p, rounded_rect(296, 628, 728, 712, 20), 0.84)
    return p.fit(size, fill=0.92)


def _pot(p, m, edge):
    t = across(m)
    p.moulded(m, POT, np.where(t < 0.6, 0.2, np.where(t < edge, 0.5, 0.8)))


def _leaf(p, degrees, length, width):
    r = np.radians(degrees)
    d = np.array([np.cos(r), np.sin(r)])
    n = np.array([-d[1], d[0]])
    b = np.array(CROWN) + d * 60

    def at(s, k=0):
        return tuple(b + d * length * s + n * width * k)

    stalk = [(CROWN[0], CROWN[1] + 30), tuple(b), at(0.12)]
    p.moulded_stroke(stalk, 24, 20, '#14302A')
    p.moulded_stroke(stalk, 13, 10, GREEN[1])
    half = [(0.2, 0.62), (0.48, 1), (0.78, 0.74)]
    m = blob([at(0.02), *(at(*h) for h in half), at(1), *(at(s, -k) for s, k in half[::-1])])
    right = 1 if n[0] >= 0 else -1  # every leaf takes its light from the same side
    v = ((X - b[0]) * n[0] + (Y - b[1]) * n[1]) * right
    p.moulded(m, GREEN, np.where(v < 0, 0.2, 0.5) + np.where(v > width * 0.62, 0.3, 0))
    p.moulded_stroke([at(0.05), at(0.95)], 7, 5, '#0C5236')
    p.moulded_stroke([at(0.36, -right * 0.48), at(0.52, -right * 0.58), at(0.68, -right * 0.48)], 22, 16, '#FFFFFF')
