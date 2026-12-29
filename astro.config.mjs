import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://academic-management.pages.dev',
  output: 'static',
  outDir: './dist',
  // 화면마다 필요한 인라인 스크립트와 스타일의 해시를 넣은 CSP를 <meta>로 만든다. 'unsafe-inline'은 쓰지 않는다.
  // <meta>로는 못 넣는 frame-ancestors 등 나머지는 public/_headers에 있다. 둘 다 지켜야 통과한다.
  security: { csp: { directives: ["default-src 'self'"] } },
  // 코드 색칠은 style 속성을 써서 CSP에 막힌다. 글의 코드 상자는 색 없이 보인다.
  markdown: { syntaxHighlight: false },
  // 로그인해서 쓰는 화면은 noindex라 사이트맵에 넣지 않는다.
  integrations: [react(), sitemap({ filter: (page) => new URL(page).pathname !== '/app/' })],
});
