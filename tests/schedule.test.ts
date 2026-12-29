import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sha256Hex } from '../functions/_lib/crypto';
import { deleteUser } from '../functions/_lib/db/accounts';
import { createTestApi, randomHex } from './helpers/api';
import { addItem, dump, get, input, newImport, userIdOf } from './helpers/schedule';

const EMAIL = 'a@example.com';
const MINUTE = 60 * 1000;

let api: Awaited<ReturnType<typeof createTestApi>>;
let cookie: string;
let authKey: string;
beforeEach(async () => {
  api = await createTestApi();
  ({ cookie, authKey } = await api.signup(EMAIL));
});
afterEach(async () => { await api.dispose(); });

interface Listed { id: string; courseId: string; title: string; courseName: string; dueDate: string; dueTime: string | null; done: boolean; kind: string }

const call = (method: string, path: string, body?: unknown) => api.call(method, path, { cookie, body });
const items = async () => (await get<{ items: Listed[] }>(api, cookie, '/api/items')).items;
const courses = async () =>
  (await get<{ courses: { id: string; name: string; itemCount: number }[] }>(api, cookie, '/api/courses')).courses;
const me = () => get<{ imports: { used: number } }>(api, cookie, '/api/me');
const count = async (table: string) =>
  (await api.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
const expectError = async (res: Response, status: number, code: string) => {
  expect(res.status).toBe(status);
  expect(res.headers.get('Cache-Control')).toBe('no-store');
  const { error } = (await res.json()) as { error: { code: string; message: string } };
  expect(error.code).toBe(code);
  expect(error.message).toMatch(/요\.$/);
};

describe('일정', () => {
  it('추가하면 다듬어 저장하고, 조회, 수정, 삭제가 된다', async () => {
    const res = await call('POST', '/api/items', input({ title: '  중간고사 ', courseName: ' 운영체제 ', kind: 'exam', place: ' 301호 ' }));
    expect(res.status).toBe(201);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const { item } = (await res.json()) as { item: Listed };
    expect(item).toEqual({
      id: expect.any(String), courseId: expect.any(String), done: false, kind: 'exam', title: '중간고사', courseName: '운영체제',
      dueDate: '2027-04-20', dueTime: '23:59', place: '301호', scope: '', submitMethod: '강의실 제출', sourceKey: null,
    });
    expect(await get(api, cookie, `/api/items/${item.id}`)).toEqual({ item });
    expect(await items()).toEqual([item]);

    const patched = await call('PATCH', `/api/items/${item.id}`, { title: '기말고사', scope: '1~5장' });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toEqual({ item: { ...item, title: '기말고사', scope: '1~5장' } });

    const removed = await call('DELETE', `/api/items/${item.id}`);
    expect(removed.status).toBe(204);
    expect(removed.headers.get('Cache-Control')).toBe('no-store');
    expect(await items()).toEqual([]);
    await expectError(await call('GET', `/api/items/${item.id}`), 404, 'not_found');
    await expectError(await call('PATCH', `/api/items/${item.id}`, { title: 'x' }), 404, 'not_found');
    await expectError(await call('DELETE', `/api/items/${item.id}`), 404, 'not_found');
  });

  it('시각 없음은 null로 남고, 날짜와 시각 순이며 미정은 그날 끝이다', async () => {
    await addItem(api, cookie, { title: '다음날', dueDate: '2027-04-21', dueTime: '00:00' });
    const none = await addItem(api, cookie, { title: '미정', dueTime: null });
    await addItem(api, cookie, { title: '밤', dueTime: '23:59' });
    await addItem(api, cookie, { title: '아침', dueTime: '09:00' });
    expect((await items()).map((i) => [i.title, i.dueTime])).toEqual([
      ['아침', '09:00'], ['밤', '23:59'], ['미정', null], ['다음날', '00:00'],
    ]);
    // 다른 칸을 바꿔도 시각은 그대로고, null로 바꿀 수도 있다.
    await call('PATCH', `/api/items/${none.id}`, { title: '여전히 미정' });
    expect(await get(api, cookie, `/api/items/${none.id}`)).toMatchObject({ item: { dueTime: null } });
    const first = (await items())[0]!;
    expect(await (await call('PATCH', `/api/items/${first.id}`, { dueTime: null })).json()).toMatchObject({ item: { dueTime: null } });
  });

  it('과제는 완료하고 되돌릴 수 있고, 시험으로 바꾸면 완료가 풀린다', async () => {
    const { id } = await addItem(api, cookie);
    const patch = async (body: unknown) => ((await (await call('PATCH', `/api/items/${id}`, body)).json()) as { item: Listed }).item;
    expect((await patch({ done: true })).done).toBe(true);
    expect((await patch({ title: '제목만' })).done).toBe(true);
    expect((await patch({ done: false })).done).toBe(false);
    await patch({ done: true });
    expect(await patch({ kind: 'exam' })).toMatchObject({ kind: 'exam', done: false });
    expect(await patch({ kind: 'assignment', done: true })).toMatchObject({ kind: 'assignment', done: true });
  });

  it('시험에는 완료를 표시할 수 없고 아무것도 바뀌지 않는다', async () => {
    const exam = await addItem(api, cookie, { kind: 'exam' });
    const assignment = await addItem(api, cookie);
    const before = await dump(api);
    await expectError(await call('PATCH', `/api/items/${exam.id}`, { done: true, courseName: '새 과목' }), 400, 'bad_request');
    await expectError(await call('PATCH', `/api/items/${assignment.id}`, { kind: 'exam', done: true }), 400, 'bad_request');
    await expectError(await call('POST', '/api/items', input({ kind: 'exam', done: true })), 400, 'bad_request');
    await expectError(await call('POST', '/api/imports', newImport([input({ kind: 'exam', done: true })])), 400, 'bad_request');
    expect(await dump(api)).toEqual(before);
  });

  const invalid: [string, Record<string, unknown>][] = [
    ['없는 날짜', { dueDate: '2027-02-30' }],
    ['날짜 모양', { dueDate: '2027-4-20' }],
    ['2019년', { dueDate: '2019-12-31' }],
    ['2101년', { dueDate: '2101-01-01' }],
    ['24시', { dueTime: '24:00' }],
    ['빈 시각', { dueTime: '' }],
    ['빈 제목', { title: '   ' }],
    ['101자 제목', { title: '가'.repeat(101) }],
    ['빈 과목', { courseName: '' }],
    ['61자 과목', { courseName: '가'.repeat(61) }],
    ['101자 장소', { place: '가'.repeat(101) }],
    ['501자 범위', { scope: '가'.repeat(501) }],
    ['201자 제출 방법', { submitMethod: '가'.repeat(201) }],
    ['없는 종류', { kind: 'quiz' }],
    ['글자가 아닌 장소', { place: 3 }],
  ];

  it.each(invalid)('%s → 400이고 추가도 수정도 안 된다', async (_name, over) => {
    const { id } = await addItem(api, cookie);
    const before = await dump(api);
    await expectError(await call('POST', '/api/items', input(over)), 400, 'bad_request');
    await expectError(await call('PATCH', `/api/items/${id}`, over), 400, 'bad_request');
    expect(await dump(api)).toEqual(before);
  });

  it('한도 길이는 받는다', async () => {
    await addItem(api, cookie, {
      title: '가'.repeat(100), courseName: '나'.repeat(60), place: '다'.repeat(100), scope: '라'.repeat(500),
      submitMethod: '마'.repeat(200), dueDate: '2028-02-29', dueTime: '00:00',
    });
  });

  it.each([[{}], [{ done: 'yes' }], [{ userId: 'x' }]])('수정 내용 %j는 400이다', async (body) => {
    const { id } = await addItem(api, cookie);
    await expectError(await call('PATCH', `/api/items/${id}`, body), 400, 'bad_request');
  });

  it('서로 다른 칸을 동시에 바꾸면 둘 다 남는다', async () => {
    const { id } = await addItem(api, cookie);
    await Promise.all([call('PATCH', `/api/items/${id}`, { title: '새 제목' }), call('PATCH', `/api/items/${id}`, { done: true })]);
    expect(await get(api, cookie, `/api/items/${id}`)).toMatchObject({ item: { title: '새 제목', done: true } });
  });

  it('일정은 1000개까지이고 넘으면 과목도 생기지 않는다', async () => {
    const { courseId } = await addItem(api, cookie);
    const userId = await userIdOf(api, EMAIL);
    await api.db
      .prepare(
        `WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 998)
         INSERT INTO items (id, user_id, course_id, kind, title, due_date, place, scope, submit_method, created_at)
         SELECT 'x' || x, ?, ?, 'exam', 't', '2027-01-01', '', '', '', 0 FROM n`,
      )
      .bind(userId, courseId)
      .run();
    // 999개: 2개짜리 가져오기는 통째로 거절하고 횟수도 그대로다.
    await expectError(await call('POST', '/api/imports', newImport([input(), input({ courseName: '새 과목' })])), 409, 'limit_reached');
    expect(await count('items')).toBe(999);
    expect(await count('imports')).toBe(0);
    await addItem(api, cookie);
    await expectError(await call('POST', '/api/items', input({ courseName: '새 과목' })), 409, 'limit_reached');
    expect(await count('items')).toBe(1000);
    expect(await courses()).toHaveLength(1);
  });
});

describe('과목', () => {
  it('같은 이름은 한 과목이고, 일정 수와 함께 보여 준다', async () => {
    const first = await addItem(api, cookie, { courseName: '자료구조' });
    const second = await addItem(api, cookie, { courseName: ' 자료구조 ' });
    await addItem(api, cookie, { courseName: '운영체제' });
    expect(second.courseId).toBe(first.courseId);
    expect((await courses()).map((c) => [c.name, c.itemCount])).toEqual([['운영체제', 1], ['자료구조', 2]]);
  });

  it('일정의 과목 이름을 바꾸면 그 과목을 찾거나 만든다', async () => {
    const { id, courseId } = await addItem(api, cookie);
    const res = await call('PATCH', `/api/items/${id}`, { courseName: '알고리즘' });
    const { item } = (await res.json()) as { item: Listed };
    expect(item.courseName).toBe('알고리즘');
    expect(item.courseId).not.toBe(courseId);
    expect((await courses()).map((c) => [c.name, c.itemCount])).toEqual([['알고리즘', 1], ['자료구조', 0]]);
  });

  it('이름을 바꾸면 일정에도 보이고, 겹치는 이름은 409다', async () => {
    const { courseId } = await addItem(api, cookie);
    await addItem(api, cookie, { courseName: '운영체제' });
    const res = await call('PATCH', `/api/courses/${courseId}`, { name: ' 자료구조론 ' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ course: { id: courseId, name: '자료구조론', itemCount: 1 } });
    expect((await items()).map((i) => i.courseName)).toContain('자료구조론');
    await expectError(await call('PATCH', `/api/courses/${courseId}`, { name: '운영체제' }), 409, 'course_exists');
    await expectError(await call('PATCH', `/api/courses/${courseId}`, { name: ' ' }), 400, 'bad_request');
    await expectError(await call('PATCH', '/api/courses/none', { name: '새 이름' }), 404, 'not_found');
  });

  it('일정이 있으면 지울 수 없고, 비면 지운다', async () => {
    const { id, courseId } = await addItem(api, cookie);
    await expectError(await call('DELETE', `/api/courses/${courseId}`), 409, 'course_in_use');
    await call('DELETE', `/api/items/${id}`);
    expect((await call('DELETE', `/api/courses/${courseId}`)).status).toBe(204);
    expect(await courses()).toEqual([]);
    await expectError(await call('DELETE', `/api/courses/${courseId}`), 404, 'not_found');
  });

  it('과목은 200개까지이고, 있는 과목에는 계속 넣을 수 있다', async () => {
    const { id } = await addItem(api, cookie);
    const userId = await userIdOf(api, EMAIL);
    await api.db
      .prepare(
        `WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 198)
         INSERT INTO courses (id, user_id, name, created_at) SELECT 'c' || x, ?, 'c' || x, 0 FROM n`,
      )
      .bind(userId)
      .run();
    // 199개: 새 과목 2개가 든 묶음은 통째로 거절한다.
    const two = newImport([input({ courseName: '새1' }), input({ courseName: '새2' })]);
    await expectError(await call('POST', '/api/imports', two), 409, 'limit_reached');
    expect(await count('items')).toBe(1);
    await addItem(api, cookie, { courseName: '새1' });
    await expectError(await call('POST', '/api/items', input({ courseName: '새2' })), 409, 'limit_reached');
    await expectError(await call('PATCH', `/api/items/${id}`, { courseName: '새2', title: '바꿈' }), 409, 'limit_reached');
    expect(await get(api, cookie, `/api/items/${id}`)).toMatchObject({ item: { courseName: '자료구조', title: '3장 연습문제' } });
    await addItem(api, cookie, { courseName: '새1' });
    expect(await count('courses')).toBe(200);
  });
});

describe('가져오기', () => {
  const run = (body: unknown) => call('POST', '/api/imports', body);

  it('5번 뒤 6번째는 403이고 저장되지 않으며, 직접 입력은 된다', async () => {
    expect((await me()).imports).toEqual({ used: 0, limit: 5 });
    for (let i = 1; i <= 5; i++) {
      const res = await run(newImport([input(), input({ courseName: '운영체제' })]));
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ saved: 2, imports: { used: i, limit: 5 } });
    }
    await expectError(await run(newImport([input({ courseName: '새 과목' })])), 403, 'import_limit');
    expect(await items()).toHaveLength(10);
    expect(await courses()).toHaveLength(2);
    expect((await me()).imports.used).toBe(5);
    await addItem(api, cookie);
  });

  it('같은 번호를 다시 보내면 횟수와 일정이 늘지 않는다', async () => {
    const body = newImport([input(), input()]);
    await run(body);
    const before = await dump(api);
    const again = await run({ ...body, items: [input({ courseName: '다른 과목' })] });
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ saved: 2, imports: { used: 1, limit: 5 } });
    expect(await dump(api)).toEqual(before);
    // 한도를 다 쓴 뒤의 재시도도 성공으로 답한다.
    for (let i = 0; i < 4; i++) await run(newImport());
    expect((await run(body)).status).toBe(200);
  });

  it('같은 번호를 동시에 두 번 보내도 한 번만 저장된다', async () => {
    const body = newImport();
    const results = await Promise.all([run(body), run(body)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await count('items')).toBe(1);
    expect(await count('imports')).toBe(1);
  });

  it('남은 1번에 서로 다른 번호 2건이 동시에 오면 하나만 저장한다', async () => {
    for (let i = 0; i < 4; i++) await run(newImport());
    const results = await Promise.all([run(newImport()), run(newImport())]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 403]);
    expect(await count('items')).toBe(5);
    expect(await count('imports')).toBe(5);
  });

  it('50개까지 긴 내용이어도 저장한다', async () => {
    const long = input({ title: '가'.repeat(100), place: '다'.repeat(100), scope: '라'.repeat(500), submitMethod: '마'.repeat(200) });
    const res = await run(newImport(Array.from({ length: 50 }, () => long)));
    expect(res.status).toBe(201);
    expect(await count('items')).toBe(50);
  });

  it.each([
    ['하나가 틀린 묶음', newImport([input(), input({ dueDate: '2027-02-30' })])],
    ['빈 묶음', newImport([])],
    ['51개', newImport(Array.from({ length: 51 }, () => input()))],
    ['배열이 아님', { id: '00000000-0000-4000-8000-000000000000', items: 'x' }],
    ['UUID가 아닌 번호', { id: 'abc', items: [input()] }],
    ['번호 없음', { items: [input()] }],
  ])('%s → 400이고 0건 저장', async (_name, body) => {
    await expectError(await run(body), 400, 'bad_request');
    expect([await count('items'), await count('courses'), await count('imports')]).toEqual([0, 0, 0]);
  });

  it('저장하다 실패하면 횟수도 일정도 남지 않는다', async () => {
    await api.db.prepare("CREATE TRIGGER fail BEFORE INSERT ON items WHEN NEW.title = 'boom' BEGIN SELECT RAISE(ABORT, 'boom'); END").run();
    const log = console.error;
    console.error = () => {};
    try {
      expect((await run(newImport([input(), input({ title: 'boom' })]))).status).toBe(500);
    } finally {
      console.error = log;
    }
    expect([await count('items'), await count('courses'), await count('imports')]).toEqual([0, 0, 0]);
  });
});

