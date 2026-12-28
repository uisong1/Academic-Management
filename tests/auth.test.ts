import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleApi } from '../functions/_lib/app';
import { sha256Hex } from '../functions/_lib/crypto';
import { ORIGIN, cookieOf, createTestApi, randomHex } from './helpers/api';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const EMAIL = 'a@example.com';

let api: Awaited<ReturnType<typeof createTestApi>>;
beforeEach(async () => { api = await createTestApi(); });
afterEach(async () => { await api.dispose(); });

const signup = (body: Record<string, unknown>) =>
  api.call('POST', '/api/auth/signup', { body: { email: EMAIL, authKey: randomHex(), ...body } });
const login = (email: string, authKey: string, options: { now?: number; ip?: string } = {}) =>
  api.call('POST', '/api/auth/login', { body: { email, authKey }, ...options });
const reset = (email: string, recoveryCode: string, authKey: string) =>
  api.call('POST', '/api/auth/reset', { body: { email, recoveryCode, authKey } });
const me = (cookie: string, now?: number) => api.call('GET', '/api/me', { cookie, now });
const userCount = async () =>
  (await api.db.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>())!.n;
const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;
const expectError = async (res: Response, status: number, code: string) => {
  expect(res.status).toBe(status);
  expect(res.headers.get('Cache-Control')).toBe('no-store');
  expect(await errorOf(res)).toBe(code);
};

describe('가입', () => {
  it('닫혀 있으면 초대 코드 없이는 403이고 사용자가 생기지 않는다', async () => {
    await expectError(await signup({}), 403, 'signup_closed');
    await expectError(await signup({ inviteCode: 'no-such-code' }), 403, 'signup_closed');
    expect(await userCount()).toBe(0);
  });

  it('닫혀 있으면 초대 코드가 있어도 @example.com만 된다', async () => {
    const inviteCode = await api.addInvite();
    await expectError(await signup({ email: 'a@naver.com', inviteCode }), 403, 'signup_closed');
    await expectError(await signup({ email: 'a@example.com.evil.kr', inviteCode }), 403, 'signup_closed');
    expect(await userCount()).toBe(0);
  });

  it('만료된 코드와 이미 쓴 코드는 403이다', async () => {
    const expired = await api.addInvite();
    await api.db.prepare('UPDATE signup_invites SET expires_at = ?').bind(Date.now() - 1).run();
    await expectError(await signup({ inviteCode: expired }), 403, 'signup_closed');

    const inviteCode = await api.addInvite();
    expect((await signup({ inviteCode })).status).toBe(201);
    await expectError(await signup({ email: 'b@example.com', inviteCode }), 403, 'signup_closed');
    expect(await userCount()).toBe(1);
  });

  it('같은 코드로 동시에 두 번 가입하면 하나만 성공한다', async () => {
    const inviteCode = await api.addInvite();
    const results = await Promise.all([
      signup({ email: 'a@example.com', inviteCode }),
      signup({ email: 'b@example.com', inviteCode }),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 403]);
    expect(await userCount()).toBe(1);
  });

  it('초대 가입은 is_test=1이고, 이메일은 다듬어 저장한다', async () => {
    const res = await signup({ email: '  A@Example.COM ', inviteCode: await api.addInvite() });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      user: { email: EMAIL },
      recoveryCode: expect.stringMatching(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/),
    });
    expect(await api.db.prepare('SELECT email, is_test FROM users').first()).toEqual({ email: EMAIL, is_test: 1 });
  });

  it('SIGNUP_OPEN="true"면 초대 코드 없이 가입되고 is_test=0이다', async () => {
    api.env.SIGNUP_OPEN = 'true';
    expect((await signup({ email: 'a@naver.com' })).status).toBe(201);
    expect(await api.db.prepare('SELECT is_test FROM users').first()).toEqual({ is_test: 0 });
  });

  it('이미 있는 이메일은 409이고 초대 코드는 남는다', async () => {
    await api.signup(EMAIL);
    const inviteCode = await api.addInvite();
    await expectError(await signup({ inviteCode }), 409, 'email_taken');
    expect((await signup({ email: 'b@example.com', inviteCode })).status).toBe(201);
  });

  it.each([
    ['이메일 모양이 아님', { email: 'not-an-email' }],
    ['254자를 넘는 이메일', { email: `${'a'.repeat(250)}@example.com` }],
    ['authKey가 짧음', { authKey: 'abc' }],
    ['authKey가 대문자', { authKey: 'A'.repeat(64) }],
    ['authKey가 없음', { authKey: undefined }],
  ])('%s → 400', async (_name, body) => {
    api.env.SIGNUP_OPEN = 'true';
    await expectError(await signup(body), 400, 'bad_request');
  });
});

