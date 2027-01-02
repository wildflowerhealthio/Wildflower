"""Importer: a pitcher plant, with things from several places falling in."""

from icongen.botany import *
from icongen.plate import Plate
import numpy as np

PITCHER = ('#DCE8A0', '#94B654', '#3E5E20')
RIM = ('#F2A184', '#C8382C', '#62100F')
THROAT = ('#5A1512', '#2E0A0A', '#120303')


def draw(size):
    p = Plate()
    leaf(p, (470, 1005), (186, 770), 54, LEAF, -16)
    leaf(p, (554, 1005), (838, 770), 54, DEEP_LEAF, 16)

    half = [(262, 480), (250, 560), (226, 650), (174, 780), (108, 900), (62, 985)]
    m = blob([(512 - x, y) for x, y in half] + [(512, 1008)] + [(512 + x, y) for x, y in half[::-1]])
    ribs = (X - 512) / np.maximum(0.45, 1 - ((Y - 680) / 520) ** 2)
    p.shape(m, PITCHER, np.clip(round_tone(across(m)) * 0.7 + puff(m, 150) * 0.3, 0, 1), ribs, gap=15, line=7.5, hatch_from=0.36)
    for k in (-0.7, -0.35, 0, 0.35, 0.7):
        p.stroke([(512 + k * 225, 580), (512 + k * 137.5, 765), (512 + k * 50, 950)], 9, 3.5, '#A8202A', 0.72)

    cy, rx, ry = 476, 284, 102
    around = np.arctan2((Y - cy) * rx / ry, X - 512) * rx * 0.9
    p.shape(ellipse(512, cy, rx, ry), RIM, np.clip(0.25 + (X - 512 + rx) / (2 * rx) * 0.55, 0, 1), around, gap=15, line=6.5, hatch_from=0.2)
    p.shape(ellipse(512, cy + ry * 0.04, rx * 0.83, ry * 0.711), THROAT, 0.6, line=4.5)

    m = blob([(512, 236), (570, 318), (584, 402), (552, 476), (512, 504), (472, 476), (440, 402), (454, 318)])
    p.shape(m, ('#FFD27A', '#E59A2A', '#8F5208'), np.clip(puff(m) * 0.9, 0, 1), Y + np.abs(X - 512) * 0.8, gap=13, line=7)
    p.stroke([(512, 266), (512, 476)], 7, 3, '#FFF1C4', 0.8)
    for x, y, tilt, colours in ((306, 240, 62, PINK), (724, 250, 122, BLUE), (560, 112, 84, RED)):
        bead(p, x, y, 96, 62, colours, tilt, line=7.5, gap=12)
    return p.fit(size, fill=0.95)
