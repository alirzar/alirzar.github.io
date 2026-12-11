# /// script
# requires-python = ">=3.10"
# dependencies = ["pillow>=10", "pymupdf>=1.25"]
# ///
"""Make the publication figures, from the published figures, without changing them.

Two kinds of recipe:

- PLOS papers: a DOI, a figure number and the pixel boxes to keep. The script
  downloads the journal's full-resolution PNG of that figure (cached in
  scripts/figures/.cache/), cuts the boxes, pastes them onto a white canvas and
  writes a lossless PNG. A recipe can write a second, narrower arrangement of the
  same pieces for phones.
- Other journals, whose sites refuse scripted downloads: the journal's PDF of the
  paper, saved by hand in originals/papers/ (git ignores that folder; the site
  hosts no paper PDFs) and checked by sha256, and the page that holds the figure.
  The script takes that page's figure image out of the PDF and writes its bytes
  unchanged (a PNG stays a PNG, a JPEG stays the same JPEG). These figures are
  used whole: some of these licences (CC BY-ND, CC BY-NC-ND) allow no cutting.

Either way, nothing in the image changes: no resampling, recolouring or retouching.
Each recipe writes into the paper's folder in src/content/publications/.

The script also reports how wide each image is printed in the paper, in cm, measured
from the paper's PDF in originals/papers/ (PLOS recipes name theirs under "printed").
Copy it into the entry's figure.printWidth: the page shows every figure at the same
multiple of its printed size, so a single panel stays as small as it is in print.

    uv run scripts/figures/make_figures.py            # every recipe
    uv run scripts/figures/make_figures.py 2026-motor-savings

Pixel coordinates are (left, top, right, bottom) in the published PNG, which is
the same size as the journal's original TIFF. To find them, open the cached PNG
in any image viewer that shows the cursor position.
"""

from __future__ import annotations

import hashlib
import sys
import urllib.request
from pathlib import Path

import pymupdf
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path(__file__).resolve().parent / ".cache"
PUBS = ROOT / "src" / "content" / "publications"
PDFS = ROOT / "originals" / "papers"

# PLOS serves every figure at this address; size=large is the full-resolution PNG.
PLOS_FIGURE = "https://journals.plos.org/plosbiology/article/figure/image?size=large&id={doi}.g{num:03d}"

