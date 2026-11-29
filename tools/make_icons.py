#!/usr/bin/env python3
"""Draw the app icons (parcel lines + location dot). Usage: python3 tools/make_icons.py <icons_dir>"""
import os
import sys

from PIL import Image, ImageDraw, ImageFilter

S = 2048  # draw large, then downsample for smooth edges


def draw(maskable=False):
    img = Image.new("RGB", (S, S), "#10261a")
    d = ImageDraw.Draw(img)
    # soft vertical gradient
    for y in range(S):
        t = y / S
        c = (int(22 + 10 * (1 - t)), int(52 + 14 * (1 - t)), int(34 + 8 * (1 - t)))
        d.line([(0, y), (S, y)], fill=c)
    pad = 0.18 if maskable else 0.08
    k = lambda v: int(S * (pad + (1 - 2 * pad) * v))  # map 0..1 into the safe area
    # parcels (unit square coordinates)
    parcels = [
        [(0.05, 0.10), (0.48, 0.06), (0.52, 0.42), (0.10, 0.47)],
        [(0.48, 0.06), (0.94, 0.12), (0.90, 0.38), (0.52, 0.42)],
        [(0.10, 0.47), (0.52, 0.42), (0.58, 0.92), (0.06, 0.90)],
        [(0.52, 0.42), (0.90, 0.38), (0.95, 0.88), (0.58, 0.92)],
    ]
    fills = [(244, 196, 48, 46), (79, 195, 247, 40), (46, 204, 113, 110), (255, 140, 66, 44)]
    over = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    od = ImageDraw.Draw(over)
    for poly, f in zip(parcels, fills):
        od.polygon([(k(x), k(y)) for x, y in poly], fill=f)
    img = Image.alpha_composite(img.convert("RGBA"), over)
    d = ImageDraw.Draw(img)
    w = int(S * 0.034)
    for poly in parcels:
        pts = [(k(x), k(y)) for x, y in poly] + [(k(poly[0][0]), k(poly[0][1]))]
        d.line(pts, fill=(0, 0, 0, 120), width=int(w * 1.9), joint="curve")
    for poly, gov in zip(parcels, [0, 0, 1, 0]):
        pts = [(k(x), k(y)) for x, y in poly] + [(k(poly[0][0]), k(poly[0][1]))]
        d.line(pts, fill="#7dffa8" if gov else "#ffd84d", width=w, joint="curve")
    # location dot with heading cone
    cx, cy, r = k(0.66), k(0.64), int(S * (0.1 if not maskable else 0.085))
    cone = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    cd = ImageDraw.Draw(cone)
    steps = 24
    for i in range(steps, 0, -1):  # radial fade: big faint slices first, small strong ones last
        rr = int(r * 3.4 * i / steps)
        a = int(150 * (1 - i / steps) + 20)
        cd.pieslice([cx - rr, cy - rr, cx + rr, cy + rr], start=-90 - 26, end=-90 + 26, fill=(70, 160, 255, a))
    cone = cone.filter(ImageFilter.GaussianBlur(S // 200))
    img = Image.alpha_composite(img, cone)
    d = ImageDraw.Draw(img)
    d.ellipse([cx - r - int(r * 0.42), cy - r - int(r * 0.42), cx + r + int(r * 0.42), cy + r + int(r * 0.42)], fill="#ffffff")
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill="#2f8cff")
    return img.convert("RGB")


def main():
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    base = draw()
    for size, name in [(512, "icon-512.png"), (192, "icon-192.png"), (180, "apple-touch-icon.png")]:
        base.resize((size, size), Image.LANCZOS).save(os.path.join(out, name), optimize=True)
    draw(maskable=True).resize((512, 512), Image.LANCZOS).save(os.path.join(out, "icon-maskable-512.png"), optimize=True)
    print("icons written to", out)


if __name__ == "__main__":
    main()
