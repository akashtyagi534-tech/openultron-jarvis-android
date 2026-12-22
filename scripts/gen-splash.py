#!/usr/bin/env python3
"""Regenerate the Android splash screens from the app icon.

Dark HUD background, the Ultron orb centred, the name underneath.
Usage: python3 scripts/gen-splash.py   (run from the repo root)
"""
from __future__ import annotations

import glob
import pathlib

from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
ICON = ROOT / "mobile/assets/icon.png"
RES = ROOT / "mobile/android/app/src/main/res"
BG = (5, 1, 2)
TEXT = (255, 243, 240)

FONTS = [
    "/system/fonts/Roboto-Regular.ttf",
    "/system/fonts/RobotoCondensed-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]


def font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for f in FONTS:
        if pathlib.Path(f).exists():
            return ImageFont.truetype(f, size)
    return ImageFont.load_default()


def spaced(draw: ImageDraw.ImageDraw, text: str, f, center: tuple[int, int], gap: int) -> None:
    widths = [draw.textlength(c, font=f) for c in text]
    total = sum(widths) + gap * (len(text) - 1)
    x = center[0] - total / 2
    for c, w in zip(text, widths):
        draw.text((x, center[1]), c, font=f, fill=TEXT, anchor="lm")
        x += w + gap


def main() -> None:
    icon = Image.open(ICON).convert("RGBA")
    for p in sorted(glob.glob(str(RES / "drawable*" / "splash.png"))):
        path = pathlib.Path(p)
        w, h = Image.open(path).size
        im = Image.new("RGB", (w, h), BG)
        d = ImageDraw.Draw(im)
        # soft red glow behind the orb
        glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        r = int(min(w, h) * 0.42)
        for i in range(12):
            a = int(10 * (1 - i / 12))
            gd.ellipse(
                (w // 2 - r + i * r // 18, h // 2 - r + i * r // 18, w // 2 + r - i * r // 18, h // 2 + r - i * r // 18),
                fill=(255, 42, 31, a),
            )
        im = Image.alpha_composite(im.convert("RGBA"), glow).convert("RGB")
        d = ImageDraw.Draw(im)
        side = int(min(w, h) * 0.34)
        orb = icon.resize((side, side), Image.LANCZOS)
        im.paste(orb, (w // 2 - side // 2, h // 2 - side // 2 - int(h * 0.03)), orb)
        spaced(d, "ULTRON", font(max(14, int(min(w, h) * 0.055))), (w // 2, int(h * 0.5 + side * 0.72)), max(2, int(min(w, h) * 0.012)))
        im.save(path)
        print("wrote", path.relative_to(ROOT), (w, h))


if __name__ == "__main__":
    main()
