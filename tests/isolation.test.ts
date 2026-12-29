import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApi } from './helpers/api';
import { createDevice, fakePushService, vapidKeys } from './helpers/push';
import { addItem, dump, get, input, newImport, userIdOf } from './helpers/schedule';

let api: Awaited<ReturnType<typeof createTestApi>>;
let a: string;
let b: string;
let aId: string;
let bId: string;
beforeEach(async () => {
  api = await createTestApi();
  a = (await api.signup('a@example.com')).cookie;
  b = (await api.signup('b@example.com')).cookie;
  aId = await userIdOf(api, 'a@example.com');
  bId = await userIdOf(api, 'b@example.com');
});
afterEach(async () => { await api.dispose(); });

const SECRET = { title: 'A만의비밀과제', courseName: 'A만의비밀과목', place: 'A만의장소' };

describe('남의 일정과 과목', () => {
  it('B가 A의 번호로 읽고 바꾸고 지워도 404이고 A의 행은 그대로다', async () => {
    const item = await addItem(api, a, SECRET);
    await api.call('POST', '/api/imports', { cookie: a, body: newImport() });
    const before = await dump(api, aId);
    expect(before.items).toHaveLength(2);

    const attempts: [string, string, unknown?][] = [
      ['GET', `/api/items/${item.id}`],
      ['PATCH', `/api/items/${item.id}`, { title: '바꿈' }],
      ['PATCH', `/api/items/${item.id}`, { done: true }],
      ['PATCH', `/api/items/${item.id}`, { courseName: 'B의 새 과목' }],
      ['PATCH', `/api/items/${item.id}`, { kind: 'exam', done: false }],
      ['DELETE', `/api/items/${item.id}`],
      ['PATCH', `/api/courses/${item.courseId}`, { name: '바꿈' }],
      ['DELETE', `/api/courses/${item.courseId}`],
    ];
    for (const [method, path, body] of attempts) {
      const res = await api.call(method, path, { cookie: b, body });
      expect([method, path, res.status]).toEqual([method, path, 404]);
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ error: { code: 'not_found' } });
      // 없는 번호와 상태도 본문도 똑같아야 남의 번호가 있는지 알 수 없다.
      const missing = path.replace(/[^/]+$/, crypto.randomUUID());
      const none = await api.call(method, missing, { cookie: b, body });
      expect([method, path, none.status, await none.text()]).toEqual([method, path, res.status, text]);
    }
    expect(await dump(api, aId)).toEqual(before);
    // 거절한 요청이 B에게 빈 과목을 남기지도 않는다.
    expect((await dump(api, bId)).courses).toEqual([]);
  });

  it('B가 A의 과목 이름을 이미 가진 이름으로 바꾸려 해도 404다', async () => {
    const theirs = await addItem(api, a, SECRET);
    await addItem(api, b, { courseName: 'B의 과목' });
    const before = await dump(api, aId);
    const res = await api.call('PATCH', `/api/courses/${theirs.courseId}`, { cookie: b, body: { name: 'B의 과목' } });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'not_found' } });
    expect(await dump(api, aId)).toEqual(before);
  });

  it('B의 목록, 과목, 달력 파일에는 A의 것이 없다', async () => {
    await addItem(api, a, SECRET);
    expect(await get(api, b, '/api/items')).toEqual({ items: [] });
    expect(await get(api, b, '/api/courses')).toEqual({ courses: [] });
    const ics = await (await api.call('GET', '/api/calendar.ics', { cookie: b })).text();
    expect(ics).not.toContain('A만의');
    expect(ics).not.toContain('BEGIN:VEVENT');
  });

  it('본문에 A의 사용자 번호와 과목 번호를 넣어도 B의 것으로만 저장된다', async () => {
    const item = await addItem(api, a, SECRET);
    const before = await dump(api, aId);
    const forged = { userId: aId, user_id: aId, courseId: item.courseId, course_id: item.courseId, id: item.id };

    const mine = await addItem(api, b, { ...forged, courseName: SECRET.courseName });
    expect(mine.id).not.toBe(item.id);
    expect(mine.courseId).not.toBe(item.courseId);
    expect((await api.call('PATCH', `/api/items/${mine.id}`, { cookie: b, body: { ...forged, title: '새 제목' } })).status).toBe(200);
    const imported = await api.call('POST', '/api/imports', {
      cookie: b,
      body: { ...forged, id: crypto.randomUUID(), items: [input({ ...forged })] },
    });
    expect(imported.status).toBe(201);

    expect(await dump(api, aId)).toEqual(before);
    const rows = (await dump(api, bId)).items as { user_id: string; course_id: string }[];
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.course_id)).not.toContain(item.courseId);
  });

  it('A와 B가 같은 가져오기 번호를 써도 각자 저장된다', async () => {
    const body = newImport();
    for (const cookie of [a, b]) {
      const res = await api.call('POST', '/api/imports', { cookie, body });
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ saved: 1, imports: { used: 1, limit: 5 } });
    }
    expect((await dump(api, aId)).items).toHaveLength(1);
    expect((await dump(api, bId)).items).toHaveLength(1);
  });
});