describe('로그인과 세션', () => {
  it('가입 → 로그아웃 → 이전 쿠키는 401 → 다시 로그인하면 200', async () => {
    const { cookie, authKey } = await api.signup(EMAIL);
    const first = await me(cookie);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ user: { email: EMAIL } });

    const out = await api.call('POST', '/api/auth/logout', { cookie });
    expect(out.status).toBe(204);
    expect(out.headers.get('Set-Cookie')).toContain('Max-Age=0');
    await expectError(await me(cookie), 401, 'unauthenticated');

    const again = await login(EMAIL, authKey);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ user: { email: EMAIL } });
    expect((await me(cookieOf(again))).status).toBe(200);
  });

  it('틀린 authKey와 없는 이메일은 응답이 똑같다', async () => {
    await api.signup(EMAIL);
    const wrong = await login(EMAIL, randomHex());
    const unknown = await login('nobody@example.com', randomHex());
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    const body = await wrong.text();
    expect(await unknown.text()).toBe(body);
    expect(body).toContain('bad_credentials');
  });

  it('쿠키는 __Host- 접두사와 보안 속성을 갖는다', async () => {
    const { authKey } = await api.signup(EMAIL);
    const header = (await login(EMAIL, authKey)).headers.get('Set-Cookie')!;
    expect(header).toMatch(/^__Host-session=[0-9a-f]{64}; /);
    for (const part of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=2592000']) {
      expect(header.split('; ')).toContain(part);
    }
  });

  it('30일이 지난 세션은 401이다', async () => {
    const { cookie } = await api.signup(EMAIL);
    expect((await me(cookie, Date.now() + 29 * DAY)).status).toBe(200);
    await expectError(await me(cookie, Date.now() + 30 * DAY), 401, 'unauthenticated');
  });

  it('DB에는 비밀번호 키, 세션 토큰, 복구 코드, 초대 코드 원문이 없다', async () => {
    const inviteCode = await api.addInvite();
    const authKey = randomHex();
    const res = await signup({ authKey, inviteCode });
    const { recoveryCode } = (await res.json()) as { recoveryCode: string };
    const token = cookieOf(res).split('=')[1]!;
    await login(EMAIL, randomHex());

    const { results: tables } = await api.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'")
      .all<{ name: string }>();
    const names = (tables as { name: string }[]).map((t) => t.name);
    expect(names.sort()).toEqual(['auth_attempts', 'sessions', 'signup_invites', 'users']);
    const rows = await Promise.all(names.map((name) => api.db.prepare(`SELECT * FROM ${name}`).all()));
    const dump = JSON.stringify(rows);

    expect(dump).toContain(EMAIL);
    for (const secret of [authKey, token, recoveryCode, recoveryCode.replaceAll('-', ''), inviteCode]) {
      expect(dump).not.toContain(secret);
    }
  });

  it('사용자를 지우면 세션도 함께 지워진다', async () => {
    await api.signup(EMAIL);
    await api.db.prepare('DELETE FROM users').run();
    expect(await api.db.prepare('SELECT COUNT(*) AS n FROM sessions').first()).toEqual({ n: 0 });
  });
});

describe('복구 코드', () => {
  it('비밀번호를 바꾸면 이전 세션, 이전 authKey, 쓴 코드가 막히고 새 코드는 된다', async () => {
    const { cookie, authKey, recoveryCode } = await api.signup(EMAIL);
    const newKey = randomHex();
    const res = await reset(EMAIL, ` ${recoveryCode.toLowerCase().replaceAll('-', ' ')} `, newKey);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { email: string }; recoveryCode: string };
    expect(body.user).toEqual({ email: EMAIL });
    expect(body.recoveryCode).not.toBe(recoveryCode);

    await expectError(await me(cookie), 401, 'unauthenticated');
    expect((await me(cookieOf(res))).status).toBe(200);
    await expectError(await login(EMAIL, authKey), 401, 'bad_credentials');
    expect((await login(EMAIL, newKey)).status).toBe(200);
    await expectError(await reset(EMAIL, recoveryCode, randomHex()), 401, 'bad_recovery');
    expect((await reset(EMAIL, body.recoveryCode, randomHex())).status).toBe(200);
  });

  it('같은 코드로 동시에 두 번 바꾸면 하나만 성공한다', async () => {
    const { recoveryCode } = await api.signup(EMAIL);
    const results = await Promise.all([
      reset(EMAIL, recoveryCode, randomHex()),
      reset(EMAIL, recoveryCode, randomHex()),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 401]);
  });

  it('틀린 코드와 없는 이메일은 응답이 똑같다', async () => {
    await api.signup(EMAIL);
    const wrong = await reset(EMAIL, '0000-0000', randomHex());
    const unknown = await reset('nobody@example.com', '0000-0000', randomHex());
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    const body = await wrong.text();
    expect(await unknown.text()).toBe(body);
    expect(body).toContain('bad_recovery');
  });
});

