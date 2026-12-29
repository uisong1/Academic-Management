import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiFailure, api, isUnsure } from '../src/app/api';

const answer = (status: number, body: string | null) =>
  vi.stubGlobal('fetch', async () => new Response(body, { status }));
afterEach(() => vi.unstubAllGlobals());

describe('api 응답 읽기', () => {
  it('2xx인데 본문을 읽지 못하면 처리됐는지 모르는 실패다', async () => {
    answer(201, '<html>로그인하세요</html>');
    const error = await api('POST', '/api/imports', {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiFailure);
    expect((error as ApiFailure).status).toBe(0);
    expect(isUnsure(error)).toBe(true);
  });

  it('본문이 없는 204와 JSON 본문은 그대로 성공이다', async () => {
    answer(204, null);
    await expect(api('POST', '/api/auth/logout')).resolves.toBeUndefined();
    answer(200, '{"items":[]}');
    await expect(api('GET', '/api/items')).resolves.toEqual({ items: [] });
  });

  it('4xx의 읽지 못한 본문은 그 상태 코드로 알린다', async () => {
    answer(403, 'forbidden');
    await expect(api('GET', '/api/me')).rejects.toMatchObject({ status: 403, code: 'internal' });
  });
});
