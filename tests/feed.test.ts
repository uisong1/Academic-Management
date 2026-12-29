import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '../functions/_lib/crypto';
import { toIcs } from '../shared/ics';
import { addDays, kstNow } from '../shared/kst';
import type { Item } from '../shared/types';
import { createTestApi, ORIGIN, type CallOptions } from './helpers/api';
import { addItem, dump, get, userIdOf } from './helpers/schedule';

const EMAIL = 'a@example.com';
// 가입 때 만든 세션(30일)이 살아 있는 시각이어야 한다.
const T = Date.now() + 60_000;
const END = T + 3_600_000;

let api: Awaited<ReturnType<typeof createTestApi>>;
let cookie: string;
let authKey: string;
beforeEach(async () => {
  api = await createTestApi();
  ({ cookie, authKey } = await api.signup(EMAIL));
});
afterEach(async () => { await api.dispose(); });

const call = (method: string, path: string, options: CallOptions = {}) =>
  api.call(method, path, { cookie, now: T, ...options });
/** 로그인과 쿠키 없이, 캘린더 앱처럼 읽는다. */
const fetchFeed = (path: string, now = T) => api.call('GET', path, { origin: null, now });
const grant = (over: { startsAt?: number; endsAt?: number; revokedAt?: number } = {}) =>
  api.grantPass(EMAIL, { startsAt: T, endsAt: END, ...over });
const me = async (now = T) =>
  (await (await call('GET', '/api/me', { now })).json()) as { pass: unknown; feed: unknown };

async function create() {
  const res = await call('POST', '/api/feed');
  expect(res.status).toBe(201);
  expect(res.headers.get('Cache-Control')).toBe('no-store');
  const { url } = (await res.json()) as { url: string };
  const token = new RegExp(`^${ORIGIN}/api/feed/([A-Za-z0-9_-]{43})\\.ics$`).exec(url)?.[1];
  expect(token).toBeDefined();
  return { path: new URL(url).pathname, token: token! };
}

const snapshot = async (res: Response) => [res.status, Object.fromEntries(res.headers), await res.text()];
/** 어떤 까닭이든 없는 토큰과 상태, 헤더, 본문이 똑같아야 한다. */
async function expectGone(path: string, now = T) {
  const none = await snapshot(await fetchFeed(`/api/feed/${'x'.repeat(43)}.ics`, now));
  expect(none[0]).toBe(404);
  expect(none[1]).toMatchObject({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  expect(await snapshot(await fetchFeed(path, now))).toEqual(none);
}

describe('구독 파일', () => {
  it('로그인 없이 열리고, 완료한 과제를 빼며, 일정을 고치면 내용도 바뀐다', async () => {
    await grant();
    const { id } = await addItem(api, cookie, { title: '남은 과제' });
    const done = await addItem(api, cookie, { title: '끝낸 과제' });
    await call('PATCH', `/api/items/${done.id}`, { body: { done: true } });
    const { path } = await create();

    const res = await fetchFeed(path);
    expect(res.status).toBe(200);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'inline; filename="schedule.ics"',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    });
    expect(res.headers.has('Set-Cookie')).toBe(false);
    const text = await res.text();
    expect(text).toContain('X-WR-CALNAME:시험과제 달력\r\nREFRESH-INTERVAL;VALUE=DURATION:PT6H\r\nX-PUBLISHED-TTL:PT6H\r\n');
    expect(text).toContain('SUMMARY:[과제] 자료구조 남은 과제');
    expect(text).not.toContain('끝낸 과제');

    await call('PATCH', `/api/items/${id}`, { body: { title: '바꾼 과제' } });
    expect(await (await fetchFeed(path)).text()).toContain('바꾼 과제');
  });

  it('일정이 없어도 빈 달력을 준다', async () => {
    await grant();
    const res = await fetchFeed((await create()).path);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('BEGIN:VEVENT');
    // RFC 5545는 달력에 구성 요소가 하나는 있어야 한다.
    expect(text).toContain('BEGIN:VTIMEZONE\r\nTZID:Asia/Seoul\r\n');
  });

  it('90일 전(한국 날짜)부터의 일정만 담고, 내려받는 파일에는 모두 담는다', async () => {
    await grant();
    const today = kstNow(T).date;
    await addItem(api, cookie, { title: '구십일 전', dueDate: addDays(today, -90) });
    await addItem(api, cookie, { title: '구십일일 전', dueDate: addDays(today, -91) });
    await addItem(api, cookie, { title: '한참 뒤', dueDate: addDays(today, 200) });
    const text = await (await fetchFeed((await create()).path)).text();
    expect(text).toContain('구십일 전');
    expect(text).toContain('한참 뒤');
    expect(text).not.toContain('구십일일 전');
    expect(await (await call('GET', '/api/calendar.ics')).text()).toContain('구십일일 전');
  });

  it('검색에 올리지 말라고 알린다', async () => {
    await grant();
    expect((await fetchFeed((await create()).path)).headers.get('X-Robots-Tag')).toBe('noindex');
  });

  it('HEAD는 살아 있는 주소에만 GET과 같은 헤더로 본문 없이 200이다', async () => {
    await grant();
    await addItem(api, cookie);
    const { path } = await create();
    const head = (target: string, now = T) => api.call('HEAD', target, { origin: null, now });
    const got = await fetchFeed(path);
    const res = await head(path);
    expect(res.status).toBe(200);
    expect(Object.fromEntries(res.headers)).toEqual(Object.fromEntries(got.headers));
    expect(await res.text()).toBe('');

    // 그 밖의 HEAD는 지금처럼 없는 주소와 같은 404다.
    const none = await snapshot(await head('/api/none'));
    expect(none[0]).toBe(404);
    for (const target of [`/api/feed/${'x'.repeat(43)}.ics`, '/api/feed/short', '/api/me', '/api/items']) {
      expect(await snapshot(await head(target))).toEqual(none);
    }
    expect(await snapshot(await head(path, END))).toEqual(none);
  });

  it('모양이 틀린 주소도 같은 404다', async () => {
    await grant();
    const { token } = await create();
    for (const name of [token, `${token}.txt`, `${token}x.ics`, `${token.slice(1)}.ics`, `${await sha256Hex(token)}.ics`]) {
      await expectGone(`/api/feed/${name}`);
    }
  });

  it('토큰 원문은 DB에도 로그에도 남지 않는다', async () => {
    await grant();
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name));
    const { token, path } = await create();
    await fetchFeed(path);
    await fetchFeed(path, END);
    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    spies.forEach((spy) => spy.mockRestore());
    const dumped = JSON.stringify(await dump(api));
    expect(dumped).not.toContain(token);
    expect(dumped).toContain(await sha256Hex(token));
    expect(logged).not.toContain(token);
  });
});