describe('학기권이 있을 때의 가져오기', () => {
  // 가입 때 만든 세션(30일)이 살아 있는 시각이어야 한다.
  const T = Date.now() + 60_000;
  const END = T + 60 * MINUTE;
  const run = (now: number, body: unknown = newImport()) => api.call('POST', '/api/imports', { cookie, body, now });
  const imports = async (now: number) =>
    ((await (await api.call('GET', '/api/me', { cookie, now })).json()) as { imports: unknown }).imports;

  it('6번째부터도 저장하고 한도는 null이다', async () => {
    for (let i = 0; i < 5; i++) await run(T - 1);
    await api.grantPass(EMAIL, { startsAt: T, endsAt: END });
    expect(await imports(T)).toEqual({ used: 5, limit: null });
    for (let i = 0; i < 3; i++) {
      const res = await run(T + i);
      expect([res.status, await res.json()]).toEqual([201, { saved: 1, imports: { used: 5, limit: null } }]);
    }
    expect([await count('items'), await count('imports')]).toEqual([8, 8]);
  });

  it('끝나면 기간 밖에 한 가져오기만 센다. 시작 시각은 기간 안, 끝 시각은 밖이다', async () => {
    await api.grantPass(EMAIL, { startsAt: T, endsAt: END });
    for (const at of [T - 1, T, END - 1, END]) expect((await run(at)).status).toBe(201);
    expect(await imports(END)).toEqual({ used: 2, limit: 5 });
    for (let i = 0; i < 3; i++) expect((await run(END + i)).status).toBe(201);
    await expectError(await run(END + 10), 403, 'import_limit');
    expect(await count('imports')).toBe(7);
  });

  it('환불 전에 한 가져오기는 세지 않고, 환불 뒤에는 한도를 검사한다', async () => {
    await api.grantPass(EMAIL, { startsAt: T, endsAt: END, revokedAt: T + 10 });
    for (let i = 0; i < 5; i++) await run(T - 100 + i);
    // 환불이 기록된 계정은 기간이 남았어도 막힌다.
    await expectError(await run(T + 20), 403, 'import_limit');
    expect(await imports(T + 20)).toEqual({ used: 5, limit: 5 });
    await api.db.prepare('UPDATE imports SET created_at = ? WHERE rowid = 1').bind(T + 5).run();
    expect(await imports(T + 20)).toEqual({ used: 4, limit: 5 });
  });

  it('남은 1번에 동시에 와도 이용권이 없으면 하나만 저장한다', async () => {
    await api.grantPass(EMAIL, { startsAt: T, endsAt: END });
    for (let i = 0; i < 4; i++) await run(END + i);
    const results = await Promise.all([run(END + 10), run(END + 10)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 403]);
  });

  it('남의 이용권은 내 한도를 풀지 않는다', async () => {
    await api.signup('b@example.com');
    await api.grantPass('b@example.com', { startsAt: T, endsAt: END });
    for (let i = 0; i < 5; i++) await run(T + i);
    await expectError(await run(T + 10), 403, 'import_limit');
  });

  it('일정 1000개 한도는 학기권이 있어도 limit_reached다', async () => {
    const { courseId } = await addItem(api, cookie);
    await api.grantPass(EMAIL, { startsAt: T, endsAt: END });
    await api.db
      .prepare(
        `WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 999)
         INSERT INTO items (id, user_id, course_id, kind, title, due_date, place, scope, submit_method, created_at)
         SELECT 'x' || x, ?, ?, 'exam', 't', '2027-01-01', '', '', '', 0 FROM n`,
      )
      .bind(await userIdOf(api, EMAIL), courseId)
      .run();
    for (let i = 0; i < 6; i++) await expectError(await run(T + i), 409, 'limit_reached');
  });
});

