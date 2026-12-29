import type { APIRoute } from 'astro';

// 앱 화면은 여기서 막지 않는다. 막으면 검색 로봇이 noindex를 읽지 못한다.
export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *\nDisallow: /api/\n\nSitemap: ${new URL('/sitemap-index.xml', site)}\n`);
