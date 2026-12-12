#!/usr/bin/env python3
"""Build the Noesis platform icons offline with Pillow 13."""

from itertools import product
from pathlib import Path
from shutil import copyfile
from string import ascii_letters, digits

from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
BRAND = ROOT / "resources/noesis/brand"
TILES = BRAND / "icons/near-black"
ICO_SIZES = (16, 24, 32, 48, 64, 128, 256)
ICNS_SIZES = (32, 64, 128, 256, 512, 1024)
XPM_SIZE = (1024, 1024)  # Original RPM icon dimensions.


def write_xpm(path, image):
    # XPM supports one transparent color and has no partial alpha.
    pixels = [
        (r, g, b) if a >= 128 else None
        for r, g, b, a in image.get_flattened_data()
    ]
    symbols = map("".join, product(ascii_letters + digits, repeat=2))
    palette = dict(zip(dict.fromkeys(pixels), symbols))
    width, height = image.size
    with path.open("w", encoding="ascii", newline="\n") as output:
        output.write("/* XPM */\nstatic char * code_xpm[] = {\n")
        output.write(f'"{width} {height} {len(palette)} 2",\n')
        for color, symbol in palette.items():
            value = "None" if color is None else "#%02X%02X%02X" % color
            output.write(f'"{symbol}\tc {value}",\n')
        for row in range(height):
            start = row * width
            line = "".join(palette[pixel] for pixel in pixels[start:start + width])
            ending = "," if row < height - 1 else ""
            output.write(f'"{line}"{ending}\n')
        output.write("};\n")


def main():
    images = {}
    for size in sorted(set(ICO_SIZES + ICNS_SIZES)):
        with Image.open(TILES / f"noesis-{size}.png") as source:
            if source.size != (size, size) or source.mode != "RGBA":
                raise ValueError(f"Expected a {size}×{size} RGBA tile")
            images[size] = source.copy()

    resources = ROOT / "resources"
    copyfile(TILES / "noesis-1024.png", resources / "linux/code.png")
    write_xpm(resources / "linux/rpm/code.xpm", images[XPM_SIZE[0]])

    windows = resources / "win32"
    images[256].save(
        windows / "code.ico",
        sizes=[(size, size) for size in ICO_SIZES],
        append_images=[images[size] for size in ICO_SIZES if size != 256],
    )
    for size in (70, 150):
        tile = images[256].resize((size, size), Image.Resampling.LANCZOS)
        tile.save(windows / f"code_{size}x{size}.png")

    images[1024].save(
        resources / "darwin/code.icns",
        append_images=[images[size] for size in ICNS_SIZES],
    )

    workbench = ROOT / "src/vs/workbench/browser"
    copyfile(BRAND / "icons/standalone/noesis.svg", workbench / "media/code-icon.svg")
    letterpress = workbench / "parts/editor/media"
    # Keep the standard opacity and approximate the old high-contrast fills
    # (#3C3C3C over black and #D9D9D9 over white) with the approved inks.
    for theme, ink, opacity in (
        ("dark", "white", "0.3"),
        ("hcDark", "white", "0.2353"),
        ("light", "black", "0.1"),
        ("hcLight", "black", "0.1490"),
    ):
        mark = (BRAND / f"logos/{ink}.svg").read_bytes()
        mark = mark.replace(b"<svg ", f'<svg opacity="{opacity}" '.encode("ascii"), 1)
        (letterpress / f"letterpress-{theme}.svg").write_bytes(mark)


if __name__ == "__main__":
    main()
