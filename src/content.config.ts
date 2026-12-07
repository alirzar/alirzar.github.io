import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// One folder per paper: src/content/publications/<slug>/index.md, with its figure
// image beside it. The Publications page lists entries by `order` (1 = first).
const publications = defineCollection({
  loader: glob({ base: './src/content/publications', pattern: '*/index.md' }),
  schema: ({ image }) =>
    z.object({
      order: z.number().int().positive(),
      title: z.string(),
      authors: z.array(z.string()).min(1),
      year: z.number().int(),
      journal: z.string(),
      volume: z.string().optional(),
      issue: z.string().optional(),
      articleNumber: z.string().optional(),
      doi: z.string(),
      paperUrl: z.url(),
      codeUrl: z.url(),
      figure: z.object({
        // Figure and panel numbers as the paper prints them, e.g. "Fig 6A–B".
        label: z.string(),
        // A PNG cut from the published figure (see scripts/figures/make_figures.py).
        image: image(),
        // Optional: the same pieces stacked for phones (shown below 40rem wide).
        narrowImage: image().optional(),
        alt: z.string(),
        // One or two sentences a newcomer can read next to the image.
        caption: z.string(),
        // What was cut or moved, so readers know how it differs from the published figure.
        adaptation: z.string(),
        credit: z.string(),
        licence: z.object({ name: z.string(), url: z.url() }),
        // The complete published figure on the journal's site.
        sourceUrl: z.url(),
      }),
    }),
});

export const collections = { publications };
