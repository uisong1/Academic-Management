import { describe, expect, it } from 'vitest';
import { GET } from '../src/pages/robots.txt';

describe('robots.txt', () => {
  it('API는 막되, 캘린더 앱이 읽는 구독 주소는 연다', async () => {
    const res = await GET({ site: new URL('https://app.test') } as never);
    expect(await res.text()).toBe(
      'User-agent: *\nAllow: /api/feed/\nDisallow: /api/\n\nSitemap: https://app.test/sitemap-index.xml\n',
    );
  });
});
