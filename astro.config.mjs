import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://academic-management.pages.dev',
  output: 'static',
  outDir: './dist',
  // 로그인해서 쓰는 화면은 noindex라 사이트맵에 넣지 않는다.
  integrations: [react(), sitemap({ filter: (page) => new URL(page).pathname !== '/app/' })],
});
