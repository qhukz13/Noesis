#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
python3 - <<'PY'
from pathlib import Path
from xml.etree import ElementTree

from PIL import Image

resources = Path("resources")
brand = resources / "noesis/brand"
tiles = brand / "icons/near-black"
linux_png = resources / "linux/code.png"
windows = resources / "win32"
workbench = Path("src/vs/workbench/browser")

assert linux_png.read_bytes() == (tiles / "noesis-1024.png").read_bytes()
with Image.open(linux_png) as icon:
    assert (icon.format, icon.size, icon.mode) == ("PNG", (1024, 1024), "RGBA")
    icon.load()

with Image.open(resources / "linux/rpm/code.xpm") as icon:
    assert (icon.format, icon.size) == ("XPM", (1024, 1024))
    icon.load()

with Image.open(windows / "code.ico") as icon:
    sizes = {16, 24, 32, 48, 64, 128, 256}
    assert icon.ico.sizes() == {(size, size) for size in sizes}
    for size in sizes:
        frame = icon.ico.getimage((size, size))
        with Image.open(tiles / f"noesis-{size}.png") as source:
            assert frame.mode == "RGBA" and frame.tobytes() == source.tobytes(), size

with Image.open(tiles / "noesis-256.png") as source:
    for size in (70, 150):
        with Image.open(windows / f"code_{size}x{size}.png") as icon:
            assert (icon.format, icon.size, icon.mode) == ("PNG", (size, size), "RGBA")
            expected = source.resize((size, size), Image.Resampling.LANCZOS)
            assert icon.tobytes() == expected.tobytes(), size

with Image.open(resources / "darwin/code.icns") as icon:
    assert (icon.format, icon.size) == ("ICNS", (1024, 1024))
    icon.load()

assert (workbench / "media/code-icon.svg").read_bytes() == (
    brand / "icons/standalone/noesis.svg"
).read_bytes()

for theme, ink, opacity in (
    ("dark", "white", "0.3"),
    ("hcDark", "white", "0.2353"),
    ("light", "black", "0.1"),
    ("hcLight", "black", "0.1490"),
):
    source = ElementTree.parse(brand / f"logos/{ink}.svg").getroot()
    icon = ElementTree.parse(
        workbench / f"parts/editor/media/letterpress-{theme}.svg"
    ).getroot()
    assert icon.attrib.pop("opacity", None) == opacity, theme
    assert ElementTree.tostring(icon) == ElementTree.tostring(source), theme

print("Platform icon checks passed.")
PY
