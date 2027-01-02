"""Imaging (OHIF): a leaf skeleton, pale through dark tissue, as an X-ray of a leaf would show it."""

from icongen.botany import *
from icongen.plate import N, S, Plate, blur, erode
import numpy as np
from scipy.spatial import cKDTree

TISSUE = ('#6FA9A6', '#225A66', '#0A2632')
GLOW, VEIN = '#BFE3DE', '#F6FBF2'
RIBS = (790, 650, 506, 366)  # where each pair leaves the midrib; more than four a side was too dense


def draw(size):
    p = Plate()
    half = [(44, 92), (138, 176), (240, 300), (300, 450), (294, 610), (218, 752), (98, 858)]
    m = blob([(512, 22)] + [(512 + x, y) for x, y in half] + [(512, 905)] + [(512 - x, y) for x, y in half[::-1]])
    middle = np.hypot((X - 512) / 310, (Y - 490) / 440)
    p.shape(m, TISSUE, np.clip(1.02 - middle * 0.62 + (X - 512) / 1900, 0, 1), line=8)
    p.tint(blur(ellipse(500, 470, 190, 300), 60), '#8CC4C4', 0.20)

    inner = erode(m, 13)
    p.tint(np.clip((3.1 - _mesh()) * S / 2 + 0.25, 0, 1) * inner, '#CFE6DF', 0.5)
    p.tint(np.clip(erode(m, 9) - erode(m, 19), 0, 1), '#DDEFE6', 0.8)

    for k, y in enumerate(RIBS):
        for side in (-1, 1):
            foot = y - (62 if side > 0 else 0)
            row = np.flatnonzero(m[int(np.clip(foot - 120, 60, 880)) * S] > 0.5) / S
            w = (row[-1] - row[0]) / 2 * 0.86
            path = [(0, 0), (0.40, -46), (0.80, -120), (0.95, -200 + k * 8), (0.86, -262 + k * 20)]
            rib = tube([(512 + side * w * i, foot + j) for i, j in path], 27 - k * 1.6, 6) * inner
            p.tint(blur(rib, 7), GLOW, 0.5)
            p.tint(rib, VEIN, 1)
    midrib = tube([(516, 1000), (518, 900), (508, 520), (512, 40)], 36, 8)
    p.tint(blur(midrib * inner, 9), GLOW, 0.5)
    p.shape(midrib, ('#FFFFFF', '#EEF6E6', '#A9C3A8'), np.clip((X - 500) / 40, 0, 1) * 0.8, line=3.4, ink='#123A40')
    return p.fit(size, fill=0.95, rotate=30)


def _mesh():
    """Distance from the nearest wall between cells: a jittered grid, one cell round each point."""
    rng = np.random.default_rng(11)
    points = []
    for y in range(20, 930, 66):
        for x in range(170, 870, 70):
            points.append((x + y // 66 % 2 * 35 + rng.normal(0, 15), y + rng.normal(0, 15)))
    near, _ = cKDTree(points).query(np.stack([X.ravel(), Y.ravel()], 1), k=2, workers=-1)
    return (near[:, 1] - near[:, 0]).reshape(N, N).astype(np.float32)
