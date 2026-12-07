# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "scmaps @ git+https://github.com/alirzar/scmaps@83fd8fdeea857f92cf439a6bdd461926613f2aea",
#   "pillow>=10",
# ]
# ///
"""Render the region images for the scmaps explorer on the Projects page.

Reads src/data/scmaps-regions.json and draws one subcortex map per region with
scmaps' documented `highlight=` option: Tian S2 surfaces, every ROI in grey,
the region's ROIs in gold. Every image uses the same layout, dpi, view and
scale, so the maps line up when the page swaps them. Output goes to
public/<render.dir>/ as WebP, which GitHub Pages serves as-is.

    uv run scripts/scmaps/make_region_maps.py

uv reads the dependencies above (scmaps pinned to a commit) and installs them in
a throwaway environment. Without uv: pip install the two packages listed above
into a virtual environment and run the script with its python.
"""

from __future__ import annotations

import json
from pathlib import Path

import scmaps
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "src" / "data" / "scmaps-regions.json"


def main() -> None:
    cfg = json.loads(DATA.read_text(encoding="utf-8"))
    render = cfg["render"]
    out_dir = ROOT / "public" / render["dir"]
    out_dir.mkdir(parents=True, exist_ok=True)

    if scmaps.__version__ != render["scmaps"]:
        raise SystemExit(
            f"scmaps {scmaps.__version__} is installed but the JSON says {render['scmaps']}; "
            "update render.scmaps (and render.commit) in the JSON to match."
        )

    known = set(scmaps.SUBCORTEX_REGIONS)
    expected = (render["height"], render["width"])
    written = set()
    for region in cfg["regions"]:
        unknown = [roi for roi in region["rois"] if roi not in known]
        if unknown:
            raise SystemExit(f"{region['id']}: {unknown} are not Tian S2 ROI names")
        img = scmaps.subcortex_map(
            layout=render["layout"],
            dpi=render["dpi"],
            highlight=region["rois"],
            highlight_color=render["highlightColor"],
        )
        if img.shape[:2] != expected:
            raise SystemExit(
                f"{region['id']}: rendered {img.shape[1]}x{img.shape[0]}, expected "
                f"{expected[1]}x{expected[0]}; update render.width/height in the JSON"
            )
        path = out_dir / region["image"]
        Image.fromarray(img, "RGBA").save(path, "WEBP", quality=90, method=6)
        written.add(path.name)
        print(f"  {path.relative_to(ROOT)}  {img.shape[1]}x{img.shape[0]}  {', '.join(region['rois'])}")

    stale = sorted(p.name for p in out_dir.glob("*.webp") if p.name not in written)
    for name in stale:
        (out_dir / name).unlink()
        print(f"  removed stale {name}")
    print(f"{len(written)} maps, all {expected[1]}x{expected[0]}, scmaps {scmaps.__version__}")


if __name__ == "__main__":
    main()
