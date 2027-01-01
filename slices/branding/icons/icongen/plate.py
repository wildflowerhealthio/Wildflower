"""The renderer: shapes in, a hand-inked, hatched, watercoloured plate out.

Everything is measured in *units*: the drawing area is 1024 x 1024 units with
the origin at the top left, whatever resolution is rendered. ``S`` is how many
pixels a unit gets. It is 2, so a 1024 px original is drawn at 2048 px and
scaled down.

A *mask* is a float array, 0 outside a shape and 1 inside. A *field* is a float
array the same size: tone (0 light, 1 dark) or the coordinate hatching follows.
"""

import cv2
import numpy as np
from PIL import Image

from . import CREAM

U = 1024
S = 2
N = U * S
INK = '#23302A'

Y, X = np.mgrid[0:N, 0:N].astype(np.float32) / S


def _noise(sigma, seed):
    """Unit-variance smooth noise. Made at 1 px per unit so S never changes a drawing."""
    grain = np.random.default_rng(seed).standard_normal((U, U)).astype(np.float32)
    grain = cv2.GaussianBlur(grain, (0, 0), sigma)
    return cv2.resize(grain / grain.std(), (N, N), interpolation=cv2.INTER_CUBIC)


WOBBLE_X, WOBBLE_Y = _noise(28, 1) * 2.1, _noise(28, 2) * 2.1
GRAIN, MOTTLE, BLOTCH, WAVER = _noise(1.15, 3), _noise(7, 4), _noise(40, 5), _noise(16, 6)


def rgb(colour):
    return np.array([int(colour[i : i + 2], 16) for i in (1, 3, 5)], np.float32)


def blur(field, sigma):
    return cv2.GaussianBlur(field.astype(np.float32), (0, 0), sigma * S)


def erode(mask, width):
    k = max(1, round(width * S)) | 1
    return cv2.erode(mask.astype(np.float32), np.ones((k, k)))


def distance(inside):
    return cv2.distanceTransform(inside.astype(np.uint8), cv2.DIST_L2, 5) / S


def _slope(field):
    gx = cv2.Sobel(field, cv2.CV_32F, 1, 0, ksize=3) / 8 * S
    gy = cv2.Sobel(field, cv2.CV_32F, 0, 1, ksize=3) / 8 * S
    return gx, gy


# --- outlines ---------------------------------------------------------------


def curve(points, closed=True, steps=24):
    """A smooth (Catmull-Rom) line through every point."""
    p = np.array(points, float)
    n = len(p)
    at = (lambda k: p[k % n]) if closed else (lambda k: p[min(max(k, 0), n - 1)])
    out = []
    for i in range(n if closed else n - 1):
        a, b, c, d = at(i - 1), at(i), at(i + 1), at(i + 2)
        for t in np.linspace(0, 1, steps, endpoint=False):
            out.append(
                0.5
                * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t**2 + (3 * b - a - 3 * c + d) * t**3)
            )
    if not closed:
        out.append(p[-1])
    return np.array(out)


def polygon(points):
    m = np.zeros((N, N), np.uint8)
    cv2.fillPoly(m, [np.round(np.array(points) * S * 16).astype(np.int32)], 255, cv2.LINE_AA, 4)
    return m.astype(np.float32) / 255


def blob(points):
    return polygon(curve(points))


def ellipse(cx, cy, rx, ry, degrees=0):
    t, r = np.linspace(0, 2 * np.pi, 120), np.radians(degrees)
    x, y = rx * np.cos(t), ry * np.sin(t)
    return polygon(np.stack([cx + x * np.cos(r) - y * np.sin(r), cy + x * np.sin(r) + y * np.cos(r)], 1))


def rounded_rect(x0, y0, x1, y1, r):
    out = []
    corners = ((x1 - r, y0 + r, -90), (x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90), (x0 + r, y0 + r, 180))
    for cx, cy, start in corners:
        for t in np.radians(np.linspace(start, start + 90, 14)):
            out.append((cx + r * np.cos(t), cy + r * np.sin(t)))
    return polygon(out)


def tube(points, w0, w1=None, smooth=True):
    """A line with width, tapering from w0 to w1."""
    q = curve(points, closed=False) if smooth else np.array(points, float)
    w1 = w0 if w1 is None else w1
    d = np.gradient(q, axis=0)
    d /= np.linalg.norm(d, axis=1)[:, None] + 1e-6
    side = np.stack([-d[:, 1], d[:, 0]], 1) * np.linspace(w0, w1, len(q))[:, None] / 2
    return polygon(np.vstack([q + side, (q - side)[::-1]]))