RECIPES = {
    # Fig 6, panels A and B: the left half of the figure, up to the blank gutter
    # (x = 1046-1167) that separates panel B from panel C.
    "2025-motor-transfer": {
        "doi": "10.1371/journal.pbio.3003268",
        "figure": 6,
        "printed": {
            "pdf": "rezaei-2025-plos-biology.pdf",
            "sha256": "6d0ec357e78f94f85a20d7dd212445e6b50dfdcbcd0706fd450e2aa77f273ad1",
            "page": 14,
        },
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
        "printed": {
            "pdf": "rezaei-2026-plos-biology.pdf",
            "sha256": "0607344dd5a8b9adf50162237c1fec756a58938731cedd0f167534a5ab514f4b",
            "page": 9,
        },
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
    # Gale et al. (2026), bioRxiv preprint, CC BY-NC-ND 4.0: the whole of Fig. 2.
    "2026-social-housing": {
        "pdf": "gale-2026-biorxiv.pdf",
        "sha256": "4b3028289d1d536ffa62f4bab6c60d948d62e1ac14d6ba2aab556ba664c0f43e",
        "page": 4,
        "whole": "fig2.png",
    },
    # Rowchan et al. (2026), bioRxiv preprint, CC BY-ND 4.0: the whole of Figure 3.
    "2026-learning-signals": {
        "pdf": "rowchan-2026-biorxiv.pdf",
        "sha256": "646a6a776787cb7abe83133d69e8e8aa2e8cdde0792844372ad9cfcfb9a42aab",
        "page": 12,
        "whole": "fig3.png",
    },
    # Mohseni et al. (2026), PNAS, CC BY-NC-ND 4.0: the whole of Fig. 2.
    "2026-trajectory-compression": {
        "pdf": "mohseni-2026-pnas.pdf",
        "sha256": "c763474c29503cce6ec9b6652df525b7cfda8c44fe4f6a8c81da3e99d84e4920",
        "page": 4,
        "whole": "fig2.png",
    },
    # Ansari Esfeh et al. (2026), J Neurosci, CC BY-NC-SA 4.0 from 13 Nov 2026: the
    # whole of Figure 4, which the journal stores as a JPEG.
    "2026-action-mode-network": {
        "pdf": "ansari-esfeh-2026-jneurosci.pdf",
        "sha256": "59c73edf4dd00005cff5b548149fcb6204ee0918898512cfd2bb34cce66c356d",
        "page": 10,
        "whole": "fig4.jpg",
    },
}

EXTENSIONS = {"png": ".png", "jpeg": ".jpg"}


def open_pdf(name: str, pdf: str, sha256: str) -> pymupdf.Document:
    """The paper's PDF from originals/papers/, checked by sha256."""
    path = PDFS / pdf
    if not path.exists():
        raise SystemExit(f"{name}: save the journal's PDF of the paper as {path.relative_to(ROOT)}")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != sha256:
        raise SystemExit(f"{name}: {path.name} has sha256 {digest}, not {sha256}")
    return pymupdf.open(path)


def printed_cm(page: pymupdf.Page, matches) -> float:
    """How wide the matching image is printed on this page of the paper, in cm."""
    widths = [info["bbox"][2] - info["bbox"][0] for info in page.get_image_info(xrefs=True) if matches(info)]
    if not widths:
        raise SystemExit(f"no matching image on page {page.number + 1}")
    return max(widths) / 72 * 2.54


def from_pdf(name: str, recipe: dict) -> None:
    """Write the largest image on the recipe's page of the paper's PDF, unchanged."""
    doc = open_pdf(name, recipe["pdf"], recipe["sha256"])
    page = doc[recipe["page"] - 1]
    xref = max(page.get_images(full=True), key=lambda info: info[2] * info[3])[0]
    image = doc.extract_image(xref)
    cm = printed_cm(page, lambda info: info["xref"] == xref)
    ext = EXTENSIONS.get(image["ext"])
    out = PUBS / name / recipe["whole"]
    if ext != out.suffix:
        raise SystemExit(f"{name}: the figure is stored as {image['ext']}; name the output *{ext}")
    if image.get("colorspace") != 3:
        raise SystemExit(f"{name}: the figure has {image.get('colorspace')} colour channels, not RGB")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(image["image"])
    print(
        f"  wrote {out.relative_to(ROOT)} {image['width']}x{image['height']} ({image['ext']}, unchanged); "
        f"printed {cm:.1f} cm wide"
    )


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
    if "pdf" in recipe:
        return from_pdf(name, recipe)
    src = Image.open(fetch(recipe["doi"], recipe["figure"])).convert("RGB")
    # The PDF prints the same image, pixel for pixel; find it by its size.
    printed = recipe["printed"]
    page = open_pdf(name, printed["pdf"], printed["sha256"])[printed["page"] - 1]
    full_cm = printed_cm(page, lambda info: (info["width"], info["height"]) == src.size)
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
        cm = canvas.size[0] / src.width * full_cm
        print(f"  wrote {out.relative_to(ROOT)} {canvas.size[0]}x{canvas.size[1]}; printed {cm:.1f} cm wide")


def main(names: list[str]) -> None:
    for name in names or RECIPES:
        if name not in RECIPES:
            raise SystemExit(f"unknown recipe {name!r}; one of {', '.join(RECIPES)}")
        print(name)
        build(name, RECIPES[name])


if __name__ == "__main__":
    main(sys.argv[1:])
