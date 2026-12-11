# Notes for Claude Code

Ali Rezaei's research website (Astro, static, GitHub Pages). README.md describes how to add a paper, replace a figure panel, regenerate the scmaps maps, add the portrait, and preview or publish. Follow it.

- Keep the public copy about the research and projects: no recruiting language, and no email address or other contact details beyond the GitHub and Google Scholar links.
- Figures come from the published paper or its figure code. Cut them with `scripts/figures/make_figures.py`; never redraw, resample, recolour or retouch them, and describe any crop in the entry's `adaptation` field. Under a no-derivatives licence use the whole figure. Copy the printed width the script reports into the entry's `figure.printWidth`, which sets the figure's size on the page.
- The site hosts no paper PDFs: "Read the paper" links to the journal. Papers' PDFs, posters' print PDFs and slide decks live in `originals/` (git-ignored) and are only sources for `make_figures.py`, `scripts/posters/make_posters.py` and `scripts/talks/extract_talk_figures.py`. Never commit them.
- Posters are shown as images with contact details covered (see the poster recipes). A talk gets a summary and at most three illustrations, each matched to a published figure; never the deck, the slides' other content or the speaker notes.
- Summaries follow the paper's claims (associations stay associations) and are written for curious non-specialists.
- The reaching task's study curves come from `scripts/task/extract_study_curves.py`; don't edit `src/data/reaching-study-curves.json` by hand. Run `npm test` after changing `src/scripts/reaching-task.ts`.
- The 3-D brain's mesh, still image and counts come from `scripts/brain/make_brain.py`; don't edit `src/data/brain/` by hand. Settings (networks, descriptions, colours, view) are in `src/data/brain-view.json`; rerun the script after changing them, and run `npm test` after changing `src/scripts/brain-model.ts` or the script.
- Check changes with `npm run build` and `npm run preview` at desktop and phone widths before reporting back.
- Publishing pushes to the public repository `alirzar/alirzar.github.io`; do it only when Ali asks.
