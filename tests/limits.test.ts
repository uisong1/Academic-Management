import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { countHit } from '../functions/_lib/hit';
import { ORIGIN, createTestApi } from './helpers/api';
import { addItem, dump, input, newImport, userIdOf } from './helpers/schedule';

// 요청을 백 번 넘게 보내는 시험이 있다.
vi.setConfig({ testTimeout: 60_000 });

const MINUTE = 60_000;
const WRITES = 120;
const READS = 120;
const DAY = 24 * 60 * MINUTE;
const DAY_WRITES = 600;
// 날(UTC), 10분, 1분 창이 모두 막 시작하는 때
const NOW = Math.ceil(Date.now() / DAY) * DAY;

let api: Awaited<ReturnType<typeof createTestApi>>;
let a: string;
let aId: string;
beforeEach(async () => {
  api = await createTestApi();
  a = (await api.signup('a@example.com')).cookie;
  aId = await userIdOf(api, 'a@example.com');
});
afterEach(async () => { await api.dispose(); });

const counters = async () =>
  (await api.db.prepare('SELECT user_id, count, window_start FROM write_counts ORDER BY day').all()).results as
    { user_id: string; count: number; window_start: number }[];
const setCount = (count: number, windowStart = NOW, userId = aId, total = count) =>
  api.db.prepare('INSERT OR REPLACE INTO write_counts (day, user_id, window_start, count, total) VALUES (?, ?, ?, ?, ?)')
    .bind(windowStart - (windowStart % DAY), userId, windowStart, count, total).run();
const add = (cookie: string, now = NOW, title = '과제') =>
  api.call('POST', '/api/items', { cookie, now, body: input({ title }) });
const itemCount = async () => (await api.db.prepare('SELECT COUNT(*) AS n FROM items').first<{ n: number }>())!.n;
const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string; message: string } }).error;

/** SQL을 모두 적어 두는 DB */
function spyDb() {
  const seen: string[] = [];
  const real = api.db;
  api.env.DB = {
    prepare: (sql: string) => (seen.push(sql), real.prepare(sql)),
    batch: real.batch.bind(real),
  } as unknown as typeof real;
  return seen;
}

