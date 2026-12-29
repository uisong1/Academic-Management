import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

export default defineConfig({
  site: 'https://academic-management.pages.dev',
  output: 'static',
  outDir: './dist',
  // 지금은 모든 주소가 noindex라 넣을 것이 없어 사이트맵을 만들지 않는다.
  // 랜딩 페이지를 공개하면(noindex를 떼면) 아래 줄로 바꾸고 `import sitemap from '@astrojs/sitemap';`를 더한다.
  // integrations: [react(), sitemap({ filter: (page) => new URL(page).pathname !== '/app/' })],
  integrations: [react()],
});