describe('캘린더 파일에서 가져오기', () => {
  const key = (c: string) => c.repeat(64);
  const run = (items: unknown[], updates?: unknown[], id: string = crypto.randomUUID()) =>
    call('POST', '/api/imports', { id, items, ...(updates && { updates }) });
  const list = async () => (await get<{ items: (Listed & { sourceKey: string | null })[] }>(api, cookie, '/api/items')).items;
  const saved = async (res: Response) => ((await res.json()) as { saved: number }).saved;

  it('같은 sourceKey는 한 번만 만든다. 없으면 null이고 몇 개든 만든다', async () => {
    const same = input({ sourceKey: key('a') });
    expect(await saved(await run([same, same, input(), input()]))).toBe(3);
    const again = await run([same, input({ sourceKey: key('b'), courseName: '새 과목' })]);
    expect([again.status, await saved(again)]).toEqual([201, 1]);
    expect((await list()).map((item) => item.sourceKey).sort()).toEqual([key('a'), key('b'), null, null]);
    expect(await saved(await run([input({ sourceKey: key('a'), courseName: '안 생길 과목' })]))).toBe(0);
    expect(await count('courses')).toBe(2);
  });

  it('하나씩 추가해도 sourceKey를 남기고, 같은 것이 있으면 새로 만들지 않고 횟수도 쓰지 않는다', async () => {
    const add = async (body: unknown) => {
      const res = await call('POST', '/api/items', body);
      return [res.status, ((await res.json()) as { item: Listed & { sourceKey: string } }).item] as const;
    };
    const [status, item] = await add(input({ sourceKey: key('a') }));
    expect([status, item.sourceKey]).toEqual([201, key('a')]);
    expect((await add(input({ sourceKey: key('a'), courseName: '안 생길 과목' })))[1]).toEqual(item);
    expect([await count('items'), await count('courses'), await count('imports')]).toEqual([1, 1, 0]);
    expect(await saved(await run([input({ sourceKey: key('a') })]))).toBe(0);
    await expectError(await call('POST', '/api/items', input({ sourceKey: 'UID 원문' })), 400, 'bad_request');
  });

  it('새 일정과 바뀐 일정을 한 번에 저장하고 횟수는 1이다. 날짜와 시각만 바뀐다', async () => {
    const { id } = await addItem(api, cookie, { title: '과제 1' });
    await call('PATCH', `/api/items/${id}`, { done: true });
    const importId = crypto.randomUUID();
    const body = [
      [input({ title: '새 과제', sourceKey: key('a') })],
      [{ itemId: id, dueDate: '2027-05-01', dueTime: null, title: '바꿔치기', done: false }],
    ] as const;
    const res = await run([...body[0]], [...body[1]], importId);
    expect([res.status, await res.json()]).toEqual([201, { saved: 2, imports: { used: 1, limit: 5 } }]);
    expect((await list()).find((item) => item.id === id)).toMatchObject({
      title: '과제 1', done: true, dueDate: '2027-05-01', dueTime: null,
    });

    // 다시 보내면 처음과 같은 답이고, 그 뒤에 고친 것을 덮지 않는다.
    await call('PATCH', `/api/items/${id}`, { dueDate: '2027-06-01' });
    const again = await run([...body[0]], [...body[1]], importId);
    expect([again.status, await again.json()]).toEqual([200, { saved: 2, imports: { used: 1, limit: 5 } }]);
    expect((await list()).find((item) => item.id === id)?.dueDate).toBe('2027-06-01');
  });

  it('바뀐 일정만 보낼 수 있고, 이미 같은 값이면 세지 않는다', async () => {
    const { id } = await addItem(api, cookie);
    expect(await saved(await run([], [{ itemId: id, dueDate: '2027-04-20', dueTime: '23:59' }]))).toBe(0);
    expect(await saved(await run([], [{ itemId: id, dueDate: '2027-04-21', dueTime: '23:59' }]))).toBe(1);
  });

  it('없는 일정 번호가 하나라도 있으면 404이고 아무것도 저장하지 않는다', async () => {
    const { id } = await addItem(api, cookie);
    const before = await dump(api);
    const res = await run(
      [input({ courseName: '새 과목' })],
      [{ itemId: id, dueDate: '2027-05-01', dueTime: null }, { itemId: crypto.randomUUID(), dueDate: '2027-05-01', dueTime: null }],
    );
    await expectError(res, 404, 'not_found');
    expect(await dump(api)).toEqual(before);
  });

  it.each([
    ['짧은 sourceKey', [input({ sourceKey: 'a'.repeat(63) })], undefined],
    ['대문자 sourceKey', [input({ sourceKey: 'A'.repeat(64) })], undefined],
    ['UID 원문', [input({ sourceKey: 'event-assignment-1' })], undefined],
    ['둘 다 빔', [], []],
    ['합쳐서 51개', Array.from({ length: 50 }, () => input()), [{ itemId: 'x', dueDate: '2027-05-01', dueTime: null }]],
    ['목록이 아닌 updates', [input()], {}],
    ['틀린 날짜', [], [{ itemId: 'x', dueDate: '2027-02-30', dueTime: null }]],
    ['시각 칸 없음', [], [{ itemId: 'x', dueDate: '2027-05-01' }]],
    ['번호 없음', [], [{ dueDate: '2027-05-01', dueTime: null }]],
    ['같은 일정 두 번', [], Array(2).fill({ itemId: 'x', dueDate: '2027-05-01', dueTime: null })],
  ])('%s → 400이고 저장하지 않는다', async (_name, items, updates) => {
    await expectError(await run(items, updates as unknown[]), 400, 'bad_request');
    expect([await count('items'), await count('imports')]).toEqual([0, 0]);
  });

  it('한도 뒤에는 updates만 보내도 403이고 그대로다', async () => {
    const { id } = await addItem(api, cookie);
    for (let i = 0; i < 5; i++) await run([input()]);
    const before = await dump(api);
    await expectError(await run([], [{ itemId: id, dueDate: '2027-05-01', dueTime: null }]), 403, 'import_limit');
    expect(await dump(api)).toEqual(before);
  });
});