describe('쓰기 횟수 제한', () => {
  it('10분에 120번까지 되고, 121번째는 429와 다시 할 수 있는 때를 주며, 10분 뒤에 풀린다', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < WRITES; i++) statuses.push((await add(a, NOW + i)).status);
    expect(new Set(statuses)).toEqual(new Set([201]));
    expect(await counters()).toEqual([{ user_id: aId, count: WRITES, window_start: NOW }]);

    const blocked = await add(a, NOW + 4 * MINUTE);
    expect([blocked.status, blocked.headers.get('Retry-After'), blocked.headers.get('Cache-Control')]).toEqual([429, '360', 'no-store']);
    expect(await errorOf(blocked)).toEqual({
      code: 'too_many_requests',
      message: '짧은 시간에 요청이 너무 많았어요. 6분 뒤에 다시 해 주세요.',
    });
    expect((await add(a, NOW + 10 * MINUTE - 1)).status).toBe(429);
    expect((await add(a, NOW + 10 * MINUTE)).status).toBe(201);
    expect(await counters()).toEqual([{ user_id: aId, count: 1, window_start: NOW + 10 * MINUTE }]);
  });

  it('막힌 요청은 어떤 주소에서도 아무것도 바꾸지 않고, 쓰는 SQL이 한도 문장 하나뿐이다', async () => {
    const item = await addItem(api, a);
    await setCount(WRITES);
    const before = { ...(await dump(api)), counters: await counters() };
    const seen = spyDb();
    const requests: [string, string, unknown?][] = [
      ['POST', '/api/items', input()],
      ['PATCH', `/api/items/${item.id}`, { title: '바꿈' }],
      ['DELETE', `/api/items/${item.id}`],
      ['PATCH', `/api/courses/${item.courseId}`, { name: '바꿈' }],
      ['DELETE', `/api/courses/${item.courseId}`],
      ['POST', '/api/imports', newImport()],
      ['POST', '/api/feed'],
      ['DELETE', '/api/feed'],
      ['PUT', '/api/reminders', { offsets: [] }],
      ['POST', '/api/reminders/subscription', {}],
      ['DELETE', '/api/reminders/subscription'],
    ];
    for (const [method, path, body] of requests) {
      expect([method, path, (await api.call(method, path, { cookie: a, now: NOW, body })).status]).toEqual([method, path, 429]);
    }
    const writing = seen.filter((sql) => !/^\s*SELECT/.test(sql));
    expect(writing).toHaveLength(requests.length);
    expect(new Set(writing).size).toBe(1);
    expect(writing[0]).toContain('INSERT INTO write_counts');
    expect({ ...(await dump(api)), counters: await counters() }).toEqual(before);
  });

  it('막힌 한도 문장은 D1에 한 줄도 쓰지 않는다', async () => {
    const { addWrite } = await import('../functions/_lib/db/limits');
    await setCount(WRITES);
    const limits = { day: NOW, dayLimit: DAY_WRITES, windowStart: NOW, windowLimit: WRITES };
    const written: number[] = [];
    const real = api.db;
    const db = {
      prepare: (sql: string) => {
        const statement = real.prepare(sql);
        return { bind: (...values: unknown[]) => {
          const bound = statement.bind(...values);
          return { all: async () => { const result = await bound.all(); written.push(result.meta.rows_written); return result; }, first: (name: string) => bound.first(name), run: () => bound.run() };
        } };
      },
    } as unknown as typeof real;
    expect(await addWrite(db, aId, limits)).toBe('window');
    await setCount(5, NOW, aId, DAY_WRITES);
    expect(await addWrite(db, aId, limits)).toBe('day');
    expect(written).toEqual([0, 0]);
    // 세는 중에는 한 줄만 쓴다.
    await setCount(5);
    expect(await addWrite(db, aId, limits)).toBeNull();
    expect(written).toEqual([0, 0, 1]);
  });

  it('동시에 보내도 한도를 넘지 않는다', async () => {
    await setCount(WRITES - 5);
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => add(a, NOW, `과제 ${i}`)));
    expect(results.filter(({ status }) => status === 201)).toHaveLength(5);
    expect(results.filter(({ status }) => status === 429)).toHaveLength(25);
    expect(await itemCount()).toBe(5);
  });

  it('하루 600번까지 되고, 넘으면 10분이 지나도 막히며, 날이 바뀌면 풀린다', async () => {
    await setCount(3, NOW, aId, DAY_WRITES - 1);
    expect((await add(a, NOW + 10 * MINUTE)).status).toBe(201);
    const blocked = await add(a, NOW + 20 * MINUTE);
    expect([blocked.status, blocked.headers.get('Retry-After')]).toEqual([429, String((DAY - 20 * MINUTE) / 1000)]);
    expect((await errorOf(blocked)).message).toBe('하루에 바꿀 수 있는 횟수를 다 썼어요. 오전 9시가 지나면 다시 할 수 있어요.');
    expect((await add(a, NOW + DAY)).status).toBe(201);
    expect(await counters()).toEqual([{ user_id: aId, count: 1, window_start: NOW + DAY }]);
  });

  it('다른 계정에는 영향이 없다', async () => {
    const b = (await api.signup('b@example.com')).cookie;
    await setCount(WRITES);
    expect((await add(a)).status).toBe(429);
    expect((await add(b)).status).toBe(201);
  });

  it('로그인하지 않은 요청, 다른 사이트의 요청, 읽기는 쓰기로 세지 않는다', async () => {
    await api.call('POST', '/api/items', { now: NOW, body: input() });
    await api.call('POST', '/api/items', { cookie: a, origin: 'https://evil.example', now: NOW, body: input() });
    await api.call('GET', '/api/items', { cookie: a, now: NOW });
    await api.call('GET', '/api/feed/none.ics', { cookie: a, now: NOW });
    expect(await counters()).toEqual([]);
  });

  it('막혀 있어도 읽기, 로그아웃, 탈퇴는 된다', async () => {
    await setCount(WRITES);
    expect((await api.call('GET', '/api/items', { cookie: a, now: NOW })).status).toBe(200);
    expect((await api.call('POST', '/api/auth/logout', { cookie: a, now: NOW })).status).toBe(204);

    const { cookie, authKey } = await api.signup('c@example.com');
    await setCount(WRITES, NOW, await userIdOf(api, 'c@example.com'));
    expect((await api.call('POST', '/api/account/delete', { cookie, now: NOW, body: { authKey } })).status).toBe(204);
    expect((await counters()).map(({ user_id }) => user_id)).toEqual([aId]);
  });

  it('날이 바뀌고 처음 셀 때 지난 횟수를 지우고, 그 문장은 색인을 쓴다', async () => {
    const b = (await api.signup('b@example.com')).cookie;
    await setCount(7);
    const seen = spyDb();
    expect((await add(b, NOW + DAY)).status).toBe(201);
    expect((await counters()).map(({ count }) => count)).toEqual([1]);
    const cleanup = () => seen.filter((sql) => /^DELETE FROM write_counts/.test(sql));
    expect(cleanup()).toHaveLength(1);
    const { results } = await api.db.prepare(`EXPLAIN QUERY PLAN ${cleanup()[0]}`).bind(NOW).all<{ detail: string }>();
    expect((results as { detail: string }[]).map(({ detail }) => detail).join()).toMatch(/SEARCH write_counts USING PRIMARY KEY/);
    // 세는 중에는 다시 지우지 않는다.
    await add(b, NOW + DAY + 10 * MINUTE);
    expect(cleanup()).toHaveLength(1);
  });

  it('한 학기를 몇 분 안에 넣고 고쳐도 막히지 않는다', async () => {
    let now = NOW;
    let requests = 0;
    const call = async (method: string, path: string, body?: unknown) => {
      requests++;
      const res = await api.call(method, path, { cookie: a, now, body });
      expect([path, res.status]).not.toEqual([path, 429]);
      return res;
    };
    // 화면이 한 번 저장할 때 보내는 요청: 계정 확인, 저장, 새로 받기 셋
    const change = async (method: string, path: string, body: unknown) => {
      await call('GET', '/api/me');
      const res = await call(method, path, body);
      for (const each of ['/api/me', '/api/items', '/api/courses']) await call('GET', each);
      now += 4000;
      return res;
    };
    for (let n = 0; n < 5; n++) {
      const items = Array.from({ length: 10 }, (_, i) => input({ title: `과제 ${n}-${i}`, courseName: `과목 ${n}` }));
      expect((await change('POST', '/api/imports', newImport(items))).status).toBe(201);
    }
    const { items } = (await (await call('GET', '/api/items')).json()) as { items: { id: string }[] };
    expect(items).toHaveLength(50);
    for (const { id } of items) expect((await change('PATCH', `/api/items/${id}`, { place: '강의실 101' })).status).toBe(200);
    for (const { id } of items) await change('PATCH', `/api/items/${id}`, { done: true });
    expect(now - NOW).toBeLessThan(10 * MINUTE);
    expect(requests).toBeGreaterThan(500);
  });
});

