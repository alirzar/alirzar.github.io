# /// script
# requires-python = ">=3.11"
# dependencies = ["pymupdf>=1.25", "pillow>=10"]
# ///
"""Render the posters on the Publications page from their print PDFs.

The print PDFs stay on this computer in originals/posters/ (git ignores that folder;
they are 100 to 300 MB) and are checked by sha256. Each poster becomes one WebP image
in its folder in src/content/posters/, wide enough that its smallest text reads when
the image is opened full size; the page shows a smaller copy that Astro makes at build
time. Contact details, and anything else a recipe lists, are painted over in the
background colour of the box they sit in, before rendering. The script stops if any
of that text is still there or if a cover doesn't come out as one flat colour.

    uv run scripts/posters/make_posters.py
"""

from __future__ import annotations

import hashlib
import sys
from pathlib import Path

import pymupdf
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "originals" / "posters"
OUT = ROOT / "src" / "content" / "posters"
QUALITY = 90

RECIPES = {
    # CAN 2026. The "Email: ..." line in the Resources box (bottom right) is covered.
    "2026-motor-savings": {
        "pdf": "2026-can-motor-savings.pdf",
        "sha256": "43dbee6bfa38075b79326585149f064ee49d086861a24b59d03832118d4e9fc9",
        "width": 4200,
        "cover": [{"inches": (29.95, 37.15, 35.3, 37.95), "rgb": (245, 249, 241)}],
        "absent": ["queensu", "Email", "@"],
    },
    # SfN 2024, shown again at The Brain and Integrative Vision Conference 2025 (the
    # same file, byte for byte). No contact details on it, but two things are covered:
    # a Where's Waldo cartoon beside the Conclusion box (someone else's character) and
    # the QR code in the Funding box, which now opens a deactivated QR.io page.
    "2024-motor-generalization": {
        "pdf": "2024-sfn-motor-generalization.pdf",
        "sha256": "8e7b1bc9728844171e4eb0436601d208059ad0a61064ee69cabff211db3380bd",
        "width": 6000,
        "cover": [
            {"inches": (43.92, 36.22, 45.24, 39.29), "rgb": (255, 255, 255)},  # Waldo
            {"inches": (66.38, 42.24, 70.54, 46.41), "rgb": (255, 255, 255)},  # QR code
        ],
        "absent": ["@"],
    },
}


def build(name: str, recipe: dict) -> None:
    path = SRC / recipe["pdf"]
    if not path.exists():
        raise SystemExit(f"{name}: put the print PDF at {path.relative_to(ROOT)}")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != recipe["sha256"]:
        raise SystemExit(f"{name}: {path.name} has sha256 {digest}, not {recipe['sha256']}")
    doc = pymupdf.open(path)
    page = doc[0]

    for cover in recipe["cover"]:
        rect = pymupdf.Rect(*(v * 72 for v in cover["inches"]))
        fill = tuple(c / 255 for c in cover["rgb"])
        page.add_redact_annot(rect, fill=fill)
        page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE)
        page.draw_rect(rect, color=None, fill=fill, overlay=True)  # and any underline
    text = page.get_text()
    for needle in recipe["absent"]:
        if needle in text:
            raise SystemExit(f"{name}: {needle!r} is still on the poster")

    # Smallest text, in pixels at this width, so the full-size image stays readable.
    sizes = sorted(
        span["size"]
        for block in page.get_text("dict")["blocks"]
        for line in block.get("lines", [])
        for span in line.get("spans", [])
        if span["text"].strip()
    )
    zoom = recipe["width"] / page.rect.width
    small = sizes[len(sizes) // 20] if sizes else 0
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
    image = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    # Each cover must come out as one flat colour, so nothing it hides shows through.
    # The PDF's colour handling can move that colour a few levels from the recipe's.
    for cover in recipe["cover"]:
        x0, y0, x1, y1 = (round(v * 72 * zoom) for v in cover["inches"])
        colours = image.crop((x0 + 2, y0 + 2, x1 - 2, y1 - 2)).getcolors(maxcolors=1)
        if not colours or max(abs(a - b) for a, b in zip(colours[0][1], cover["rgb"])) > 4:
            raise SystemExit(f"{name}: the cover at {cover['inches']} inches isn't one flat colour")
    out = OUT / name / "poster.webp"
    out.parent.mkdir(parents=True, exist_ok=True)
    image.save(out, "WEBP", quality=QUALITY, method=6)
    print(
        f"  wrote {out.relative_to(ROOT)} {pix.width}x{pix.height}, {out.stat().st_size / 1e6:.1f} MB; "
        f"text from {sizes[0] * zoom:.0f} px (5th percentile {small * zoom:.0f} px) at full size"
    )


def main(names: list[str]) -> None:
    for name in names or RECIPES:
        if name not in RECIPES:
            raise SystemExit(f"unknown poster {name!r}; one of {', '.join(RECIPES)}")
        print(name)
        build(name, RECIPES[name])


if __name__ == "__main__":
    main(sys.argv[1:])