describe('달력 파일', () => {
  it('첨부 파일로 내려주고 완료한 과제는 뺀다', async () => {
    await addItem(api, cookie, { title: '남은 과제' });
    const { id } = await addItem(api, cookie, { title: '끝낸 과제' });
    await call('PATCH', `/api/items/${id}`, { done: true });
    const res = await call('GET', '/api/calendar.ics');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/calendar; charset=utf-8');
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="schedule.ics"');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const text = await res.text();
    expect(text).toContain('SUMMARY:[과제] 자료구조 남은 과제');
    expect(text).not.toContain('끝낸 과제');
  });
});

describe('탈퇴', () => {
  const remove = (key: string, options: { now?: number; ip?: string } = {}) =>
    api.call('POST', '/api/account/delete', { cookie, body: { authKey: key }, ...options });

  it('그 사용자의 모든 행이 지워지고 다른 사용자는 그대로다', async () => {
    const other = (await api.signup('b@example.com')).cookie;
    for (const c of [cookie, other]) {
      await addItem(api, c);
      await api.call('POST', '/api/imports', { cookie: c, body: newImport() });
    }
    const userId = await userIdOf(api, EMAIL);
    const otherId = await userIdOf(api, 'b@example.com');
    const before = await dump(api, otherId);

    const res = await remove(authKey);
    expect(res.status).toBe(204);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Set-Cookie')).toContain('__Host-session=;');
    expect(res.headers.get('Set-Cookie')).toContain('Max-Age=0');

    const mine = await dump(api, userId);
    expect(Object.keys(mine).sort()).toEqual(['calendar_feeds', 'courses', 'imports', 'items', 'passes', 'purchases', 'push_subscriptions', 'reminder_settings', 'sessions', 'user_milestones', 'users']);
    expect(Object.values(mine).flat()).toEqual([]);
    expect(await dump(api, otherId)).toEqual(before);
    await expectError(await call('GET', '/api/me'), 401, 'unauthenticated');
    await expectError(await api.call('POST', '/api/auth/login', { body: { email: EMAIL, authKey } }), 401, 'bad_credentials');
  });

  it('그 이메일의 로그인, 복구, 가입 시도 횟수도 지우고 남의 것은 둔다', async () => {
    const keys = async () =>
      ((await api.db.prepare('SELECT key FROM auth_attempts').all<{ key: string }>()).results as { key: string }[])
        .map((row) => row.key);
    const mine = await Promise.all(['login', 'reset', 'signup'].map((kind) => sha256Hex(`${kind}:${EMAIL}`)));
    const post = (path: string, email: string) =>
      api.call('POST', path, { body: { email, authKey: randomHex(), recoveryCode: '0000', inviteCode: 'guess' } });
    for (const email of [EMAIL, 'b@example.com']) {
      for (const path of ['/api/auth/login', '/api/auth/reset', '/api/auth/signup']) await post(path, email);
    }
    expect(await keys()).toEqual(expect.arrayContaining(mine));

    expect((await remove(authKey)).status).toBe(204);
    const left = await keys();
    expect(left.filter((key) => mine.includes(key))).toEqual([]);
    expect(left).toContain(await sha256Hex('reset:b@example.com'));
  });

  it('지우지 못했으면 시도 횟수는 그대로다', async () => {
    const key = await sha256Hex(`reset:${EMAIL}`);
    await api.call('POST', '/api/auth/reset', { body: { email: EMAIL, authKey: randomHex(), recoveryCode: '0000' } });
    expect(await deleteUser(api.db, await userIdOf(api, EMAIL), '0'.repeat(64), [key])).toBe(false);
    expect(await api.db.prepare('SELECT count FROM auth_attempts WHERE key = ?').bind(key).first()).toEqual({ count: 1 });
  });

  it('비밀번호가 틀리면 401이고 지우지 않는다', async () => {
    await expectError(await remove(randomHex()), 401, 'bad_credentials');
    await expectError(await call('POST', '/api/account/delete', {}), 400, 'bad_request');
    expect((await call('GET', '/api/me')).status).toBe(200);
  });

  it('로그인과 같은 이메일 횟수를 써서 10번 틀리면 15분 동안 429다', async () => {
    const now = Date.now();
    for (let i = 0; i < 10; i++) expect((await remove(randomHex(), { now, ip: `198.51.100.${i}` })).status).toBe(401);
    await expectError(await remove(authKey, { now }), 429, 'too_many_attempts');
    await expectError(await api.call('POST', '/api/auth/login', { body: { email: EMAIL, authKey }, now }), 429, 'too_many_attempts');
    expect((await remove(authKey, { now: now + 15 * MINUTE })).status).toBe(204);
  });

  it('IP 횟수도 적용한다', async () => {
    // 로그인과 함께 세어, 30번 실패하면 그 IP의 31번째부터 막힌다.
    for (let i = 0; i < 30; i++) {
      await api.call('POST', '/api/auth/login', { body: { email: `u${i}@example.com`, authKey: randomHex() } });
    }
    await expectError(await remove(authKey), 429, 'too_many_attempts');
    expect((await remove(authKey, { ip: '198.51.100.7' })).status).toBe(204);
  });

  it('횟수는 본문을 다 읽은 때의 시각으로 센다', async () => {
    let time = Date.now();
    for (let i = 0; i < 10; i++) await remove(randomHex(), { now: time });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await gate;
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ authKey })));
        controller.close();
      },
    });
    const response = api.call('POST', '/api/account/delete', { cookie, body: stream, now: () => time });
    time += 15 * MINUTE;
    release();
    expect((await response).status).toBe(204);
  });
});