# --- tone -------------------------------------------------------------------


def across(mask, axis='v'):
    """0 at one side of a shape, 1 at the other. 'v' for an upright shape, 'h' for one lying down."""
    m = mask > 0.5 if axis == 'v' else (mask > 0.5).T
    left = np.argmax(m, 1) / S
    right = (N - 1 - np.argmax(m[:, ::-1], 1)) / S
    t = np.clip((X - left[:, None]) / np.maximum(right - left, 1)[:, None], 0, 1)
    return t if axis == 'v' else t.T


def round_tone(t):
    """Tone across a cylinder lit from the upper left, with a little bounce light at the far edge."""
    stops, tones = [0, 0.06, 0.28, 0.5, 0.82, 0.94, 1], [0.62, 0.45, 0.08, 0.3, 0.88, 0.95, 0.72]
    return np.interp(t, stops, tones).astype(np.float32)


def bulge(t):
    """Turns `across` into even steps round a cylinder: 0 to 1, bunching at the edges."""
    return np.arcsin(np.clip(2 * t - 1, -1, 1)) / np.pi + 0.5


def puff(mask, radius=None):
    """Tone of a shape inflated like a cushion. `radius` is how far in from the edge it curves."""
    w = _window(mask, reach=48)  # room for the blur below
    dt = distance(mask[w] > 0.5)
    r = radius or dt.max()
    height = r * np.sqrt(np.clip(1 - (1 - np.clip(dt / r, 0, 1)) ** 2, 0, 1))
    height = blur(height, max(2, r * 0.07))
    gx, gy = _slope(height)
    light = (gx * 0.5 + gy * 0.62 + 0.6) / np.sqrt(1 + gx**2 + gy**2)
    tone = np.full((N, N), 0.39, np.float32)
    tone[w] = np.clip(1.02 - light * 1.05, 0, 1)
    return tone


# --- the plate --------------------------------------------------------------


REACH = 26  # units a wobbled, outlined shape can spread past its mask


def _window(mask, reach=REACH):
    """The part of the plate a mask can touch, as slices, or None if it is empty."""
    rows, cols = np.flatnonzero(mask.any(1)), np.flatnonzero(mask.any(0))
    if not len(rows):
        return None
    pad = reach * S
    return tuple(slice(max(0, a[0] - pad), min(N, a[-1] + pad + 1)) for a in (rows, cols))


