# Ali Rezaei — research website

A static [Astro](https://astro.build/) site with three pages, **Home**, **Publications** and **Projects**, published with GitHub Pages at <https://alirzar.github.io/>.

`WEBSITE-PLAN.md` and `BUILD-PROMPT.md` are the original brief. They stay on this computer: `.gitignore` keeps them out of the public repository.

## Run it

You need Node 22.23 or newer.

```sh
npm install
npm run dev        # live preview at http://localhost:4321 while you edit
npm run build      # production build into dist/
npm run preview    # serve dist/ at http://localhost:4321, as GitHub Pages will
npm test           # checks the reaching task's logic and the 3-D brain's maths and data
```

Check `npm run build` followed by `npm run preview` before publishing.

## Where things live

| What | Where |
|---|---|
| Home intro, portrait check | `src/pages/index.astro` |
| The 3-D brain on Home | `src/components/BrainViewer.astro`; WebGL in `src/scripts/brain-viewer.ts`, maths in `src/scripts/brain-model.ts` |
| Publications page | `src/pages/publications.astro`, entries in `src/content/publications/` |
| The reaching task on Publications | `src/components/ReachingTask.astro`, logic in `src/scripts/reaching-task.ts` |
| Projects page and the scmaps explorer | `src/pages/projects.astro`, `src/components/RegionExplorer.astro` |
| Profile links (GitHub, Google Scholar), tab names | `src/data/site.ts` |
| Colours, type, layout | `src/styles/global.css`; fonts in `astro.config.mjs` |
| Figure cropping | `scripts/figures/make_figures.py` |
| Brain-map rendering | `scripts/scmaps/make_region_maps.py` and `src/data/scmaps-regions.json` |
| The studies' learning curves | `scripts/task/extract_study_curves.py` writes `src/data/reaching-study-curves.json` |
| The brain's networks, colours and view | `src/data/brain-view.json`; `scripts/brain/make_brain.py` writes `src/data/brain/` |
| Deployment | `.github/workflows/deploy.yml` |

## Add the portrait

Save a photo as **`public/images/ali-rezaei.jpg`** (create the `images` folder). The next build places it beside the intro on wide screens and above it on phones. It is shown in a 4:5 frame cropped from the centre, so a portrait-orientation photo of about 800 × 1000 px under 300 KB works best. Delete the file to return to the text-only home page. The build checks for the file; nothing else needs to change.

The current file is an 800 × 1000 px copy (97 KB) of the full-size photo, which is kept in `originals/`. Git ignores that folder, so the full-size photo never goes online. The copy keeps the photo's grey colour profile and drops its EXIF, XMP and Photoshop metadata.

## Publications

Each paper is a folder in `src/content/publications/` holding an `index.md` and its figure. The page lists entries by `order` (1 first) and ends with the Google Scholar link.

```
src/content/publications/2025-motor-transfer/
  index.md        citation, links, figure details, and the summary as the body
  fig6-ab.png     the panel shown on the page
```

The fields in `index.md` are checked at build time against `src/content.config.ts`, so a missing or misspelled field stops the build with a message.

### Add a paper

To have Claude Code do it, give it the paper's link (and figure files if they are not on the journal's site) and say something like:

> Add this paper to my Publications page, following the README. Read the results and figure legends, recommend one figure or panel a newcomer can follow, and show me the preview.

The steps, by hand or by Claude:

1. Copy an existing folder, rename it `<year>-<short-name>`, and edit `index.md`: `order`, `title`, `authors`, `year`, `journal`, `volume`, `issue`, `articleNumber`, `doi`, `paperUrl`, `codeUrl`.
2. Write the body: two or three plain-language sentences for a curious non-specialist. Describe results as the paper does; "was associated with" is not "caused".
3. Choose one figure or panel that shows the main finding and stays readable at phone width. Keep its labels, legend, units and colours.
4. Cut it from the published figure with `scripts/figures/make_figures.py`: add a recipe naming the DOI, the figure number and the pixel boxes to keep, then run `uv run scripts/figures/make_figures.py <folder-name>`. The script downloads the journal's full-resolution PNG and writes a lossless crop into the folder; it never resamples or recolours. If you already have the image, put a PNG in the folder instead.
5. Fill in `figure`: `label` (the paper's numbering, e.g. `Fig 6A–B`), `image`, `alt` (what the image shows, for someone who can't see it), `caption` (one to three sentences), `adaptation` (what was cropped or moved), `credit`, `licence` and `sourceUrl` (the complete figure on the journal's site). For PLOS figures `sourceUrl` is `https://journals.plos.org/plosbiology/article/figure?id=<doi>.g00N`.
6. Optional: if the panel is wide and its text gets small on a phone, add a second output to the recipe that stacks its parts, and set `narrowImage`. Phones (below 40rem) get that version; see the 2026 paper for an example.
7. Run `npm run build` and look at the page at desktop and phone widths.

### Replace a panel

Edit the boxes in that paper's recipe in `scripts/figures/make_figures.py`, run the script for that folder, and update `label`, `alt`, `caption`, `adaptation` and `sourceUrl` in `index.md`. To use a different file name, change `image` too and delete the old PNG.

The two current panels keep the published pixels exactly, including two typos printed in the figures: "Corrlation" in Fig 6B of the 2025 paper and "-.025" (for −0.25) on the y-axis of Fig 4 in the 2026 paper.

## The reaching task

"Try the task", at the top of Publications, is a short browser version of the reaching task both papers used. There are 8 practice reaches, then 40 with the cursor rotated 45° clockwise. After that a visitor can do 16 more with the other hand (the 2025 paper's transfer) and, on a later visit, relearn the rotation (the 2026 paper's savings).

- **Trials follow the 2025 paper's methods:**
  - hold 0.5 s in the start circle;
  - a target at one of 8 directions, each once per 8 reaches;
  - the cursor is visible during the reach and freezes for 1 s where it crosses the ring;
  - the error is the angle between the target and the cursor there.

  A reach slower than 0.7 s is redone (twice at most), so the cursor can't be steered onto the target. The circles keep the paper's proportions.
- **Code:** the logic (geometry, trial flow, summaries and the SVG chart) has no DOM code and lives in `src/scripts/reaching-task.ts`. `npm test` runs `tests/reaching-task.test.ts` against it. The page part (canvas, pointer and keyboard input, text, storage) is `src/components/ReachingTask.astro`. Run lengths are in `RUNS`.
- **The studies' curves:** the grey curves are the studies' group means per 8 reaches. `uv run scripts/task/extract_study_curves.py` computes them from the published data and writes `src/data/reaching-study-curves.json`:
  - 2025: the figure-code repository, pinned to a commit;
  - 2026: the PLOS S1 Data workbook, checked by its sha256.

  These numbers are computed, not quoted from the papers, and the page labels the chart as a new plot of published data. If you change the number of twisted reaches, update `TWIST_BINS` in the script and rerun it.
- **Privacy:** nothing is sent anywhere. Only "Come back tomorrow" writes to the browser's local storage, under the key `reaching-task:v1`: the 40 twisted-reach errors and the time. "Forget my results" deletes it. The word "savings" appears only if the return visit is at least 12 hours later.
- **Keyboard:** Space shows a target, the arrow keys aim and Space reaches. Those reaches are drawn as open circles and are not compared with the studies, because they test aiming rather than reaching.

## The 3-D brain

Below the intro on Home, visitors can turn a 3-D model of the cortex. One network at a time is lit in the accent colour, the default mode network first. Tapping the brain or a network button lights that network and shows its one-line description. "Show" offers the whole brain or one half; a single half turns to show its inner surface. A switch adds the regions whose connectivity changed during the 2025 study's task.

- **What it is made of:** files pinned to a commit and checked by sha256.
  - From the 2025 paper's figure repository ([motortransfer-figs](https://github.com/alirzar/motortransfer-figs)):
    - the HCP S1200 group-average inflated surfaces and sulcal depth that the paper's brain figures use;
    - the Schaefer 400-region atlas with 17-network labels, whose region numbers the paper's data use;
    - `data/5E_data.xlsx`.
  - From the atlas's home, [CBIG](https://github.com/ThomasYeoLab/CBIG): the atlas's 7-network version, the one the 2026 paper used.
- **The networks:** Yeo's seven networks (Yeo et al., 2011), as the atlas's 7-network version assigns them. The two versions have the same 400 regions, numbered differently, so the script matches them by their vertices and stops if any region doesn't pair up. Don't group the 17 networks by name instead: for 58 of the 400 regions that gives a different network from the 7-network version. `src/data/brain-view.json` lists the seven by their names in the atlas labels (`atlasNetwork`), with the site's names and one-line descriptions.
- **The changed regions:** the union of the two Fig 5E contrasts (early vs baseline, late vs early). That union is the paper's 51 regions with a main effect of task epoch (Fig 5A): 47 cortical, 2 subcortical and 2 cerebellar. The script stops if the totals no longer match the paper's. The surface shows the 47 cortical ones; the page says the other four aren't on it. The page counts them by the seven networks (26 in the default mode network); the paper's Fig 5B sorts them into the 17 networks instead, and the page says so.
- **Regenerate:**

  ```sh
  uv run scripts/brain/make_brain.py                 # mesh, still image and counts
  uv run scripts/brain/make_brain.py --still-only    # only the still, after changing palette or view
  uv run scripts/brain/make_brain.py --check DIR     # also write lateral, medial, top and front renders to DIR
  ```

  The script writes three files to `src/data/brain/`:
  - `cortex.bin`, about 0.4 MB: 10,000 vertices per hemisphere, each with its network, a changed flag and shading;
  - `cortex-still.webp`;
  - `brain-data.json`, the counts the page quotes.

  It renders the still with the same camera, colours and lighting as the WebGL view, so the swap from still to 3-D doesn't show. The binary format is described at the top of the script. nibabel is pinned to 5.2.1, the version in the paper's environment; newer versions refuse the atlas file's header.
- **Loading:** the page ships only the still image and the text. When the section comes near the screen, the script checks for WebGL, then fetches the mesh and the viewer code (`brain-viewer.ts`). Without WebGL, nothing more is fetched: the still stays and the network buttons still show their descriptions. The view draws only when something changes, and reduced-motion settings turn off its animations.
- **Input:** drag (or swipe sideways on a phone; vertical swipes scroll the page) to turn the brain, and click or tap a region to light its network. With the keyboard, the network buttons do the same, and the focused brain turns with the arrow keys (Home resets the view).
- **Licences:** the surface is HCP data. The page carries the HCP acknowledgement and shares the simplified surface under the WU-Minn HCP Open Access Data Use Terms. Both atlas files are MIT-licensed (CBIG). `public/licenses/brain-data.txt` holds the notices and citations; keep it if the data change.
- **Tests:** `npm test` runs `tests/brain.test.ts`. It checks:
  - the mesh format and the shipped file;
  - that the changed regions sit in the networks the counts say;
  - the camera: the left side faces the viewer in the first view, and nothing is clipped at any angle;
  - picking.

## The scmaps explorer

The Projects page shows one pre-rendered map per region, made with [scmaps](https://github.com/alirzar/scmaps)' `highlight=` option: Tian S2 subcortex, grid layout, 300 dpi, every map 896 × 690 px. The images are in `public/projects/scmaps/` and are committed, so the site build needs no Python.

`src/data/scmaps-regions.json` is the single list both sides read. Each region has an `id`, a `label` with its hemisphere, the Tian S2 ROIs it highlights (`rois`) and its image file name. `roiNames` spells out the ROI codes, from the atlas's nomenclature table.

### Regenerate the maps

```sh
uv run scripts/scmaps/make_region_maps.py
```

[uv](https://docs.astral.sh/uv/) installs the dependencies listed at the top of the script, with scmaps pinned to a commit, into a temporary environment. Without uv, create a virtual environment, `pip install "scmaps @ git+https://github.com/alirzar/scmaps@83fd8fdeea857f92cf439a6bdd461926613f2aea" pillow`, and run the script with that Python. The first run downloads VTK, which is large.

The script checks that every ROI name exists in scmaps and that every image comes out the same size, and removes images no longer listed. To add a region, add an entry to `regions` in the JSON and rerun. To move to a newer scmaps, change the commit in the script header and `render.scmaps` / `render.commit` in the JSON; if the image size changes, the script says so and you update `render.width` and `render.height`.

## Design notes

- Warm white `#FBF8F3`, charcoal type `#23211F`.
- One accent, `#EB5868` (RGB 235, 88, 104), sampled from Fig 4 of the 2026 paper: the outline of the DMN-centric panel. It reaches only 3.2:1 contrast on the page, so it marks tabs, link underlines, focus rings and the selected region, and is never used for text.
- Headings in Newsreader, body in Source Sans 3. Both are open-source fonts fetched from Fontsource at build time and served from the site. Body text is 16 px on phones and 17 px on desktops; the sizes are the `--step` tokens at the top of `global.css`.
- Laid out for widescreen (16:9) desktops. From 72rem (1152 px) the page is up to 80rem (1280 px) wide and blocks sit side by side, sized so each interactive one fits a screen's height:
  - Home: the brain section's text and controls on the left, the brain on the right;
  - Publications: a larger reaching task, and from 84rem (1344 px) each paper's text beside its figure (a 50rem column, so figures stay about 760 px wide);
  - Projects: the map as large as fits the screen, beside the region list.

  Text blocks keep to a 40rem measure. Below 72rem the earlier layouts apply, and phones get single columns.
- Scientific figures sit on white plates and keep their own colours. On phones they run edge to edge.

## Publish

The workflow in `.github/workflows/deploy.yml` is Astro's official GitHub Pages workflow. It builds and deploys on every push to `main`.

- The public repository is **`alirzar/alirzar.github.io`**. Its Pages source (**Settings → Pages → Source**) is **GitHub Actions**.
- `.gitignore` leaves out `node_modules/`, `dist/`, caches, the two planning files, `.claude/` and `originals/`.
- Commits made in this folder use GitHub's no-reply address for `alirzar`, set in this repository's own git config, so no personal email address appears in the public history.

To update the site: edit, preview with `npm run build && npm run preview`, then commit and push to `main`. Watch the run in the repository's **Actions** tab, then check <https://alirzar.github.io/>, `/publications/` and `/projects/`: the figures, the links and the region selector.