describe('읽기 횟수 제한', () => {
  const read = (cookie: string, now: number, path = '/api/courses') => api.call('GET', path, { cookie, now });

  it('1분에 120번까지 되고, 넘으면 저장 없이 429를 주며, 다음 분에 풀린다', async () => {
    const b = (await api.signup('b@example.com')).cookie;
    for (let i = 0; i < READS; i++) expect((await read(a, NOW + i)).status).toBe(200);
    const seen = spyDb();
    const blocked = await read(a, NOW + 20_000, '/api/items');
    expect([blocked.status, blocked.headers.get('Retry-After')]).toEqual([429, '40']);
    expect(await errorOf(blocked)).toEqual({
      code: 'too_many_requests',
      message: '짧은 시간에 요청이 너무 많았어요. 1분 뒤에 다시 해 주세요.',
    });
    expect(seen.every((sql) => /^\s*SELECT/.test(sql))).toBe(true);
    expect(seen).toHaveLength(1);
    expect((await read(b, NOW + 20_000)).status).toBe(200);
    // 읽기가 막혀도 저장은 된다.
    expect((await add(a, NOW + 20_000)).status).toBe(201);
    expect((await read(a, NOW + MINUTE)).status).toBe(200);
  });
});

describe('메모리로 세기', () => {
  it('기억하는 주소의 수에 끝이 있고, 넘치면 새 주소는 막지 않는다', async () => {
    const { memoryLimit } = await import('../functions/_lib/limits');
    const over = memoryLimit(1, MINUTE, 2);
    expect([over('a', 0), over('b', 0), over('c', 0), over('c', 0)]).toEqual([0, 0, 0, 0]);
    expect(over('a', 1000)).toBe(59_000);
    expect(over('a', MINUTE)).toBe(0);
  });
});

