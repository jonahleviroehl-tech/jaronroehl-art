// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';
import werkbilder from './src/integrations/werkbilder.mjs';

// https://astro.build/config
export default defineConfig({
  site: 'https://jaronroehl-art.de',
  integrations: [werkbilder(), sitemap()],
  vite: {
    plugins: [tailwindcss()],
  },
});
