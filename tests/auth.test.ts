import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleApi } from '../functions/_lib/app';
import { sha256Hex } from '../functions/_lib/crypto';
import * as db from '../functions/_lib/db/accounts';
import { ORIGIN, cookieOf, createTestApi, randomHex } from './helpers/api';

vi.mock('../shared/legal', () => ({ LEGAL_DATE: '2027-01-02' }));

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const EMAIL = 'a@example.com';
const AGREED = { agreeTerms: true, over14: true };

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

  it('닫혀 있을 때의 거절은 모두 같은 안내를 주고, 초대 코드가 맞는지는 드러내지 않는다', async () => {
    const inviteCode = await api.addInvite();
    const bodies = await Promise.all(
      [
        {},
        { inviteCode: 'no-such-code' },
        { email: 'a@naver.com', inviteCode },
        { email: 'a@naver.com', inviteCode: 'no-such-code' },
      ].map(async (body) => (await signup(body)).text()),
    );
    expect(new Set(bodies).size).toBe(1);
    expect(JSON.parse(bodies[0]!)).toMatchObject({ error: { code: 'signup_closed' } });
    expect(JSON.parse(bodies[0]!).error.message).toBe('지금은 가입을 받지 않아요. 초대 코드가 있다면 코드와 이메일을 확인해 주세요.');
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

  it('SIGNUP_OPEN="true"면 초대 코드 없이 가입되고, 동의한 때와 약관 시행일을 남긴다', async () => {
    api.env.SIGNUP_OPEN = 'true';
    const now = Date.now() + 1234;
    const body = { email: 'a@naver.com', authKey: randomHex(), ...AGREED };
    expect((await api.call('POST', '/api/auth/signup', { body, now })).status).toBe(201);
    expect(await api.db.prepare('SELECT is_test, agreed_at, terms_date FROM users').first()).toEqual({
      is_test: 0,
      agreed_at: now,
      terms_date: '2027-01-02',
    });
  });

  it.each([
    ['둘 다 없음', {}],
    ['약관만', { agreeTerms: true }],
    ['나이만', { over14: true }],
    ['참이 아닌 값', { agreeTerms: 'true', over14: 1 }],
    ['초대 코드가 있음', { inviteCode: 'x' }],
  ])('열려 있을 때 동의가 빠지면 400이고 아무것도 쓰지 않는다: %s', async (_name, body) => {
    api.env.SIGNUP_OPEN = 'true';
    const res = await signup(body);
    await expectError(res, 400, 'consent_required');
    expect(await userCount()).toBe(0);
    expect(await api.db.prepare('SELECT COUNT(*) AS n FROM auth_attempts').first()).toEqual({ n: 0 });
  });

  it('초대 가입은 동의 없이 되고, 동의한 것으로 적지 않는다', async () => {
    const inviteCode = await api.addInvite();
    expect((await signup({ inviteCode, ...AGREED })).status).toBe(201);
    expect(await api.db.prepare('SELECT agreed_at, terms_date FROM users').first()).toEqual({ agreed_at: null, terms_date: null });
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
    await expectError(await signup({ ...AGREED, ...body }), 400, 'bad_request');
  });
});

