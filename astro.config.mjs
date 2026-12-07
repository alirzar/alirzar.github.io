// @ts-check
import { defineConfig, fontProviders } from 'astro/config';

// https://docs.astro.build/en/reference/configuration-reference/
export default defineConfig({
  // GitHub Pages user site: served from the domain root, so no `base` is set.
  site: 'https://alirzar.github.io',
  output: 'static',
  fonts: [
    {
      // Editorial serif for headings.
      provider: fontProviders.fontsource(),
      name: 'Newsreader',
      cssVariable: '--font-serif',
      weights: ['200 800'],
      styles: ['normal'],
      subsets: ['latin'],
      fallbacks: ['Georgia', 'serif'],
    },
    {
      // Readable sans serif for body text, captions and controls.
      provider: fontProviders.fontsource(),
      name: 'Source Sans 3',
      cssVariable: '--font-sans',
      weights: ['200 900'],
      styles: ['normal', 'italic'],
      subsets: ['latin'],
      fallbacks: ['system-ui', 'sans-serif'],
    },
  ],
});
