"""Assistant: a lily pad for a speech bubble, with three white flowers for the dots."""

from icongen.botany import *
from icongen.plate import Plate, curve, polygon
import numpy as np

PAD = ('#BFE08A', '#5FA548', '#1B5530')
PETAL = ('#FFFFFF', '#FBF7EC', '#CFC9B8')
CX, CY = 520, 440


def draw(size):
    p = Plate()
    a = np.radians(np.linspace(118, 462, 40))
    edge = np.stack([CX + 400 * np.cos(a) * (1 + 0.012 * np.sin(9 * a)), CY + 305 * np.sin(a) * (1 + 0.012 * np.sin(7 * a))], 1)
    pad = polygon(np.vstack([curve(edge, closed=False), [[CX - 40, CY + 120]]]))
    tail = blob([(CX - 300, CY + 190), (CX - 215, CY + 330), (CX - 290, CY + 470), (CX - 110, CY + 380), (CX - 60, CY + 270)])
    join = blob([(CX - 230, CY + 60), (CX + 60, CY + 80), (CX + 60, CY + 240), (CX - 120, CY + 290), (CX - 240, CY + 250)])
    m = np.max([pad, ellipse(CX, CY, 330, 240), tail, join], axis=0)

    dx, dy = (X - CX) / 400, (Y - CY) / 305
    tone = np.clip(0.12 + 0.5 * np.hypot(dx, dy) + 0.154 * (dx + dy), 0, 1)
    p.shape(m, PAD, tone, np.arctan2(dy, dx) * 150, gap=17, line=7, hatch_from=0.36)
    for a in np.linspace(0, 2 * np.pi, 15, endpoint=False) + 0.2:
        vein = [(60, 45, a), (230, 175, a + 0.03), (360, 272, a)]
        p.stroke([(CX + i * np.cos(b), CY + j * np.sin(b)) for i, j, b in vein], 6, 2.5, '#DCEDB0', 0.75)

    for x in (CX - 226, CX, CX + 226):
        for k in range(6):
            q = ellipse(*polar(x, CY, 56, k * 60 + 30), 54, 40, k * 60 + 30)
            p.shape(q, PETAL, puff(q) * 0.55, line=4)
        q = ellipse(x, CY, 30, 30)
        p.shape(q, ('#FFFDF0', '#FBF0C8', '#D9C68A'), puff(q) * 0.6, line=3.4)
    return p.fit(size, fill=0.9)
