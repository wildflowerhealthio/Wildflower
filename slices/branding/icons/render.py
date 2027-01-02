#!/usr/bin/env python3
"""Draw the app icons, and scale them for each place that shows one.

    python3 render.py                 draw every original, then every size
    python3 render.py plots strength  the same, for the icons named
    python3 render.py --sizes         only rescale the originals already here
    python3 render.py --sheet         also redraw contact-sheet.png
    python3 render.py --sizes --copy 256 <folder>
                                      also copy that size to where a site ships it
"""

import argparse
import importlib
import shutil
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

from icongen import CREAM

HERE = Path(__file__).parent
ORIGINALS, SIZED = HERE / 'originals', HERE / 'sized'
ORIGINAL = 1024

# File names follow the product: its folder under apps/, and its origin.
ICONS = (
    'medications', 'plots', 'assistant', 'derivation', 'fhir-sync-pebble', 'strength',
    'importer', 'synthetic-data', 'ohif-viewer', 'app-catalog', 'server-docs',
)  # fmt: skip

SIZES = {
    512: 'web manifest',
    256: 'catalog iconUrl',
    192: 'web manifest, Android home screen',
    180: 'apple-touch-icon',
    128: 'page header, large favicon',
    48: 'favicon.ico, small lists',
    32: 'browser tab',
}


def draw(name):
    drawing = importlib.import_module('drawings.' + name.replace('-', '_'))
    ORIGINALS.mkdir(exist_ok=True)
    drawing.draw(ORIGINAL).save(ORIGINALS / f'{name}.png', optimize=True)


def small_png(image):
    """At most 256 colours, dithered: a quarter of the bytes. The ground stays exactly cream."""
    out = image.quantize(256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG)
    palette = np.array(out.getpalette()[: 256 * 3]).reshape(-1, 3)
    palette[np.abs(palette - CREAM).sum(1).argmin()] = CREAM
    out.putpalette(palette.astype(np.uint8).tobytes())
    return out


def size(name):
    original = Image.open(ORIGINALS / f'{name}.png').convert('RGB')
    for px in SIZES:
        folder = SIZED / str(px)
        folder.mkdir(parents=True, exist_ok=True)
        scaled = original.resize((px, px), Image.LANCZOS)
        (small_png(scaled) if px >= 128 else scaled).save(folder / f'{name}.png', optimize=True)


def sheet():
    """Every icon at 128 and 48 px, and at 48 px in greyscale, on light and on dark."""
    columns, gap, big, tiny = 6, 16, 128, 48
    cell, row = big + gap, big + tiny + 2 * gap
    width, half = columns * cell + gap, -(-len(ICONS) // columns) * row + gap
    out = Image.new('RGB', (width, 2 * half), '#FFFFFF')
    out.paste('#16181D', (0, half, width, 2 * half))
    for i, name in enumerate(ICONS):
        original = Image.open(ORIGINALS / f'{name}.png').convert('RGB')
        small = original.resize((tiny, tiny), Image.LANCZOS)
        x = gap + i % columns * cell
        for top in (gap, half + gap):
            y = top + i // columns * row
            out.paste(original.resize((big, big), Image.LANCZOS), (x, y))
            out.paste(small, (x, y + big + gap // 2))
            out.paste(ImageOps.grayscale(small).convert('RGB'), (x + tiny + gap, y + big + gap // 2))
    out.save(HERE / 'contact-sheet.png', optimize=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('icons', nargs='*', metavar='icon', help=', '.join(ICONS))
    parser.add_argument('--sizes', action='store_true')
    parser.add_argument('--sheet', action='store_true')
    parser.add_argument('--copy', nargs=2, metavar=('size', 'folder'))
    args = parser.parse_args()
    if args.copy and args.copy[0] not in map(str, SIZES):
        parser.error(f'no such size: {args.copy[0]}')
    if unknown := set(args.icons) - set(ICONS):
        parser.error(f'no such icon: {", ".join(sorted(unknown))}')
    icons = args.icons or ICONS
    for icon in icons:
        if not args.sizes:
            draw(icon)
        size(icon)
        print(icon)
    if args.sheet:
        sheet()
    if args.copy:
        px, folder = args.copy
        Path(folder).mkdir(parents=True, exist_ok=True)
        for icon in icons:
            shutil.copy(SIZED / px / f'{icon}.png', folder)
