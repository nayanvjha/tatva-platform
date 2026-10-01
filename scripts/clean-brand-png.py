"""Cleans the official brand PNGs from TATVA-DESIGN/02-ASSETS/brand for UI use.

The source exports carry a faint alpha haze (alpha about 9/255) over the whole canvas, which
renders as a grey box on ivory surfaces. This zeroes near-transparent pixels and trims the
transparent margin. The artwork itself (colour, shape) is unchanged.

usage: python3 scripts/clean-brand-png.py <in.png> <out.png>
"""
import sys
from PIL import Image

THRESHOLD = 24  # alpha at or below this is treated as background

src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGBA')
pixels = im.load()
w, h = im.size
for y in range(h):
    for x in range(w):
        r, g, b, a = pixels[x, y]
        if a <= THRESHOLD:
            pixels[x, y] = (r, g, b, 0)
bbox = im.getbbox()
if bbox:
    im = im.crop(bbox)
im.save(dst, optimize=True)
print(f'{dst}: {im.size[0]}x{im.size[1]}')
