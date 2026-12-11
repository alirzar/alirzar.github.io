// Logic for the papers slideshow on Publications (PaperSlides.astro). No DOM here, so
// `npm test` can check it with Node.

/** Index i wrapped into 0..n-1, so "next" after the last slide is the first. */
export function wrapIndex(i: number, n: number): number {
  return ((i % n) + n) % n;
}

/**
 * The slide holding the element a URL hash names, or -1. Each slide lists the ids it
 * holds (its own and its paper title's), so old links such as
 * /publications/#2025-motor-transfer-title still open the right paper.
 */
export function slideForHash(hash: string, idsPerSlide: string[][]): number {
  const id = decodeURIComponent(hash.replace(/^#/, ''));
  if (!id) return -1;
  return idsPerSlide.findIndex((ids) => ids.includes(id));
}

/**
 * A finished touch drag as a slide change: +1 (next) for a swipe to the left, -1 for
 * one to the right, 0 for anything shorter than `min` pixels or more vertical than
 * horizontal, which is the page scrolling.
 */
export function swipeStep(dx: number, dy: number, min = 56): -1 | 0 | 1 {
  if (Math.abs(dx) < min || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}

/** Short name for a paper's button, e.g. "Ansari Esfeh et al. 2026". */
export function paperLabel(firstAuthor: string, year: number, label?: string): string {
  if (label) return label;
  const surname = firstAuthor.trim().split(/\s+/).at(-1) ?? firstAuthor;
  return `${surname} et al. ${year}`;
}
