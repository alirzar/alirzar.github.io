# /// script
# requires-python = ">=3.11"
# dependencies = ["python-pptx>=1.0"]
# ///
"""Take the illustrations for a talk on the Publications page out of its slide deck.

The deck stays on this computer in originals/presentations/ (git ignores that folder)
and is checked by sha256. Only the pictures named below are copied, unchanged, into
the talk's folder in src/content/talks/; the slides, their text and the speaker notes
never leave the deck. Each picture is one that matches a figure in a published paper
(say which, and how it differs, in the talk's index.md).

    uv run scripts/talks/extract_talk_figures.py
"""

from __future__ import annotations

import hashlib
from pathlib import Path

from pptx import Presentation

ROOT = Path(__file__).resolve().parents[2]
DECKS = ROOT / "originals" / "presentations"
OUT = ROOT / "src" / "content" / "talks"

TALKS = {
    "2026-tameg": {
        "deck": "2026-tameg-motor-savings.pptx",
        "sha256": "dbb5c3748543a994a082c54faae66520c34196ade36a8e0ea1dd9b3bcfa0d8b5",
        "pictures": [
            # Slide 26: Fig 3 of Rezaei et al. (2026), PLOS Biology, as a larger export.
            {"slide": 26, "sha1": "896cf733b9c6c5cbcfd9650c34d3a5c2997cce20", "out": "fig3-across-days.png"},
            # Slide 28: Fig 8A and the default-mode row of Fig 8B, arranged for the talk.
            {"slide": 28, "sha1": "3f268858fe4b6fe765fc1781131a6e62fcdf2f23", "out": "fig8-fast-slow.png"},
        ],
    },
}


def main() -> None:
    for name, talk in TALKS.items():
        path = DECKS / talk["deck"]
        if not path.exists():
            raise SystemExit(f"{name}: put the deck at {path.relative_to(ROOT)}")
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != talk["sha256"]:
            raise SystemExit(f"{name}: {path.name} has sha256 {digest}, not {talk['sha256']}")
        deck = Presentation(path)
        print(name)
        for pic in talk["pictures"]:
            found = None
            for shape in deck.slides[pic["slide"] - 1].shapes:
                try:
                    image = shape.image
                except (AttributeError, ValueError):
                    continue
                if image.sha1 == pic["sha1"]:
                    found = image
                    break
            if found is None:
                raise SystemExit(f"{name}: no picture {pic['sha1']} on slide {pic['slide']}")
            if found.ext != Path(pic["out"]).suffix.lstrip("."):
                raise SystemExit(f"{name}: slide {pic['slide']}'s picture is .{found.ext}, not {pic['out']}")
            out = OUT / name / pic["out"]
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(found.blob)
            print(f"  wrote {out.relative_to(ROOT)} {found.size[0]}x{found.size[1]} (unchanged)")


if __name__ == "__main__":
    main()
