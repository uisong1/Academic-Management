import { describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { onRequestGet } from '../functions/api/health';
import { createTestApi } from './helpers/api';

const TABLES = ['imports', 'passes', 'calendar_feeds', 'push_subscriptions', 'reminder_settings', 'reminder_log', 'write_counts', 'purchases', 'billing_setup'];

const call = (first: () => Promise<unknown>, SIGNUP_OPEN?: string, seen: string[] = []) =>
  onRequestGet({ env: { DB: { prepare: (sql: string) => (seen.push(sql), { first }) }, SIGNUP_OPEN } } as never) as Promise<Response>;

describe('GET /api/health', () => {
  it('DB가 답하면 200이고 가입은 기본으로 닫혀 있다', async () => {
    const res = await call(async () => ({ ok: 1 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, db: true, signupOpen: false });
  });

  it('실제 테이블을 묻고, 줄이 없어도 200이다', async () => {
    const seen: string[] = [];
    const res = await call(async () => null, undefined, seen);
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(seen).toHaveLength(1);
    for (const table of TABLES) expect(seen[0]).toContain(`FROM ${table} `);
  });

  it('마이그레이션이 빠진 DB는 503이다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const proxy = await getPlatformProxy<Record<string, unknown>>({ persist: false, remoteBindings: false });
    try {
      const res = (await onRequestGet({ env: proxy.env } as never)) as Response;
      expect(res.status).toBe(503);
    } finally {
      await proxy.dispose();
      log.mockRestore();
    }
  });

  it.each(TABLES)('%s 표만 빠져도 503이고, 다 있으면 200이다', async (table) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const api = await createTestApi();
    try {
      const status = async () => ((await onRequestGet({ env: api.env } as never)) as Response).status;
      expect(await status()).toBe(200);
      await api.db.prepare(`DROP TABLE ${table}`).run();
      expect(await status()).toBe(503);
    } finally {
      await api.dispose();
      log.mockRestore();
    }
  });

  it('users에 동의 칸이 없으면 503이다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const api = await createTestApi();
    try {
      await api.db.prepare('ALTER TABLE users DROP COLUMN agreed_at').run();
      expect(((await onRequestGet({ env: api.env } as never)) as Response).status).toBe(503);
    } finally {
      await api.dispose();
      log.mockRestore();
    }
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
