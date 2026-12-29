import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { countHit } from '../functions/_lib/hit';
import { sourceOf } from '../shared/hit';
import { ORIGIN, createTestApi } from './helpers/api';

let t: Awaited<ReturnType<typeof createTestApi>>;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(() => t.dispose());
beforeEach(() => t.db.prepare('DELETE FROM daily_counts').run());

// 한국 시각으로 2027-03-02 00:30
const NOW = Date.parse('2027-03-01T15:30:00Z');
const PAGES = ['/', '/app/', '/posts/ssu-exam-period/'];

const hit = (body: unknown, { origin = ORIGIN, db = t.db }: { origin?: string | null; db?: typeof t.db } = {}) =>
  countHit(
    new Request(`${ORIGIN}/api/hit`, {
      method: 'POST',
      headers: origin === null ? {} : { Origin: origin },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    {
      ...t.env,
      DB: db,
      ASSETS: { fetch: async (url: string) => new Response(null, { status: PAGES.includes(new URL(url).pathname) ? 200 : 404 }) },
    },
    NOW,
  );
interface Row { day: string; name: string; path: string; source: string; is_test: number; count: number }
const counts = async () => (await t.db.prepare('SELECT * FROM daily_counts ORDER BY name, path, is_test').all()).results as Row[];
const signups = async () =>
  (await t.db.prepare("SELECT name, is_test, count FROM daily_counts WHERE path = '' ORDER BY name").all()).results as Pick<Row, 'name' | 'is_test' | 'count'>[];

describe('방문 세기', () => {
  it('한국 날짜별로 더하고 시험 방문은 따로 센다', async () => {
    const visit = { name: 'visit', path: '/', source: 'naver' };
    await hit(visit);
    await hit(visit);
    await hit({ ...visit, test: true });
    const row = { day: '2027-03-02', name: 'visit', path: '/', source: 'naver' };
    expect(await counts()).toEqual([
      { ...row, is_test: 0, count: 2 },
      { ...row, is_test: 1, count: 1 },
    ]);
  });

  it('정해 둔 값 말고는 저장하지 않는다', async () => {
    await hit({ name: 'visit', path: '/', source: 'me@example.com', email: 'me@example.com', text: '공지 글' });
    await hit({ name: 'view', path: '/', source: 'me@example.com' });
    const rows = await counts();
    expect(rows.map(({ source }) => source)).toEqual(['', 'other']);
    expect(JSON.stringify(rows)).not.toMatch(/example|공지/);
  });

  it.each([
    ['없는 화면', { name: 'view', path: '/none/' }],
    ['검색어가 붙은 주소', { name: 'view', path: '/?q=1' }],
    ['다른 사이트 주소', { name: 'view', path: '//evil.test/' }],
    ['모르는 이름', { name: 'signup', path: '/' }],
    ['깨진 본문', '{'],
    ['큰 본문', { name: 'view', path: '/', x: 'a'.repeat(600) }],
  ])('%s은 세지 않고 204로 답한다', async (_, body) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await hit(body)).status).toBe(204);
    log.mockRestore();
    expect(await counts()).toEqual([]);
  });

  it('다른 사이트에서 보낸 요청은 세지 않는다', async () => {
    await hit({ name: 'view', path: '/' }, { origin: 'https://evil.test' });
    await hit({ name: 'view', path: '/' }, { origin: null });
    expect(await counts()).toEqual([]);
  });

  it('DB가 실패해도 204로 답한다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = { prepare: () => { throw new Error('한도'); } } as never;
    expect((await hit({ name: 'view', path: '/' }, { db })).status).toBe(204);
    log.mockRestore();
  });

  it.each([
    ['', null, 'direct'],
    ['https://m.search.naver.com/search?q=x', null, 'naver'],
    ['https://www.google.co.kr/', null, 'google'],
    ['https://notnaver.com/', null, 'other'],
    ['https://our.site/posts/', null, 'direct'],
    ['', 'everytime', 'everytime'],
    ['', 'someone@example.com', 'direct'],
  ])('%s 와 from=%s 는 %s', (referrer, from, expected) => {
    expect(sourceOf(referrer, from, 'our.site')).toBe(expected);
  });
});

