// Run with `npm test`. Checks the Publications page's content rules and the papers
// slideshow's logic (src/scripts/slides.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { paperLabel, slideForHash, swipeStep, wrapIndex } from '../src/scripts/slides.ts';
import { lensView, MIN_ZOOM, ZOOM } from '../src/scripts/loupe.ts';

const ROOT = new URL('../', import.meta.url);
const at = (rel: string) => new URL(rel, ROOT);

interface Entry {
  slug: string;
  folder: URL;
  fm: string;
  body: string;
}

/** Every entry of a content folder, with its front matter as text. */
function entries(collection: string): Entry[] {
  const base = at(`src/content/${collection}/`);
  return readdirSync(base, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const folder = new URL(`${d.name}/`, base);
      const text = readFileSync(new URL('index.md', folder), 'utf8');
      const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
      assert.ok(m, `${collection}/${d.name}: no front matter`);
      return { slug: d.name, folder, fm: m[1], body: m[2] };
    });
}

const field = (fm: string, key: string) => fm.match(new RegExp(`^\\s*${key}:\\s*(.+)$`, 'm'))?.[1].trim();
const images = (e: Entry) => [...e.fm.matchAll(/image:\s*\.\/(\S+)/g)].map((m) => new URL(m[1], e.folder));
const papers = entries('publications');
const ME = 'Ali Rezaei';

test('the slideshow wraps around, finds papers by address and reads swipes', () => {
  assert.equal(wrapIndex(6, 6), 0);
  assert.equal(wrapIndex(-1, 6), 5);
  const ids = [['slide-a', 'a-title'], ['slide-b', 'b-title']];
  assert.equal(slideForHash('#b-title', ids), 1);
  assert.equal(slideForHash('#slide-a', ids), 0);
  assert.equal(slideForHash('#try-the-task', ids), -1);
  assert.equal(slideForHash('', ids), -1);
  assert.equal(swipeStep(-80, 10), 1, 'a swipe to the left shows the next paper');
  assert.equal(swipeStep(80, 10), -1);
  assert.equal(swipeStep(30, 0), 0, 'too short');
  assert.equal(swipeStep(80, 90), 0, 'mostly vertical: the page is scrolling');
  assert.equal(paperLabel('Daniel J. Gale', 2026), 'Gale et al. 2026');
  assert.equal(paperLabel('Maryam Ansari Esfeh', 2026, 'Ansari Esfeh et al. 2026'), 'Ansari Esfeh et al. 2026');
});

test('the lens shows the spot under the pointer 2.5 times larger, never past the file', () => {
  // The 2026 figure: 847 px in its file, shown 272 px wide.
  const view = lensView({ x: 100, y: 50, shownWidth: 272, shownHeight: 204, naturalWidth: 847, radius: 80 });
  assert.equal(view.zoom, ZOOM);
  assert.deepEqual(view.size, [680, 510]);
  assert.deepEqual(view.position, [80 - 100 * ZOOM, 80 - 50 * ZOOM], 'the spot sits at the centre');
  // A figure shown at nearly its own size has no more pixels to give.
  const near = lensView({ x: 0, y: 0, shownWidth: 400, shownHeight: 300, naturalWidth: 500, radius: 80 });
  assert.equal(near.zoom, 1.25);
  assert.ok(near.zoom < MIN_ZOOM, 'so it gets no lens');
});

test("papers are ordered 1..n, Ali's first-author papers first", () => {
  const ordered = papers
    .map((p) => ({ ...p, order: Number(field(p.fm, 'order')) }))
    .sort((a, b) => a.order - b.order);
  assert.deepEqual(ordered.map((p) => p.order), ordered.map((_, i) => i + 1));
  const first = ordered.map((p) => p.fm.match(/authors:\s*\n\s*-\s*(.+)/)?.[1].trim() === ME);
  const lastFirstAuthor = first.lastIndexOf(true);
  assert.ok(first.slice(0, lastFirstAuthor + 1).every(Boolean), 'a co-authored paper comes before a first-author one');
});

test('every figure records its printed width, which sizes it on the page', () => {
  for (const p of papers) {
    const cm = Number(field(p.fm, 'printWidth'));
    assert.ok(cm >= 2 && cm <= 25, `${p.slug}: figure.printWidth is ${cm} cm (make_figures.py prints it)`);
  }
});

test('the page has four sections that open and close, Papers first and open', () => {
  const page = readFileSync(at('src/pages/publications.astro'), 'utf8');
  const folds = [...page.matchAll(/aria-labelledby="([a-z]+)-title" data-fold="(open|closed)"/g)].map(
    (m) => `${m[1]} ${m[2]}`,
  );
  assert.deepEqual(folds, ['papers open', 'posters closed', 'talks closed', 'task closed']);
});

test('papers link to the journal and the site hosts no paper PDFs', () => {
  for (const p of papers) {
    assert.match(field(p.fm, 'paperUrl') ?? '', /^https:\/\//, p.slug);
    assert.doesNotMatch(p.fm, /\.pdf\b/i, `${p.slug} points at a PDF`);
  }
  const pdfs = (dir: URL): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? pdfs(new URL(`${d.name}/`, dir)) : d.name.toLowerCase().endsWith('.pdf') ? [d.name] : [],
    );
  assert.deepEqual(pdfs(at('public/')), []);
});

test('preprints are labelled, and no-derivatives figures are shown whole', () => {
  for (const p of papers) {
    if (field(p.fm, 'journal') === 'bioRxiv') assert.equal(field(p.fm, 'preprint'), 'true', `${p.slug}: label the preprint`);
    const licence = p.fm.match(/licence:\s*\n\s*name:\s*(.+)/)?.[1] ?? '';
    if (/\bND\b/.test(licence)) assert.equal(field(p.fm, 'whole'), 'true', `${p.slug}: ${licence} allows no cutting`);
    if (field(p.fm, 'whole') === 'true') assert.equal(field(p.fm, 'adaptation'), 'The complete figure, unchanged.');
    assert.ok(p.body.trim().length > 200, `${p.slug}: write a summary`);
  }
});

test('posters and talk pictures exist, stay small enough, and carry no email address', () => {
  for (const collection of ['publications', 'posters', 'talks']) {
    for (const e of entries(collection)) {
      for (const img of images(e)) {
        assert.ok(existsSync(img), `${collection}/${e.slug}: ${img.pathname} is missing`);
        assert.ok(statSync(img).size < 5e6, `${collection}/${e.slug}: ${img.pathname} is over 5 MB`);
      }
      assert.doesNotMatch(e.fm + e.body, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/, `${collection}/${e.slug}: an email address`);
    }
  }
  const talks = entries('talks');
  for (const t of talks) {
    const pictures = images(t).length;
    assert.ok(pictures >= 1 && pictures <= 3, `${t.slug}: one to three illustrations, not the deck`);
    assert.equal((t.fm.match(/credit:/g) ?? []).length, pictures, `${t.slug}: credit every illustration`);
  }
});
