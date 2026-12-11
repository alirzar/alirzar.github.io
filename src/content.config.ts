import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const licence = z.object({ name: z.string(), url: z.url() });

// One folder per paper: src/content/publications/<slug>/index.md, with its figure
// image beside it. The Publications page shows them as a slideshow, by `order`
// (1 = first): Ali's first-author papers first, then the others, newest first.
const publications = defineCollection({
  loader: glob({ base: './src/content/publications', pattern: '*/index.md' }),
  schema: ({ image }) =>
    z.object({
      order: z.number().int().positive(),
      title: z.string(),
      authors: z.array(z.string()).min(1),
      year: z.number().int(),
      journal: z.string(),
      // A short name for the slideshow's buttons, e.g. "J Neurosci". Defaults to journal.
      journalShort: z.string().optional(),
      // The slideshow's name for the paper. Defaults to "<first author's last word> et al. <year>".
      label: z.string().optional(),
      // A preprint is labelled as not peer reviewed.
      preprint: z.boolean().default(false),
      volume: z.string().optional(),
      issue: z.string().optional(),
      articleNumber: z.string().optional(),
      doi: z.string(),
      // The paper on the journal's site. The site hosts no paper PDFs.
      paperUrl: z.url(),
      // Only where a repository holds this paper's own code.
      codeUrl: z.url().optional(),
      figure: z.object({
        // Figure and panel numbers as the paper prints them, e.g. "Fig 6A–B".
        label: z.string(),
        // A PNG cut from the published figure, or the whole figure taken out of the
        // journal's PDF unchanged (see scripts/figures/make_figures.py).
        image: image(),
        // Optional: the same pieces stacked for phones (shown below 40rem wide).
        narrowImage: image().optional(),
        // How wide `image` is printed in the paper, in cm (make_figures.py prints it).
        // The page shows every figure at the same multiple of its printed size.
        printWidth: z.number().min(2).max(25),
        // The complete figure, unchanged (required by no-derivatives licences).
        whole: z.boolean().default(false),
        alt: z.string(),
        // One to three sentences a newcomer can read next to the image.
        caption: z.string(),
        // What was cut or moved, so readers know how it differs from the published figure.
        adaptation: z.string(),
        credit: z.string(),
        licence,
        // The figure, or for whole figures the paper, on the journal's site.
        sourceUrl: z.url(),
      }),
    }),
});

// One folder per poster: src/content/posters/<slug>/index.md, with the poster as an
// image (scripts/posters/make_posters.py). The body is its short description.
const posters = defineCollection({
  loader: glob({ base: './src/content/posters', pattern: '*/index.md' }),
  schema: ({ image }) =>
    z.object({
      order: z.number().int().positive(),
      title: z.string(),
      authors: z.array(z.string()).min(1),
      // Where it was shown, oldest first.
      meetings: z.array(z.object({ name: z.string(), year: z.number().int() })).min(1),
      image: image(),
      alt: z.string(),
      // The published paper the poster became, if any.
      paperDoi: z.string().optional(),
    }),
});

// One folder per talk: src/content/talks/<slug>/index.md. A summary and a few
// illustrations from the slides, each matched to a published figure; never the
// deck or the speaker notes (scripts/talks/extract_talk_figures.py).
const talks = defineCollection({
  loader: glob({ base: './src/content/talks', pattern: '*/index.md' }),
  schema: ({ image }) =>
    z.object({
      order: z.number().int().positive(),
      title: z.string(),
      meeting: z.string(),
      place: z.string(),
      date: z.string(),
      paperDoi: z.string().optional(),
      illustrations: z
        .array(
          z.object({
            image: image(),
            alt: z.string(),
            caption: z.string(),
            // Which published figure it is, and how it differs.
            credit: z.string(),
            adaptation: z.string(),
            licence,
            sourceUrl: z.url(),
          }),
        )
        .min(1)
        .max(3),
    }),
});

export const collections = { publications, posters, talks };
