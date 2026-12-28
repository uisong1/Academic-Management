import { describe, expect, it, vi } from 'vitest';
import { onRequestGet } from '../functions/api/health';

const call = (first: () => Promise<unknown>, SIGNUP_OPEN?: string) =>
  onRequestGet({ env: { DB: { prepare: () => ({ first }) }, SIGNUP_OPEN } } as never) as Promise<Response>;

describe('GET /api/health', () => {
  it('DB가 답하면 200이고 가입은 기본으로 닫혀 있다', async () => {
    const res = await call(async () => ({ ok: 1 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, db: true, signupOpen: false });
  });

  it('DB가 실패하면 503이고 오류 내용을 드러내지 않는다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await call(async () => { throw new Error('내부 정보'); });
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain('내부 정보');
    log.mockRestore();
  });

  it('SIGNUP_OPEN이 정확히 "true"일 때만 가입이 열린다', async () => {
    expect(await (await call(async () => ({ ok: 1 }), 'true')).json()).toMatchObject({ signupOpen: true });
    expect(await (await call(async () => ({ ok: 1 }), '1')).json()).toMatchObject({ signupOpen: false });
  });
});