describe('남의 일정을 캘린더 파일로 바꾸기', () => {
  it('B가 updates에 A의 일정 번호를 넣으면 404이고 A와 B는 그대로다', async () => {
    const mine = await addItem(api, b);
    const theirs = await addItem(api, a);
    const before = await dump(api);
    const res = await api.call('POST', '/api/imports', {
      cookie: b,
      body: {
        ...newImport(),
        updates: [mine.id, theirs.id].map((itemId) => ({ itemId, dueDate: '2027-05-01', dueTime: null })),
      },
    });
    expect(res.status).toBe(404);
    expect(await dump(api)).toEqual(before);
  });

  it('A와 B는 같은 sourceKey를 각자 가진다', async () => {
    const body = newImport([input({ sourceKey: 'a'.repeat(64) })]);
    for (const cookie of [a, b]) {
      const res = await api.call('POST', '/api/imports', { cookie, body });
      expect(await res.json()).toMatchObject({ saved: 1 });
      expect((await get<{ items: unknown[] }>(api, cookie, '/api/items')).items).toHaveLength(1);
    }
  });

  it('하나씩 추가할 때도 남의 sourceKey와 섞이지 않는다', async () => {
    const add = async (cookie: string, title: string) => {
      const res = await api.call('POST', '/api/items', { cookie, body: input({ title, sourceKey: 'a'.repeat(64) }) });
      return ((await res.json()) as { item: { title: string } }).item.title;
    };
    expect([await add(a, 'A의 과제'), await add(b, 'B의 과제')]).toEqual(['A의 과제', 'B의 과제']);
  });
});

describe('캘린더 구독 주소', () => {
  const create = async (cookie: string) => {
    const res = await api.call('POST', '/api/feed', { cookie });
    expect(res.status).toBe(201);
    return new URL(((await res.json()) as { url: string }).url).pathname;
  };

  it('A의 구독에는 B의 일정이 없고, 쿠키를 실어도 주소 주인의 일정만 나온다', async () => {
    await api.grantPass(aId);
    await addItem(api, a, SECRET);
    await addItem(api, b, { title: 'B만의과제', courseName: 'B만의과목' });
    const path = await create(a);
    for (const cookie of [undefined, a, b]) {
      const text = await (await api.call('GET', path, { cookie })).text();
      expect(text).toContain('A만의비밀과제');
      expect(text).not.toContain('B만의');
    }
  });

  it('B가 만들거나 꺼도 A의 주소는 그대로다', async () => {
    await api.grantPass(aId);
    await api.grantPass(bId);
    const path = await create(a);
    const before = await dump(api, aId);
    await create(b);
    expect((await api.call('DELETE', '/api/feed', { cookie: b, body: { userId: aId } })).status).toBe(204);
    expect(await dump(api, aId)).toEqual(before);
    expect((await api.call('GET', path)).status).toBe(200);
    expect((await get<{ feed: unknown }>(api, b, '/api/me')).feed).toBeNull();
  });
});

describe('알림', () => {
  it('B는 A의 알림 설정과 구독을 읽거나 바꾸거나 지울 수 없다', async () => {
    Object.assign(api.env, await vapidKeys());
    vi.stubGlobal('fetch', fakePushService().fetch);
    try {
      await api.grantPass(aId);
      const { subscription } = await createDevice();
      expect((await api.call('POST', '/api/reminders/subscription', { cookie: a, body: subscription })).status).toBe(201);
      expect((await api.call('PUT', '/api/reminders', { cookie: a, body: { offsets: [10080, 180] } })).status).toBe(200);
      const before = await dump(api, aId);
      expect([before.push_subscriptions, before.reminder_settings].map((rows) => rows!.length)).toEqual([1, 1]);

      const forged = { userId: aId, user_id: aId, endpoint: subscription.endpoint };
      expect(await get(api, b, '/api/reminders')).toMatchObject({ offsets: [1440], multiple: false, device: null, devices: 0 });
      expect((await api.call('PUT', '/api/reminders', { cookie: b, body: { ...forged, offsets: [] } })).status).toBe(200);
      expect((await api.call('DELETE', '/api/reminders/subscription', { cookie: b, body: forged })).status).toBe(204);
      const own = (await createDevice()).subscription;
      expect((await api.call('POST', '/api/reminders/subscription', { cookie: b, body: { ...forged, ...own } })).status).toBe(201);
      expect((await api.call('DELETE', '/api/reminders/subscription', { cookie: b })).status).toBe(204);
      expect(await dump(api, aId)).toEqual(before);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it('로그인 없이는 모든 주소가 401이고 아무것도 바뀌지 않는다', async () => {
  const item = await addItem(api, a, SECRET);
  const before = await dump(api);
  const addresses: [string, string, unknown?][] = [
    ['GET', '/api/me'],
    ['GET', '/api/items'],
    ['POST', '/api/items', input()],
    ['GET', `/api/items/${item.id}`],
    ['PATCH', `/api/items/${item.id}`, { title: '바꿈' }],
    ['DELETE', `/api/items/${item.id}`],
    ['GET', '/api/courses'],
    ['PATCH', `/api/courses/${item.courseId}`, { name: '바꿈' }],
    ['DELETE', `/api/courses/${item.courseId}`],
    ['POST', '/api/imports', newImport()],
    ['GET', '/api/calendar.ics'],
    ['POST', '/api/feed'],
    ['DELETE', '/api/feed'],
    ['GET', '/api/reminders'],
    ['PUT', '/api/reminders', { offsets: [1440] }],
    ['POST', '/api/reminders/subscription', {}],
    ['DELETE', '/api/reminders/subscription'],
    ['POST', '/api/account/delete', { authKey: 'a'.repeat(64) }],
  ];
  for (const [method, path, body] of addresses) {
    for (const cookie of [undefined, `__Host-session=${'0'.repeat(64)}`]) {
      const res = await api.call(method, path, { body, cookie });
      expect([method, path, res.status]).toEqual([method, path, 401]);
    }
  }
  expect(await dump(api)).toEqual(before);
});