describe('/api/hit 제한', () => {
  const DAY = Date.parse('2031-05-05T03:00:00Z');
  const hit = (over: { ip?: string; now?: number; name?: string; path?: string; test?: boolean; DB?: typeof api.db } = {}) =>
    countHit(
      new Request(`${ORIGIN}/api/hit`, {
        method: 'POST',
        headers: { Origin: ORIGIN, 'CF-Connecting-IP': over.ip ?? '192.0.2.1' },
        body: JSON.stringify({ name: over.name ?? 'view', path: over.path ?? '/', test: over.test }),
      }),
      { ...api.env, DB: over.DB ?? api.db, ASSETS: { fetch: async () => new Response(null) } },
      over.now ?? DAY,
    );
  const total = async (name = 'view') =>
    (await api.db.prepare("SELECT COALESCE(SUM(count), 0) AS n FROM daily_counts WHERE name = ? AND day >= '2031-01-01'").bind(name).first<{ n: number }>())!.n;
  const fill = (count: number, day: string) =>
    api.db.prepare("INSERT INTO daily_counts (day, name, path, source, is_test, count) VALUES (?, 'view', '/app/', '', 1, ?)").bind(day, count).run();

  it('주소마다 15분에 100번까지 세고, 넘으면 세지 않고 204로 답한다', async () => {
    // 한꺼번에 보내도 DB가 하나씩 센다.
    const sent = await Promise.all(Array.from({ length: 110 }, () => hit()));
    expect(new Set(sent.map(({ status }) => status))).toEqual(new Set([204]));
    expect(await total()).toBe(100);
    await hit({ ip: '192.0.2.2' });
    expect(await total()).toBe(101);
    await hit({ now: DAY + 15 * MINUTE - 1 });
    expect(await total()).toBe(101);
    await hit({ now: DAY + 15 * MINUTE });
    expect(await total()).toBe(102);
    expect(JSON.stringify(await dump(api))).not.toContain('192.0.2.');
  });

  it('하루에 이름마다 모두 더해 10,000번까지만 세고, 넘은 뒤에는 DB를 부르지 않는다', async () => {
    const now = DAY + 86_400_000;
    await fill(9_998, '2031-05-06');
    const send = (i: number, more = {}) => hit({ now, ip: `198.51.100.${i}`, path: '/posts/', ...more });
    await Promise.all(Array.from({ length: 10 }, (_, i) => send(i)));
    expect(await total()).toBe(10_000);

    const DB = { prepare: vi.fn() } as unknown as typeof api.db;
    expect((await send(20, { DB })).status).toBe(204);
    expect(DB.prepare).not.toHaveBeenCalled();

    await send(21, { name: 'demo' });
    expect(await total('demo')).toBe(1);
    await send(22, { now: now + 86_400_000 });
    expect(await total()).toBe(10_001);
  });
});
