# /// script
# requires-python = ">=3.10"
# dependencies = ["pillow>=10"]
# ///
"""Cut the featured publication figures out of the published PLOS figures.

Each recipe names a paper (its DOI), a figure number and the pixel boxes to keep.
The script downloads the journal's full-resolution PNG of that figure (cached in
scripts/figures/.cache/), cuts the boxes, pastes them onto a white canvas and
writes a lossless PNG into the paper's folder in src/content/publications/.
Nothing else in the image changes: no resampling, recolouring or retouching.
A recipe can write a second, narrower arrangement of the same pieces for phones.

    uv run scripts/figures/make_figures.py            # every recipe
    uv run scripts/figures/make_figures.py 2026-motor-savings

Pixel coordinates are (left, top, right, bottom) in the published PNG, which is
the same size as the journal's original TIFF. To find them, open the cached PNG
in any image viewer that shows the cursor position.
"""

from __future__ import annotations

import sys
import urllib.request
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path(__file__).resolve().parent / ".cache"
PUBS = ROOT / "src" / "content" / "publications"

# PLOS serves every figure at this address; size=large is the full-resolution PNG.
PLOS_FIGURE = "https://journals.plos.org/plosbiology/article/figure/image?size=large&id={doi}.g{num:03d}"

RECIPES = {
    # Fig 6, panels A and B: the left half of the figure, up to the blank gutter
    # (x = 1046-1167) that separates panel B from panel C.
    "2025-motor-transfer": {
        "doi": "10.1371/journal.pbio.3003268",
        "figure": 6,
        "outputs": [
            {
                "out": "fig6-ab.png",
                "canvas": (1062, 890),
                "pieces": [
                    {"box": (0, 0, 1062, 890), "at": (0, 0)},
                ],
            },
        ],
    },
    # Fig 4, DMN-centric row. The figure prints its epoch labels and its
    # eccentricity colour scale once, at the bottom; both are kept and placed
    # under this row. Horizontal positions are unchanged. The labels sit as far
    # below this row's axis (y = 889) as they sit below the bottom row's axis
    # (y = 2358): 37 px. The other three ensemble rows and the overview map at
    # the top are left out.
    "2026-motor-savings": {
        "doi": "10.1371/journal.pbio.3003684",
        "figure": 4,
        "outputs": [
            {
                "out": "fig4-dmn-row.png",
                "canvas": (847, 635),
                "pieces": [
                    # "Day 1 Early Eccentricity", DMN-centric maps and similarity plot
                    {"box": (0, 466, 847, 935), "at": (0, 0)},
                    # shared epoch labels, from under the bottom plot
                    {"box": (430, 2395, 847, 2562), "at": (430, 889 + 37 - 466)},
                    # "Ecc." colour scale, from the bottom left
                    {"box": (0, 2460, 430, 2550), "at": (0, 493)},
                ],
            },
            # The same pieces for phones: the maps (x < 443, where the title ends)
            # above the plot (x >= 443, where its axis label starts), so each can be
            # shown at nearly full width. Within each half nothing moves.
            {
                "out": "fig4-dmn-row-narrow.png",
                "canvas": (443, 1254),
                "pieces": [
                    {"box": (0, 466, 443, 935), "at": (0, 0)},
                    {"box": (0, 2460, 443, 2550), "at": (0, 493)},
                    {"box": (443, 466, 847, 935), "at": (19, 619)},
                    {"box": (443, 2395, 847, 2562), "at": (19, 619 + 889 + 37 - 466)},
                ],
            },
        ],
    },
}


def fetch(doi: str, num: int) -> Path:
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"{doi.replace('/', '_')}.g{num:03d}.png"
    if not path.exists():
        url = PLOS_FIGURE.format(doi=doi, num=num)
        print(f"  downloading {url}")
        req = urllib.request.Request(url, headers={"User-Agent": "figure-cropper/1.0"})
        with urllib.request.urlopen(req, timeout=60) as r:
            path.write_bytes(r.read())
    return path


def build(name: str, recipe: dict) -> None:
    src = Image.open(fetch(recipe["doi"], recipe["figure"])).convert("RGB")
    for output in recipe["outputs"]:
        canvas = Image.new("RGB", output["canvas"], "white")
        for piece in output["pieces"]:
            left, top, right, bottom = piece["box"]
            if right > src.width or bottom > src.height:
                raise SystemExit(f"{name}: box {piece['box']} is outside the {src.size} figure")
            canvas.paste(src.crop(piece["box"]), piece["at"])
        out = PUBS / name / output["out"]
        out.parent.mkdir(parents=True, exist_ok=True)
        canvas.save(out, optimize=True)
        print(f"  wrote {out.relative_to(ROOT)} {canvas.size[0]}x{canvas.size[1]}")


def main(names: list[str]) -> None:
    for name in names or RECIPES:
        if name not in RECIPES:
            raise SystemExit(f"unknown recipe {name!r}; one of {', '.join(RECIPES)}")
        print(name)
        build(name, RECIPES[name])


if __name__ == "__main__":
    main(sys.argv[1:])