class Plate:
    def __init__(self):
        self.colour = np.zeros((N, N, 3), np.float32) + np.array(CREAM, np.float32)
        self.alpha = np.zeros((N, N), np.float32)

    def _wobble(self, field, w):
        map_x, map_y = (X[w] + WOBBLE_X[w]) * S, (Y[w] + WOBBLE_Y[w]) * S
        return cv2.remap(field.astype(np.float32), map_x, map_y, cv2.INTER_LINEAR)

    def _lay(self, w, colour, amount):
        """Paint `colour` (one colour or an image) over window `w`."""
        a = np.clip(amount, 0, 1).astype(np.float32)[..., None]
        self.colour[w] = self.colour[w] * (1 - a) + colour * a
        self.alpha[w] = np.maximum(self.alpha[w], a[..., 0])

    def shape(self, mask, colours, tone, hatch=None, gap=9, line=4.2, hatch_from=0.3, hatch_weight=1.0, ink=INK):
        """One inked, painted form.

        colours: (light, mid, dark). hatch: a field whose level lines become the
        engraving, `gap` units apart, starting where the tone passes
        `hatch_from`. line: outline weight.
        """
        w = _window(mask)
        if w is None:
            return
        light, mid, dark = (rgb(c) for c in colours)
        ink = rgb(ink)
        grain, mottle, waver = GRAIN[w], MOTTLE[w], WAVER[w]
        m = self._wobble(mask, w)
        tone = np.full_like(m, tone) if np.isscalar(tone) else self._wobble(tone, w)
        tone = np.clip(tone + BLOTCH[w] * 0.045 + mottle * 0.03, 0, 1)
        inside, outside = distance(m > 0.5), distance(m <= 0.5)

        # Wash: blend the three colours, let pigment pool at the edge, and sit the
        # colour slightly off the line, as the old presses did.
        k = tone[..., None]
        wash = np.where(k < 0.5, light + (mid - light) * k * 2, mid + (dark - mid) * (k * 2 - 1))
        wash = wash * (1 + 0.022 * grain[..., None])
        pool = np.exp(-inside / 7)[..., None] * 0.2
        wash = wash * (1 - pool) + dark * pool
        slip = cv2.warpAffine(m, np.float32([[1, 0, 1.8 * S], [0, 1, 1.4 * S]]), m.shape[::-1])
        near = cv2.dilate(m, np.ones((4 * S + 1, 4 * S + 1))) > 0.3
        self._lay(w, wash, np.maximum(slip * 0.97 * near, m * 0.35))

        # Stipple: more specks where it is darker.
        shadow = dark * 0.55 + ink * 0.45
        specks = grain > np.interp(tone, [0, 0.3, 0.65, 1], [4, 2.4, 1.05, 0.35])
        self._lay(w, shadow, blur(specks, 0.7) * 0.62 * m)

        if hatch is not None:
            phase = self._wobble(hatch, w) / gap + waver * 0.10
            offset = np.abs(phase % 1 - 0.5) * gap
            steep = np.clip(np.hypot(*_slope(hatch[w].astype(np.float32))), 0.25, 4)
            width = np.clip((tone - hatch_from + mottle * 0.05) * 4.2 * hatch_weight, 0, 3)
            lines = np.clip((width - offset / steep) * S + 0.4, 0, 1) * np.clip((tone - hatch_from) * 5, 0, 1)
            self._lay(w, shadow, lines * m * 0.8)

        weight = line * (0.62 + 0.2 * np.clip(waver, -1.5, 1.5) + 0.35 * tone) / 2 * 1.15
        edge = np.where(m > 0.5, inside, outside) - 0.5 / S
        self._lay(w, ink, np.clip((weight - edge) * S + 0.6, 0, 1) * 0.93)

    def stroke(self, points, w0, w1=None, colour=INK, amount=0.92):
        self.tint(tube(points, w0, w1), colour, amount)

    def tint(self, mask, colour, amount):
        """Flat colour with no outline: veins, print, glows."""
        if (w := _window(mask)) is not None:
            self._lay(w, rgb(colour), self._wobble(mask, w) * amount)

    # --- plastic: the one icon that must not look hand-made ---

    def moulded(self, mask, colours, tone, line=7, ink='#14302A'):
        """Three hard bands of colour and an even outline: no wobble, grain or hatching."""
        w = _window(mask)
        light, mid, dark = (rgb(c) for c in colours)
        m, t = mask[w], tone[w][..., None]
        self._lay(w, blur(np.where(t < 0.34, light, np.where(t < 0.68, mid, dark)), 1.5), m)
        edge = np.where(m > 0.5, distance(m > 0.5), distance(m <= 0.5)) - 0.5 / S
        self._lay(w, rgb(ink), np.clip((line / 2 - edge) * S + 0.6, 0, 1))

    def moulded_stroke(self, points, w0, w1, colour):
        mask = tube(points, w0, w1)
        w = _window(mask)
        self._lay(w, rgb(colour), mask[w])

    # --- framing ---

    def _rgba(self):
        pixels = np.dstack([self.colour, self.alpha * 255]).clip(0, 255).astype(np.uint8)
        return Image.fromarray(pixels)

    def fit(self, size, fill=0.93, rotate=0):
        """The whole drawing, centred on cream, its longer side `fill` of the square."""
        art = self._rgba()
        if rotate:
            art = art.rotate(rotate, expand=True, resample=Image.BICUBIC)
        art = art.crop(art.getchannel('A').point(lambda v: 255 * (v > 20)).getbbox())
        k = size * fill / max(art.size)
        art = art.resize((round(art.width * k), round(art.height * k)), Image.LANCZOS)
        out = Image.new('RGB', (size, size), CREAM)
        out.paste(art, ((size - art.width) // 2, (size - art.height) // 2), art)
        return out

    def crop(self, size, half):
        """The square reaching `half` units from the centre: for art that runs off the edges."""
        out = Image.new('RGBA', (N, N), CREAM + (255,))
        out.alpha_composite(self._rgba())
        box = [round((U / 2 + d * half) * S) for d in (-1, -1, 1, 1)]
        return out.convert('RGB').crop(box).resize((size, size), Image.LANCZOS)
