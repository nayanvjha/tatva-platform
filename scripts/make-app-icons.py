"""Builds the app icons from the official symbol (TATVA-DESIGN/02-ASSETS/brand/tatva-symbol-ink.png).

icon.png: 1024 x 1024, ink symbol on the page ivory (iOS adds its own corner mask).
adaptive-foreground.png: 1024 x 1024 transparent, symbol inside Android's 66 % safe zone.
usage: python3 scripts/make-app-icons.py <symbol.png> <out_dir> <ivory_hex>
"""
import sys
from PIL import Image

src, out, ivory = sys.argv[1], sys.argv[2], sys.argv[3].lstrip('#')
symbol = Image.open(src).convert('RGBA')
px = symbol.load()
for y in range(symbol.size[1]):
    for x in range(symbol.size[0]):
        r, g, b, a = px[x, y]
        if a <= 24:
            px[x, y] = (r, g, b, 0)
symbol = symbol.crop(symbol.getbbox())

def place(canvas_size, width_ratio, background):
    canvas = Image.new('RGBA', (canvas_size, canvas_size), background)
    w = int(canvas_size * width_ratio)
    h = int(symbol.size[1] * w / symbol.size[0])
    mark = symbol.resize((w, h), Image.LANCZOS)
    canvas.alpha_composite(mark, ((canvas_size - w) // 2, (canvas_size - h) // 2))
    return canvas

bg = tuple(int(ivory[i:i + 2], 16) for i in (0, 2, 4)) + (255,)
place(1024, 0.52, bg).convert('RGB').save(f'{out}/icon.png', optimize=True)
place(1024, 0.40, (0, 0, 0, 0)).save(f'{out}/adaptive-foreground.png', optimize=True)
print('icons written')
