"""App Catalog: a seed tray of different flowers, with a plus made of leaves in the last space."""

from icongen.botany import *
from icongen.plate import Plate, rounded_rect
import numpy as np

CLAY = ('#D98C62', '#A9552E', '#54220E')
EARTH = ('#7A5A3E', '#4A3222', '#22140B')
A, B = 290, 734  # the centres of the cells


def draw(size):
    p = Plate()
    p.shape(rounded_rect(40, 40, 984, 984, 76), CLAY, np.clip((X + Y - 200) / 1900, 0, 0.95), X + Y, gap=13, line=9)
    for y in (A, B):
        for x in (A, B):
            m = rounded_rect(x - 198, y - 198, x + 198, y + 198, 48)
            tone = np.clip(0.35 + (Y - y) / 1000 + (X - x) / 1300, 0, 1)
            p.shape(m, EARTH, tone, X * 0.4 + Y, gap=13, line=7)
    flower(p, A, A, 190, 5, PINK, width=0.86, turn=-90, line=7)
    flower(p, B, A, 192, 8, BLUE, width=0.56, turn=22, line=7)
    flower(p, A, B, 190, 6, ('#FFCF7E', '#F09A2A', '#9A4A0C'), SEED_HEAD, width=0.78, turn=30, line=7)
    for a in (0, 90, 180, 270):
        leaf(p, polar(B, B, 8, a), polar(B, B, 184, a), 56, PALE_LEAF, vein=False)
        p.stroke([polar(B, B, 20, a), polar(B, B, 160, a)], 7, 3, '#F2FACB', 0.8)
    return p.fit(size, fill=0.94)
