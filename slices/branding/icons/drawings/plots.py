"""Plots: cattails at four heights, standing like a bar chart."""

from icongen.botany import *
from icongen.plate import Plate, rounded_rect

BROWN = ('#D79A5E', '#8A4A22', '#3B1B0D')
BARS = ((210, 640, 200), (400, 500, 330), (600, 580, 250), (795, 250, 560))  # x, top, height


def draw(size):
    p = Plate()
    leaf(p, (150, 985), (60, 560), 20, DEEP_LEAF, 14, vein=False)
    leaf(p, (900, 985), (965, 420), 22, LEAF, -14, vein=False)
    leaf(p, (560, 985), (470, 640), 16, DEEP_LEAF, 10, vein=False)
    for x, top, height in BARS:
        stem(p, [(x, 1000), (x + 2, 900), (x, top - 90)], 19, 11)
        m = rounded_rect(x - 76, top, x + 76, top + height, 68)
        p.shape(m, BROWN, round_tone(across(m)), X, gap=10, hatch_from=0.12, line=5)
    bank = [(70, 985), (300, 962), (512, 970), (760, 960), (965, 985), (960, 1008), (70, 1008)]
    p.shape(blob(bank), ('#C9B27C', '#8C6C3C', '#4A3416'), 0.55, Y, gap=9)
    return p.fit(size, fill=0.9)