describe('로그인과 세션', () => {
  it('가입 → 로그아웃 → 이전 쿠키는 401 → 다시 로그인하면 200', async () => {
    const { cookie, authKey } = await api.signup(EMAIL);
    const first = await me(cookie);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ user: { email: EMAIL }, imports: { used: 0, limit: 5 }, pass: null, feed: null, billing: { available: false, purchase: null } });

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
    for (const part of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=15552000']) {
      expect(header.split('; ')).toContain(part);
    }
  });

  it('30일이 지난 세션은 401이다', async () => {
    const { cookie } = await api.signup(EMAIL);
    // /api/me는 로그인을 늘리므로 다른 주소로 본다.
    const items = (now: number) => api.call('GET', '/api/items', { cookie, now });
    expect((await items(Date.now() + 29 * DAY)).status).toBe(200);
    await expectError(await items(Date.now() + 30 * DAY), 401, 'unauthenticated');
  });

  describe('연장', () => {
    const sessions = async () =>
      (await api.db.prepare('SELECT token_hash, created_at, expires_at FROM sessions ORDER BY created_at').all())
        .results as { token_hash: string; created_at: number; expires_at: number }[];

    it('15일보다 적게 남았을 때 /api/me가 같은 로그인을 30일로 늘리고, 쿠키는 다시 보내지 않는다', async () => {
      const { cookie } = await api.signup(EMAIL);
      const [before] = await sessions();
      const end = before!.expires_at;

      expect((await me(cookie, end - 15 * DAY)).headers.get('Set-Cookie')).toBeNull();
      expect(await sessions()).toEqual([before]);

      const now = end - 15 * DAY + 1;
      const res = await me(cookie, now);
      // 늦게 도착한 응답이 그 사이에 새로 로그인한 쿠키를 덮으면 안 된다.
      expect(res.headers.get('Set-Cookie')).toBeNull();
      expect(await sessions()).toEqual([{ ...before, expires_at: now + 30 * DAY }]);
      expect((await me(cookie, end + DAY)).status).toBe(200);
    });

    it('계속 써도 처음 로그인한 때부터 180일이 되면 끝나고, 마지막에는 더 쓰지 않는다', async () => {
      const { cookie, authKey } = await api.signup(EMAIL);
      const start = (await sessions())[0]!.created_at;
      const cap = start + 180 * DAY;
      for (let day = 10; day < 180; day += 10) expect((await me(cookie, start + day * DAY)).status).toBe(200);
      const [last] = await sessions();
      expect(last).toMatchObject({ created_at: start, expires_at: cap });
      await api.db.prepare("CREATE TRIGGER fail BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, '또 씀'); END").run();
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      expect((await me(cookie, cap - 1)).status).toBe(200);
      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
      await expectError(await me(cookie, cap), 401, 'unauthenticated');
      expect((await me(cookieOf(await login(EMAIL, authKey, { now: cap })), cap)).status).toBe(200);
    });

    it('만료됐거나 로그아웃한 로그인은 늘리지 않고, 다른 로그인도 그대로다', async () => {
      const { cookie, authKey } = await api.signup(EMAIL);
      const other = cookieOf(await login(EMAIL, authKey));
      await api.call('POST', '/api/auth/logout', { cookie: other });
      const [before] = await sessions();
      const end = before!.expires_at;
      for (const [who, now] of [[cookie, end], [cookie, end + DAY], [other, end - DAY]] as const) {
        const res = await me(who, now);
        expect(res.headers.get('Set-Cookie')).toBeNull();
        await expectError(res, 401, 'unauthenticated');
      }
      expect(await sessions()).toEqual([before]);
    });

    it('확인한 뒤 늘리기 전에 지워진 로그인은 되살아나지 않고 쿠키도 주지 않는다', async () => {
      const { cookie } = await api.signup(EMAIL);
      const { token_hash, expires_at } = (await sessions())[0]!;
      const extend = (now: number) => db.extendSession(api.db, token_hash, now, now + 15 * DAY, now + 30 * DAY, 180 * DAY);
      expect(await extend(expires_at)).toBe(false);
      await api.call('POST', '/api/auth/logout', { cookie });
      expect(await extend(expires_at - DAY)).toBe(false);
      expect(await sessions()).toEqual([]);
    });

    it('늘리지 못해도 앱은 열린다', async () => {
      const { cookie } = await api.signup(EMAIL);
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await api.db.prepare("CREATE TRIGGER fail BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, 'boom'); END").run();
      const res = await me(cookie, Date.now() + 20 * DAY);
      expect([res.status, res.headers.get('Set-Cookie')]).toEqual([200, null]);
      log.mockRestore();
    });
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
    expect(names.sort()).toEqual(['auth_attempts', 'billing_setup', 'calendar_feeds', 'courses', 'daily_counts', 'imports', 'items', 'passes', 'purchases', 'push_subscriptions', 'reminder_log', 'reminder_settings', 'sessions', 'signup_invites', 'user_milestones', 'users', 'write_counts']);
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

  it('복구에 성공하면 잠긴 로그인 횟수도 풀린다', async () => {
    const { recoveryCode } = await api.signup(EMAIL);
    for (let i = 0; i < 10; i++) await login(EMAIL, randomHex());
    await expectError(await login(EMAIL, randomHex()), 429, 'too_many_attempts');
    const newKey = randomHex();
    expect((await reset(EMAIL, recoveryCode, newKey)).status).toBe(200);
    expect((await login(EMAIL, newKey)).status).toBe(200);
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

  it('가입, 로그인, 복구의 IP 횟수는 서로 영향을 주지 않는다', async () => {
    const { authKey, recoveryCode } = await api.signup(EMAIL);
    api.env.SIGNUP_OPEN = 'true';
    for (let i = 0; i < 29; i++) expect((await signup({ ...AGREED, email: `s${i}@example.com` })).status).toBe(201);
    await expectError(await signup({ ...AGREED, email: 'more@example.com' }), 429, 'too_many_attempts');
    for (let i = 0; i < 30; i++) await login(`u${i}@example.com`, randomHex());
    await expectError(await login(EMAIL, authKey), 429, 'too_many_attempts');
    expect((await reset(EMAIL, recoveryCode, randomHex())).status).toBe(200);
  });

  it('막힌 시도는 횟수를 더 쓰지 않는다', async () => {
    for (let i = 0; i < 40; i++) await login(`u${i}@example.com`, randomHex());
    const { results } = await api.db.prepare('SELECT count FROM auth_attempts ORDER BY count DESC').all();
    expect((results as { count: number }[]).map(({ count }) => count)).toEqual([30, ...Array(30).fill(1)]);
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
    expect((keys.results as { key: string }[]).map((r) => r.key)).not.toContain(await sha256Hex(`login:${EMAIL}`));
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

/** release를 부를 때까지 본문이 도착하지 않는 요청. */
function slowBody(data: unknown) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      await gate;
      controller.enqueue(new TextEncoder().encode(JSON.stringify(data)));
      controller.close();
    },
  });
  return { stream, release };
}

describe('느린 본문', () => {
  it('본문을 늦게 보내도 횟수는 확인하는 때의 시각으로 센다', async () => {
    let time = Date.now();
    const clock = () => time;
    const pending = Array.from({ length: 12 }, () => {
      const { stream, release } = slowBody({ email: EMAIL, authKey: randomHex() });
      return { release, response: api.call('POST', '/api/auth/login', { body: stream, now: clock }) };
    });
    time += 20 * MINUTE;
    const statuses: number[] = [];
    for (const [i, { release, response }] of pending.entries()) {
      release();
      statuses.push((await response).status);
      // 사이에 끼는 다른 요청이 지난 창의 행을 지운다.
      await login(`other${i}@example.com`, randomHex(), { now: time, ip: '198.51.100.9' });
    }
    expect(statuses).toEqual([...Array(10).fill(401), 429, 429]);
  });

  it('초대 코드 만료도 본문을 다 읽은 때를 기준으로 본다', async () => {
    const inviteCode = await api.addInvite();
    let time = Date.now();
    const { stream, release } = slowBody({ email: EMAIL, authKey: randomHex(), inviteCode });
    const response = api.call('POST', '/api/auth/signup', { body: stream, now: () => time });
    time += 2 * 60 * MINUTE;
    release();
    await expectError(await response, 403, 'signup_closed');
    expect(await userCount()).toBe(0);
  });
});

describe('IPv6는 /64로 센다', () => {
  const failTimes = async (count: number, ip: (i: number) => string) => {
    for (let i = 0; i < count; i++) {
      expect((await login(`u${i}@example.com`, randomHex(), { ip: ip(i) })).status).toBe(401);
    }
  };
  const statusFrom = async (ip: string) => (await login('last@example.com', randomHex(), { ip })).status;

  it('같은 /64의 주소는 횟수를 함께 쓰고 다른 /64는 따로 쓴다', async () => {
    await failTimes(30, (i) => `2001:db8:1:2::${(i + 1).toString(16)}`);
    expect(await statusFrom('2001:0DB8:0001:0002:ffff:ffff:ffff:ffff')).toBe(429);
    expect(await statusFrom('2001:db8:1:3::1')).toBe(401);
  });

  it('::가 앞쪽 64비트에 걸쳐도 같게 읽는다', async () => {
    await failTimes(30, (i) => `2001:db8::${(i + 1).toString(16)}`);
    expect(await statusFrom('2001:db8:0:0:1:2:3:4')).toBe(429);
    expect(await statusFrom('2001:db8:0:1::1')).toBe(401);
  });

  it('IPv4를 품은 주소는 그 IPv4 하나로 센다', async () => {
    await failTimes(30, () => '::ffff:198.51.100.1');
    expect(await statusFrom('198.51.100.1')).toBe(429);
    expect(await statusFrom('::ffff:c633:6401')).toBe(429);
    expect(await statusFrom('::ffff:198.51.100.2')).toBe(401);
  });
});

describe('횟수 되돌리기', () => {
  const WINDOW = 15 * MINUTE;
  const row = () => api.db.prepare('SELECT count, window_start FROM auth_attempts').first();

  it('같은 창의 행만 빼고, 0 아래로 내려가지 않는다', async () => {
    const first = await db.addAttempt(api.db, 'k', 1000, WINDOW, 2);
    expect(first).toEqual({ count: 1, windowStart: 1000 });
    await db.addAttempt(api.db, 'k', 1000 + WINDOW, WINDOW, 2);
    await db.removeAttempt(api.db, 'k', first!.windowStart);
    expect(await row()).toEqual({ count: 1, window_start: 1000 + WINDOW });
    await db.removeAttempt(api.db, 'k', 1000 + WINDOW);
    await db.removeAttempt(api.db, 'k', 1000 + WINDOW);
    expect(await row()).toEqual({ count: 0, window_start: 1000 + WINDOW });
  });
});

it('확인하는 사이에 비밀번호가 바뀐 로그인은 401이고 쿠키가 없다', async () => {
  const { authKey } = await api.signup(EMAIL);
  const real = api.db;
  api.env.DB = {
    batch: real.batch.bind(real),
    prepare: (sql: string) => {
      const statement = real.prepare(sql);
      if (!sql.startsWith('SELECT id, pw_salt')) return statement;
      return {
        bind: (...values: unknown[]) => ({
          first: async () => {
            const user = await statement.bind(...values).first();
            await real.prepare("UPDATE users SET pw_hash = 'changed'").run();
            return user;
          },
        }),
      };
    },
  } as unknown as typeof real;
  const res = await login(EMAIL, authKey);
  await expectError(res, 401, 'bad_credentials');
  expect(res.headers.get('Set-Cookie')).toBeNull();
});

describe('비밀번호 변경과 세션 생성은 함께 된다', () => {
  const failOn = (event: string) =>
    api.db.prepare(`CREATE TRIGGER fail BEFORE ${event} BEGIN SELECT RAISE(ABORT, 'boom'); END`).run();
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { log = vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { log.mockRestore(); });

  it('가입에서 세션을 못 만들면 사용자도 없고 초대 코드도 남는다', async () => {
    const inviteCode = await api.addInvite();
    await failOn('INSERT ON sessions');
    expect((await signup({ inviteCode })).status).toBe(500);
    expect(await userCount()).toBe(0);
    expect(await api.db.prepare('SELECT used_at FROM signup_invites').first()).toEqual({ used_at: null });
  });

  it('공개 가입에서 세션을 못 만들면 사용자도 없다', async () => {
    api.env.SIGNUP_OPEN = 'true';
    await failOn('INSERT ON sessions');
    expect((await signup(AGREED)).status).toBe(500);
    expect(await userCount()).toBe(0);
  });

  it('복구에서 세션을 못 만들면 이전 비밀번호와 코드가 그대로다', async () => {
    const { authKey, recoveryCode } = await api.signup(EMAIL);
    await failOn('INSERT ON sessions');
    expect((await reset(EMAIL, recoveryCode, randomHex())).status).toBe(500);
    await api.db.prepare('DROP TRIGGER fail').run();
    expect((await login(EMAIL, authKey)).status).toBe(200);
    expect((await reset(EMAIL, recoveryCode, randomHex())).status).toBe(200);
  });

  it('횟수 정리가 실패해도 가입과 복구는 새 코드를 돌려준다', async () => {
    await failOn('DELETE ON auth_attempts');
    const signed = await signup({ inviteCode: await api.addInvite() });
    expect(signed.status).toBe(201);
    const { recoveryCode } = (await signed.json()) as { recoveryCode: string };
    const changed = await reset(EMAIL, recoveryCode, randomHex());
    expect(changed.status).toBe(200);
    expect(await changed.json()).toHaveProperty('recoveryCode');
    expect((await me(cookieOf(changed))).status).toBe(200);
  });
});

it('로그인이 막혀도 복구는 된다', async () => {
  const { recoveryCode } = await api.signup(EMAIL);
  for (let i = 0; i < 10; i++) await login(EMAIL, randomHex());
  await expectError(await login(EMAIL, randomHex()), 429, 'too_many_attempts');
  expect((await reset(EMAIL, recoveryCode, randomHex())).status).toBe(200);
});

it('로그인하면 만료된 세션을 지우고 최신 20개만 남긴다', async () => {
  const { authKey } = await api.signup(EMAIL);
  await api.signup('b@example.com');
  const userId = (await api.db.prepare('SELECT id FROM users WHERE email = ?').bind(EMAIL).first<{ id: string }>())!.id;
  const now = Date.now();
  const add = (hash: string, createdAt: number, expiresAt: number) =>
    api.db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').bind(hash, userId, createdAt, expiresAt).run();
  await add('expired', now - MINUTE, now - 1);
  for (let i = 0; i < 25; i++) await add(`s${i}`, now - DAY + i, now + DAY);

  const res = await login(EMAIL, authKey, { now: now + 1000 });
  const { results } = await api.db.prepare('SELECT token_hash FROM sessions WHERE user_id = ?').bind(userId).all();
  const hashes = (results as { token_hash: string }[]).map((r) => r.token_hash);
  expect(hashes).toHaveLength(20);
  expect(hashes).not.toContain('expired');
  // 방금 만든 것, 가입 때 만든 것, 그다음 최신 18개(s7~s24).
  expect(hashes).not.toContain('s6');
  expect(hashes).toContain('s7');
  expect((await me(cookieOf(res))).status).toBe(200);
  expect(await api.db.prepare('SELECT COUNT(*) AS n FROM sessions').first()).toEqual({ n: 21 });
});

it('Content-Length가 없어도 64KB를 넘으면 그만 읽고 413이다', async () => {
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 1;
      controller.enqueue(new Uint8Array(16 * 1024));
      if (sent === 1000) controller.close();
    },
  });
  await expectError(await api.call('POST', '/api/auth/login', { body: stream }), 413, 'too_large');
  expect(sent).toBeLessThan(20);
});

it('공개 가입은 성공한 것까지 세어 IP당 31번째를 429로 막는다', async () => {
  api.env.SIGNUP_OPEN = 'true';
  for (let i = 0; i < 29; i++) expect((await signup({ ...AGREED, email: `u${i}@example.com` })).status).toBe(201);
  await expectError(await signup({ ...AGREED, email: 'u0@example.com' }), 409, 'email_taken');
  await expectError(await signup({ ...AGREED, email: 'u29@example.com' }), 429, 'too_many_attempts');
  expect(await userCount()).toBe(29);
});
