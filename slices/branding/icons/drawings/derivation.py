"""Derivation: a mangrove, whose many roots join into one trunk."""

from icongen.botany import *
from icongen.plate import WAVER, Plate, blur
import numpy as np

BARK = ('#DDB07C', '#94603A', '#432515')
WATER = ('#BFDDE2', '#6FA5B2', '#2B5866')
ROOTS = ((70, 948, 690), (196, 950, 712), (322, 950, 745), (954, 948, 690), (828, 950, 712), (702, 950, 745))
FORKS = (
    [(196, 770), (150, 850), (136, 950)],
    [(832, 770), (880, 850), (890, 950)],
    [(372, 830), (420, 880), (434, 950)],
    [(654, 830), (604, 880), (592, 950)],
)
CROWN = (
    (268, 262, 142, 88, DEEP_LEAF), (756, 262, 142, 88, DEEP_LEAF), (512, 276, 160, 84, DEEP_LEAF),
    (386, 186, 146, 94, LEAF), (642, 186, 146, 94, LEAF), (512, 118, 140, 86, LEAF),
    (340, 300, 110, 60, LEAF), (690, 300, 110, 60, LEAF),
)  # fmt: skip


def draw(size):
    p = Plate()
    parts = [_root(*r) for r in ROOTS] + [tube(f, 26, 20) for f in FORKS]
    parts += [
        tube([(512, 700), (506, 830), (516, 952)], 56, 34),
        blob(
            [
                (462, 240), (458, 420), (446, 560), (410, 660), (330, 745), (420, 730), (512, 770),
                (604, 730), (694, 745), (614, 660), (578, 560), (566, 420), (562, 240),
            ]
        ),
        tube([(500, 430), (420, 350), (330, 290)], 44, 30),
        tube([(524, 400), (610, 330), (700, 280)], 44, 30),
    ]  # fmt: skip
    # Blurring the union and cutting it at half rounds every joint, so the tree is one form.
    tree = np.clip((blur(np.max(parts, axis=0), 8) - 0.5) * 7 + 0.5, 0, 1) * (Y < 950)
    tone = np.clip(puff(tree, 42) * 0.85 + 0.1 * np.clip((X - 512) / 400, 0, 1) + 0.05, 0, 1)
    ground(p, 948, 470, WATER)
    grain = np.where(Y < 660, X + WAVER * 4, np.hypot((X - 512) * 0.8, Y - 1240))
    p.shape(tree, BARK, tone, grain, gap=12, line=6, hatch_from=0.34)
    for x, y, rx, ry, colours in CROWN:
        m = scalloped(x, y, rx, ry, points=20, depth=0.07)
        p.shape(m, colours, np.clip(puff(m) * 0.95, 0, 1), X + Y * 0.8, gap=12, line=5)
    return p.fit(size)


def _root(x, y, start):
    side, dx = np.sign(x - 512), x - 512
    return tube(
        [
            (512 + side * 14, start - 70), (512 + dx * 0.22, start), (512 + dx * 0.62, start + (y - start) * 0.30),
            (512 + dx * 0.92, start + (y - start) * 0.66), (x, y),
        ], 50, 30,
    )  # fmt: skip