describe('가입과 이용 흐름 세기', () => {
  const input = (n: number) => ({
    kind: 'assignment', title: `과제 ${n}`, courseName: '자료구조', dueDate: '2027-04-20', dueTime: null, place: '', scope: '', submitMethod: '',
  });
  const add = (cookie: string, n: number) => t.call('POST', '/api/items', { cookie, body: input(n) });

  it('계정마다 한 번씩만 세고, 지우고 다시 넣어도 늘지 않는다', async () => {
    const { cookie } = await t.signup('metric-a@example.com');
    expect(await signups()).toEqual([{ name: 'signup', is_test: 1, count: 1 }]);
    const { item } = (await (await add(cookie, 1)).json()) as { item: { id: string } };
    await t.call('DELETE', `/api/items/${item.id}`, { cookie });
    for (const n of [2, 3]) await add(cookie, n);
    expect(await signups()).toEqual([
      { name: 'first_item', is_test: 1, count: 1 },
      { name: 'signup', is_test: 1, count: 1 },
    ]);
    for (const n of [4, 5]) await add(cookie, n);
    expect((await signups()).find(({ name }) => name === 'items_3')).toMatchObject({ count: 1 });
  });

  it('가져오기로 한꺼번에 넣어도 세고, 무료 5번을 다 쓰면 한 번 센다', async () => {
    const { cookie } = await t.signup('metric-b@example.com');
    for (const n of [1, 2, 3, 4, 5]) {
      const body = { id: crypto.randomUUID(), items: [input(n * 10), input(n * 10 + 1), input(n * 10 + 2)] };
      expect((await t.call('POST', '/api/imports', { cookie, body })).status).toBeLessThan(300);
      expect((await signups()).some(({ name }) => name === 'imports_5')).toBe(n === 5);
    }
    expect((await signups()).map(({ name, count }) => [name, count])).toEqual([
      ['first_item', 1], ['imports_5', 1], ['items_3', 1], ['signup', 1],
    ]);
  });

  it('학기권 기간에 한 가져오기는 무료 횟수를 다 쓴 것으로 세지 않는다', async () => {
    const email = 'metric-pass@example.com';
    const { cookie } = await t.signup(email);
    const start = Date.now();
    const end = start + 3_600_000;
    await t.grantPass(email, { startsAt: start, endsAt: end });
    const load = async (now: number) => {
      const body = { id: crypto.randomUUID(), items: [input(1)] };
      expect((await t.call('POST', '/api/imports', { cookie, body, now })).status).toBe(201);
      return (await signups()).some(({ name }) => name === 'imports_5');
    };
    for (let n = 0; n < 6; n++) expect(await load(start + n)).toBe(false);
    // 끝난 뒤에는 기간 밖 횟수만 다섯 번째에 센다.
    for (let n = 1; n <= 5; n++) expect(await load(end + n)).toBe(n === 5);
  });

  it('환불한 학기권은 환불 전의 가져오기만 빼고 센다', async () => {
    const email = 'metric-refund@example.com';
    const { cookie } = await t.signup(email);
    const start = Date.now();
    const refund = start + 1000;
    await t.grantPass(email, { startsAt: start, endsAt: start + 3_600_000, revokedAt: refund });
    const load = async (now: number) => {
      const body = { id: crypto.randomUUID(), items: [input(1)] };
      expect((await t.call('POST', '/api/imports', { cookie, body, now })).status).toBe(201);
      return (await signups()).some(({ name }) => name === 'imports_5');
    };
    for (let n = 0; n < 4; n++) expect(await load(start + n)).toBe(false);
    for (let n = 0; n < 5; n++) expect(await load(refund + n)).toBe(n === 4);
  });

  it('실제 계정과 시험 계정을 나누고, 탈퇴하면 단계 기록은 지우고 합계만 남긴다', async () => {
    await t.db
      .prepare("INSERT INTO users (id, email, pw_salt, pw_hash, recovery_hash, created_at, is_test) VALUES ('real', 'r@example.com', '', '', '', ?, 0)")
      .bind(NOW)
      .run();
    await t.db.prepare("DELETE FROM users WHERE id = 'real'").run();
    expect(await counts()).toEqual([
      { day: '2027-03-02', name: 'signup', path: '', source: '', is_test: 0, count: 1 },
    ]);
    expect(await t.db.prepare("SELECT 1 FROM user_milestones WHERE user_id = 'real'").first()).toBeNull();
  });
});