describe('학기권', () => {
  it('없으면 만들 수 없고 아무것도 저장하지 않는다', async () => {
    const refused = async (now: number) => {
      const res = await call('POST', '/api/feed', { now });
      expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([403, 'pass_required']);
      expect((await me(now)).pass).toBeNull();
    };
    await refused(T);
    await grant();
    await refused(T - 1);
    await refused(END);
    await api.db.prepare('UPDATE passes SET revoked_at = ?').bind(T).run();
    await refused(T);
    expect((await dump(api)).calendar_feeds).toEqual([]);
  });

  it('me가 끝나는 시각과 만든 시각을 알려 준다', async () => {
    expect(await me()).toMatchObject({ pass: null, feed: null });
    await grant();
    expect(await me()).toMatchObject({ pass: { endsAt: END }, feed: null });
    await create();
    expect(await me()).toMatchObject({ feed: { createdAt: T } });
  });

  it('시작 전, 끝난 뒤, 환불 뒤에는 있던 주소도 404다', async () => {
    await grant();
    const { path } = await create();
    expect((await fetchFeed(path, END - 1)).status).toBe(200);
    await expectGone(path, END);
    await expectGone(path, T - 1);
    await api.db.prepare('UPDATE passes SET revoked_at = ?').bind(T).run();
    await expectGone(path);
    await api.db.prepare('DELETE FROM passes').run();
    await expectGone(path);
  });

  it('끝난 뒤에도 일정 보기, 고치기, 캘린더 파일 받기, 구독 끄기는 된다', async () => {
    await grant();
    const { id } = await addItem(api, cookie);
    await create();
    expect((await call('GET', '/api/items', { now: END })).status).toBe(200);
    expect((await call('PATCH', `/api/items/${id}`, { now: END, body: { title: '바꿈' } })).status).toBe(200);
    const ics = await call('GET', '/api/calendar.ics', { now: END });
    expect(ics.status).toBe(200);
    expect(await ics.text()).toContain('바꿈');
    expect((await call('DELETE', '/api/feed', { now: END })).status).toBe(204);
    expect((await dump(api)).calendar_feeds).toEqual([]);
  });
});

describe('새로 만들기, 끄기, 탈퇴', () => {
  it('새로 만들면 예전 주소는 바로 막힌다', async () => {
    await grant();
    const old = await create();
    const next = await create();
    expect(next.token).not.toBe(old.token);
    await expectGone(old.path);
    expect((await fetchFeed(next.path)).status).toBe(200);
    expect((await dump(api)).calendar_feeds).toHaveLength(1);
  });

  it('끄면 404이고 다시 꺼도 204다', async () => {
    await grant();
    const { path } = await create();
    for (let i = 0; i < 2; i++) expect((await call('DELETE', '/api/feed')).status).toBe(204);
    await expectGone(path);
    expect((await me()).feed).toBeNull();
  });

  it('탈퇴하면 404이고 이용권과 주소 행이 남지 않는다', async () => {
    await grant();
    const { path } = await create();
    const userId = await userIdOf(api, EMAIL);
    expect((await call('POST', '/api/account/delete', { body: { authKey } })).status).toBe(204);
    await expectGone(path);
    const mine = await dump(api, userId);
    expect([mine.passes, mine.calendar_feeds]).toEqual([[], []]);
  });
});

it('내려받는 파일에는 구독용 줄이 없다', async () => {
  await addItem(api, cookie);
  const { items } = await get<{ items: Item[] }>(api, cookie, '/api/items');
  const download = await (await call('GET', '/api/calendar.ics')).text();
  expect(download).toBe(toIcs(items, T));
  expect(download).not.toMatch(/X-WR-CALNAME|REFRESH-INTERVAL|X-PUBLISHED-TTL/);
  const extra = 'X-WR-CALNAME:시험과제 달력\r\nREFRESH-INTERVAL;VALUE=DURATION:PT6H\r\nX-PUBLISHED-TTL:PT6H\r\n';
  const subscribed = toIcs(items, T, { subscription: true });
  expect(download).not.toContain('VTIMEZONE');
  expect(subscribed.replace(extra, '').replace(/BEGIN:VTIMEZONE[\s\S]*END:VTIMEZONE\r\n/, '')).toBe(download);
});
