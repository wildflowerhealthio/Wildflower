"""Server Docs: a stem with a leaf per endpoint, coloured like the method tags in API docs."""

from icongen.botany import *
from icongen.plate import Plate

SKY = ('#A9D0E6', '#3F88B2', '#16486A')
CORAL = ('#FFA088', '#D2432C', '#74140E')
ROWS = ((160, 640, -22, LEAF), (385, 780, -12, SKY), (615, 590, -14, AMBER), (845, 710, -20, CORAL))


def draw(size):
    p = Plate()
    stem(p, [(170, 1010), (182, 700), (160, 400), (172, 24)], 66, 48)
    for y, length, rise, colours in ROWS:
        stem(p, [(176, y + 46), (226, y + 14), (290, y + 2)], 34, 30)
        leaf(p, (262, y + 4), (262 + length * 0.9, y + rise), 88, colours)
    return p.fit(size)
