"""Vectorise the official Tatva brand PNGs into SVG (G-02, TD-52).

The wordmark and symbol exist only as raster exports (TATVA-DESIGN/02-ASSETS/brand, cleaned by
scripts/clean-brand-png.py into apps/web/public/brand). No vector master is in the repository or
the design folder, so this traces the cleaned ink PNG: upscale 8x, threshold the alpha at half,
follow the outlines (OpenCV contours, holes kept with even-odd fill), simplify to within 0.19 of a
source pixel, and write two-decimal paths in the PNG's own pixel units. The ink and ivory SVGs
share the geometry; only the fill differs. A designer's vector master, when one exists, replaces
these files and nothing else changes.

usage: python3 packages/icons/scripts/trace-brand.py
"""
import os
import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
OUT = os.path.join(HERE, '..', 'brand')
SCALE = 8
INK = '#1C1917'  # sampled from tatva-*-ink.png
IVORY = '#F3EDE7'  # sampled from tatva-*-ivory.png


def trace(png):
    im = Image.open(png).convert('RGBA')
    w, h = im.size
    alpha = np.array(im)[..., 3].astype(np.float32)
    big = cv2.resize(alpha, (w * SCALE, h * SCALE), interpolation=cv2.INTER_CUBIC)
    mask = (big >= alpha.max() / 2).astype(np.uint8) * 255
    contours, _ = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    parts = []
    for c in contours:
        if cv2.contourArea(c) < (SCALE * SCALE) * 0.5:
            continue  # specks under half a source pixel
        c = cv2.approxPolyDP(c, 1.5, True)
        pts = [(p[0][0] / SCALE, p[0][1] / SCALE) for p in c]
        parts.append('M' + ' L'.join(f'{x:.2f} {y:.2f}'.replace('.00', '') for x, y in pts) + ' Z')
    return w, h, ' '.join(parts)


def write(name, w, h, d, fill, title):
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" role="img" aria-label="{title}">'
        f'<path fill="{fill}" fill-rule="evenodd" d="{d}"/></svg>\n'
    )
    with open(os.path.join(OUT, name), 'w') as f:
        f.write(svg)
    print(f'{name}: {w}x{h}, {len(svg)} bytes')


for kind, title in (('wordmark', 'Tatva'), ('symbol', 'Tatva')):
    w, h, d = trace(os.path.join(ROOT, 'apps', 'web', 'public', 'brand', f'tatva-{kind}-ink.png'))
    write(f'tatva-{kind}-ink.svg', w, h, d, INK, title)
    write(f'tatva-{kind}-ivory.svg', w, h, d, IVORY, title)
