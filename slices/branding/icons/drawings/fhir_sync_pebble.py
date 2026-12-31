"""FHIR Sync for Pebble: a square bloom with strap leaves, and berries where the watch has buttons."""

from icongen.botany import *
from icongen.plate import Plate, rounded_rect
import numpy as np

SEPAL_BACK = ('#7DB56A', '#2F7440', '#0E3319')
SEPAL = ('#A6CF74', '#4F9040', '#1B4A20')
FACE = ('#FFFDF0', '#FAEFD2', '#C9AE78')
BUTTONS = ((-1, 416), (1, 416), (1, 512), (1, 608))  # back at upper left; up, select, down on the right


def draw(size):
    p = Plate()
    for side in (-1, 1):
        _strap(p, side)
    for side, y in BUTTONS:
        m = ellipse(512 + side * 244, y, 30, 25)
        p.shape(m, ('#FF8A6B', '#D9291A', '#7A0E0A'), puff(m), Y, gap=9, line=5.5)
    around = np.arctan2(Y - 512, X - 512) * 260
    for reach, turn, colours, rx in ((190, 9, SEPAL_BACK, 40), (176, 0, SEPAL, 42)):
        for k in range(20):
            m = ellipse(*_squarish(reach, k * 18 + turn, 4.5), rx, 37, k * 18 + turn)
            p.shape(m, colours, np.clip(puff(m) * 0.75 + 0.05, 0, 1), around, gap=13, line=4.4)
    m = rounded_rect(336, 336, 688, 688, 118)
    r = np.hypot(X - 512, Y - 512)
    p.shape(m, FACE, np.clip(r / 480 + (X + Y - 1024) / 1700, 0, 1), r, gap=13, line=6, hatch_from=0.5)
    for hour in range(12):
        quarter = hour % 3 == 0
        z = 21 if quarter else 12
        m = ellipse(*_squarish(130, hour * 30 - 90, 5), z, z)
        colours = ('#F59BC0', '#CC3F7C', '#661038') if quarter else ('#F3B0CB', '#D8659A', '#7A2350')
        p.shape(m, colours, puff(m), line=4)
    return p.crop(size, half=342)


def _squarish(r, degrees, power):
    """A point on a rounded square: the higher the power, the squarer."""
    a = np.radians(degrees)
    c, s = np.cos(a), np.sin(a)
    r = r / (abs(c) ** power + abs(s) ** power) ** (1 / power)
    return 512 + r * c, 512 + r * s


def _strap(p, side):
    half = [(72, 120), (76, 240), (68, 360), (44, 450)]
    m = blob(
        [(512 - x, 512 + side * y) for x, y in half]
        + [(512, 512 + side * 505)]
        + [(512 + x, 512 + side * y) for x, y in half[::-1]]
    )
    p.shape(m, LEAF, round_tone(across(m)) * 0.8, Y + side * np.abs(X - 512) * 0.9, gap=13, line=5.5, hatch_from=0.22)
    p.stroke([(512, 512 + side * y) for y in (150, 330, 480)], 8, 3, '#E4EDB0', 0.85)