describe('실패 제한', () => {
  it('이메일당 11번째는 맞는 authKey여도 429이고, 15분 뒤에는 200이다', async () => {
    const { authKey } = await api.signup(EMAIL);
    const now = Date.now();
    for (let i = 0; i < 10; i++) {
      expect((await login(EMAIL, randomHex(), { now, ip: `198.51.100.${i}` })).status).toBe(401);
    }
    await expectError(await login(EMAIL, authKey, { now }), 429, 'too_many_attempts');
    await expectError(await login(EMAIL, authKey, { now: now + 14 * MINUTE }), 429, 'too_many_attempts');
    expect((await login(EMAIL, authKey, { now: now + 15 * MINUTE })).status).toBe(200);
  });

  it('성공하면 이메일 횟수가 0부터 다시 시작한다', async () => {
    const { authKey } = await api.signup(EMAIL);
    for (let i = 0; i < 9; i++) await login(EMAIL, randomHex());
    expect((await login(EMAIL, authKey)).status).toBe(200);
    for (let i = 0; i < 10; i++) expect((await login(EMAIL, randomHex())).status).toBe(401);
  });

  it('IP당 31번째 실패는 429이고, 성공한 요청은 세지 않는다', async () => {
    const { authKey } = await api.signup(EMAIL);
    for (let i = 0; i < 5; i++) expect((await login(EMAIL, authKey)).status).toBe(200);
    for (let i = 0; i < 30; i++) expect((await login(`u${i}@example.com`, randomHex())).status).toBe(401);
    await expectError(await login('u30@example.com', randomHex()), 429, 'too_many_attempts');
    expect((await login(EMAIL, authKey, { ip: '198.51.100.7' })).status).toBe(200);
  });

  it('동시에 몰려도 10번까지만 확인한다', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => login(EMAIL, randomHex())));
    expect(results.filter((res) => res.status === 401)).toHaveLength(10);
    expect(results.filter((res) => res.status === 429)).toHaveLength(10);
  });

  it('복구 코드 확인에도 적용한다', async () => {
    for (let i = 0; i < 10; i++) expect((await reset(EMAIL, '0000', randomHex())).status).toBe(401);
    await expectError(await reset(EMAIL, '0000', randomHex()), 429, 'too_many_attempts');
  });

  it('초대 코드 확인에도 적용한다', async () => {
    for (let i = 0; i < 10; i++) expect((await signup({ inviteCode: 'guess' })).status).toBe(403);
    await expectError(await signup({ inviteCode: await api.addInvite() }), 429, 'too_many_attempts');
  });

  it('지난 창의 행은 지운다', async () => {
    const now = Date.now();
    await login(EMAIL, randomHex(), { now });
    await login('b@example.com', randomHex(), { now: now + 15 * MINUTE, ip: '198.51.100.1' });
    const keys = await api.db.prepare('SELECT key FROM auth_attempts').all<{ key: string }>();
    expect(keys.results).toHaveLength(2);
    expect((keys.results as { key: string }[]).map((r) => r.key)).not.toContain(await sha256Hex(`email:${EMAIL}`));
  });
});

describe('요청 검사와 오류', () => {
  const body = { email: EMAIL, authKey: 'a'.repeat(64) };

  it.each(['POST', 'PATCH', 'DELETE'])('%s는 Origin이 없거나 다르면 403이다', async (method) => {
    for (const origin of [null, 'https://evil.example', `${ORIGIN}.evil.example`]) {
      await expectError(await api.call(method, '/api/auth/login', { body, origin }), 403, 'bad_origin');
    }
  });

  it.each(['{oops', '[1]', 'null', '"text"', ''])('객체가 아닌 본문 %j는 400이다', async (raw) => {
    await expectError(await api.call('POST', '/api/auth/login', { body: raw }), 400, 'bad_request');
  });

  it('64KB를 넘는 본문은 413이다', async () => {
    const big = { ...body, pad: 'x'.repeat(64 * 1024) };
    await expectError(await api.call('POST', '/api/auth/login', { body: big }), 413, 'too_large');
  });

  it('없는 주소는 404다', async () => {
    await expectError(await api.call('GET', '/api/nothing'), 404, 'not_found');
    await expectError(await api.call('GET', '/api/auth/login'), 404, 'not_found');
    await expectError(await api.call('GET', '/api/constructor'), 404, 'not_found');
  });

  it('DB 오류는 500이고 내부 메시지를 드러내지 않는다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const DB = { prepare: () => { throw new Error('내부 정보'); } } as unknown as typeof api.db;
    const res = await handleApi(
      new Request(`${ORIGIN}/api/me`, { headers: { Cookie: `__Host-session=${'a'.repeat(64)}` } }),
      { DB },
    );
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).toContain('internal');
    expect(text).not.toContain('내부 정보');
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
