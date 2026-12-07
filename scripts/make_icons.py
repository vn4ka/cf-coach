#!/usr/bin/env python3
"""Generate the CF Skill Coach icon set (no external dependencies except Pillow)."""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "icons"
ICONS.mkdir(exist_ok=True)

S = 2048
SCALE = S // 512
RADIUS = 118 * SCALE


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


# Vertical background gradient.
top = (30, 45, 78)
bottom = (11, 17, 30)
grad = Image.new("RGB", (S, S))
pixels = grad.load()
for y in range(S):
    color = lerp(top, bottom, y / (S - 1))
    for x in range(S):
        pixels[x, y] = color

mask = Image.new("L", (S, S), 0)
mask_draw = ImageDraw.Draw(mask)
mask_draw.rounded_rectangle([0, 0, S - 1, S - 1], radius=RADIUS, fill=255)

img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
img.paste(grad, (0, 0), mask)
draw = ImageDraw.Draw(img)

# Soft top-left highlight, clipped to the rounded square.
highlight = Image.new("RGBA", (S, S), (0, 0, 0, 0))
hdraw = ImageDraw.Draw(highlight)
hdraw.ellipse([-700, -1250, 1250, 420], fill=(255, 255, 255, 14))
img = Image.composite(Image.alpha_composite(img, highlight), img, mask)
draw = ImageDraw.Draw(img)

# Thin light border.
draw.rounded_rectangle(
    [2 * SCALE, 2 * SCALE, S - 2 * SCALE, S - 2 * SCALE],
    radius=RADIUS,
    outline=(255, 255, 255, 22),
    width=4 * SCALE,
)

# Three ascending bars: the "skill grows" mark.
bar_width = 84 * SCALE
gap = 38 * SCALE
heights = [156 * SCALE, 234 * SCALE, 312 * SCALE]
colors = [(91, 140, 255, 255), (139, 92, 246, 255), (52, 211, 153, 255)]
total_width = 3 * bar_width + 2 * gap
x = (S - total_width) // 2
base_y = 386 * SCALE
for height, color in zip(heights, colors):
    draw.rounded_rectangle(
        [x, base_y - height, x + bar_width, base_y],
        radius=22 * SCALE,
        fill=color,
    )
    x += bar_width + gap

master = img.resize((512, 512), Image.LANCZOS)

for size in (16, 32, 48, 128):
    master.resize((size, size), Image.LANCZOS).save(ICONS / f"icon{size}.png")

print("icons written to", ICONS)
