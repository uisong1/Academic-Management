import type { APIRoute } from 'astro';

// 앱 화면은 여기서 막지 않는다. 막으면 검색 로봇이 noindex를 읽지 못한다.
export const GET: APIRoute = ({ site }) =>
  // 구독 주소는 캘린더 회사의 로봇이 읽어야 해서 연다. 응답의 X-Robots-Tag가 검색에 올리는 것을 막는다.
  new Response(`User-agent: *\nAllow: /api/feed/\nDisallow: /api/\n\nSitemap: ${new URL('/sitemap-index.xml', site)}\n`);
