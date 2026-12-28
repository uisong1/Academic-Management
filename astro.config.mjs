import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://academic-management.pages.dev',
  output: 'static',
  outDir: './dist',
  integrations: [react(), sitemap({ filter: (page) => new URL(page).pathname !== '/app/' })],
});
