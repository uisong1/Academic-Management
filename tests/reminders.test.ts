import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DUE_SQL, MAX_FAILED_DAYS, dueParams } from '../functions/_lib/db/reminders';
import { MAX_ITEMS, MAX_PROBES, MAX_SENDS, pushTtl, sendDueReminders } from '../functions/_lib/reminders';
import { sha256Hex } from '../functions/_lib/crypto';
import { addDays, kstNow } from '../shared/kst';
import type { Reminders } from '../shared/types';
import { cookieOf, createTestApi, randomHex, type CallOptions } from './helpers/api';
import { createDevice, fakePushService, vapidKeys, type Device } from './helpers/push';
import { addItem, dump, newImport, userIdOf } from './helpers/schedule';

// 계정을 스무 개 넘게 만드는 시험이 있다.
vi.setConfig({ testTimeout: 20_000 });

const EMAIL = 'a@example.com';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// 7일 전 알림까지 앞으로 올 만큼 먼 마감. 로그인(30일)이 살아 있는 동안이다.
const DATE = addDays(kstNow(Date.now()).date, 10);
const at = (date: string, time: string) => Date.parse(`${date}T${time}:00+09:00`);
const DUE = at(DATE, '15:00');
const DAY_BEFORE = DUE - DAY;
const SECRET = randomHex(16);

let api: Awaited<ReturnType<typeof createTestApi>>;
let service: ReturnType<typeof fakePushService>;
let cookie: string;
let authKey: string;
let recoveryCode: string;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  api = await createTestApi();
  Object.assign(api.env, await vapidKeys(), { CRON_SECRET: SECRET });
  service = fakePushService();
  vi.stubGlobal('fetch', service.fetch);
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
  ({ cookie, authKey, recoveryCode } = await api.signup(EMAIL));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  log.mockRestore();
  await api.dispose();
});

const run = (now: number) => sendDueReminders(api.env, now, service.fetch);
const cron = (authorization?: string, now = DAY_BEFORE) =>
  api.env && callCron(authorization, now);
async function callCron(authorization: string | undefined, now: number) {
  const { handleApi } = await import('../functions/_lib/app');
  return handleApi(
    new Request('https://app.test/api/internal/reminders', {
      method: 'POST',
      headers: authorization === undefined ? {} : { Authorization: authorization },
    }),
    api.env,
    now,
  );
}

/** 이 로그인으로 기기를 켜고, 시험 알림은 기록에서 지운다. */
async function enable(who = cookie, device?: Device, options: CallOptions = {}) {
  const target = device ?? (await createDevice());
  const res = await api.call('POST', '/api/reminders/subscription', { cookie: who, body: target.subscription, ...options });
  expect(res.status).toBe(201);
  service.sent.length = 0;
  return target;
}
const exam = (over: Record<string, unknown> = {}, who = cookie) =>
  addItem(api, who, { kind: 'exam', title: '중간고사', dueDate: DATE, dueTime: '15:00', place: '강의실 101', submitMethod: '', ...over });
const setOffsets = (offsets: unknown, options: CallOptions = {}) =>
  api.call('PUT', '/api/reminders', { cookie, body: { offsets }, ...options });
const read = async (who = cookie, now?: number) =>
  (await (await api.call('GET', '/api/reminders', { cookie: who, now })).json()) as Reminders;
const patch = (id: string, body: unknown, now?: number) => api.call('PATCH', `/api/items/${id}`, { cookie, body, now });
const messages = (device: Device) =>
  Promise.all(service.sent.filter(({ url }) => url === device.endpoint).map(async ({ body }) => JSON.parse(await device.open(body))));
const errorOf = async (res: Response) => [res.status, ((await res.json()) as { error: { code: string } }).error.code];

describe('보낼 시각', () => {
  it.each([
    ['1분 전', -MINUTE, 0],
    ['1ms 전', -1, 0],
    ['정각', 0, 1],
    ['29분 뒤', 29 * MINUTE, 1],
    ['30분 뒤', 30 * MINUTE, 1],
    ['31분 뒤', 31 * MINUTE, 0],
  ])('하루 전 15:00의 %s에는 %3$i건', async (_, late, count) => {
    await enable();
    await exam();
    expect(await run(DAY_BEFORE + late)).toEqual({ sent: count, failed: 0, left: 0 });
    expect(service.sent).toHaveLength(count);
  });

  it('제목과 본문, 누르면 열 화면을 담아 보낸다', async () => {
    const device = await enable();
    const { id } = await exam();
    await run(DAY_BEFORE);
    const [, month, day] = DATE.split('-').map(Number);
    const [message] = await messages(device);
    expect(message).toEqual({
      title: '내일 시험: 자료구조 중간고사',
      body: `${month}/${day}(${'일월화수목금토'[new Date(`${DATE}T00:00:00Z`).getUTCDay()]}) 15:00 · 강의실 101`,
      date: DATE,
      tag: id,
    });
    expect(service.sent[0]!.headers.get('TTL')).toBe(String(6 * 3600));
  });

  it('장소가 없으면 날짜와 시각만, 시각도 없으면 시각 미정이라고 쓴다', async () => {
    const device = await enable();
    await exam({ kind: 'assignment', title: '보고서', dueTime: null, place: '' });
    await run(at(addDays(DATE, -1), '09:00'));
    const [message] = await messages(device);
    expect(message.title).toBe('내일 과제: 자료구조 보고서');
    expect(message.body).toMatch(/^\d+\/\d+\(.\) 시각 미정$/);
  });

  it('시각 미정은 전날 09:00에 가고, 3시간 전 알림은 없다', async () => {
    await api.grantPass(EMAIL, { startsAt: Date.now() - 1000 });
    await enable();
    expect((await setOffsets([1440, 180])).status).toBe(200);
    await exam({ dueTime: null });
    const nine = at(DATE, '09:00');
    expect((await run(nine - DAY - MINUTE)).sent).toBe(0);
    expect((await run(nine - DAY)).sent).toBe(1);
    expect((await run(nine - 3 * HOUR)).sent).toBe(0);
    expect((await run(nine)).sent).toBe(0);
  });

  it('푸시 서비스에는 마감 전까지만, 길어도 6시간(3시간 전 알림은 1시간)만 맡긴다', async () => {
    expect(pushTtl(DUE, 1440, DAY_BEFORE)).toBe(6 * 3600);
    expect(pushTtl(DUE, 180, DUE - 150 * MINUTE)).toBe(3600);
    expect(pushTtl(DUE, 1440, DUE - 90_500)).toBe(90);
    expect(pushTtl(DUE, 180, DUE + 1)).toBe(0);
    await api.grantPass(EMAIL);
    await enable();
    await setOffsets([180]);
    await exam();
    await run(DUE - 180 * MINUTE);
    expect(service.sent.map(({ headers }) => headers.get('TTL'))).toEqual(['3600']);
  });

  it.each(['00:00', '00:10', '23:50', '23:59'])('한국 자정 앞뒤의 마감(%s)도 정각과 29분 뒤에 찾는다', async (dueTime) => {
    await enable();
    await exam({ dueTime, title: '하나' });
    const send = at(DATE, dueTime) - DAY;
    expect((await run(send - MINUTE)).sent).toBe(0);
    expect((await run(send)).sent).toBe(1);
    await exam({ dueTime, title: '둘' });
    expect((await run(send + 29 * MINUTE)).sent).toBe(1);
  });
});

describe('한 번만', () => {
  it('두 번 실행해도, 동시에 실행해도 1건이다', async () => {
    await enable();
    await exam();
    await Promise.all([run(DAY_BEFORE), run(DAY_BEFORE), run(DAY_BEFORE + 1000)]);
    await run(DAY_BEFORE + MINUTE);
    expect(service.sent).toHaveLength(1);
  });

  it('학기권으로 고른 네 번이 각각 한 번씩 간다', async () => {
    await api.grantPass(EMAIL);
    await enable();
    expect((await setOffsets([180, 1440, 4320, 10080])).status).toBe(200);
    await exam();
    for (const minutes of [10080, 4320, 1440, 180]) {
      const send = DUE - minutes * MINUTE;
      expect([minutes, (await run(send - MINUTE)).sent]).toEqual([minutes, 0]);
      expect([minutes, (await run(send)).sent]).toEqual([minutes, 1]);
      expect([minutes, (await run(send + MINUTE)).sent]).toEqual([minutes, 0]);
    }
  });

  it('일시 오류로 하나도 못 보냈으면 다음 실행이 다시 보낸다', async () => {
    await enable();
    await exam();
    service.answer = () => 503;
    expect(await run(DAY_BEFORE)).toEqual({ sent: 0, failed: 1, left: 0 });
    service.answer = () => { throw new TypeError('끊김'); };
    expect(await run(DAY_BEFORE + MINUTE)).toEqual({ sent: 0, failed: 1, left: 0 });
    service.answer = () => 201;
    expect(await run(DAY_BEFORE + 2 * MINUTE)).toEqual({ sent: 1, failed: 0, left: 0 });
    expect(await run(DAY_BEFORE + 3 * MINUTE)).toEqual({ sent: 0, failed: 0, left: 0 });
  });

  it('한 기기라도 받았으면 다시 보내지 않는다', async () => {
    const phone = await enable();
    const login = await api.call('POST', '/api/auth/login', { body: { email: EMAIL, authKey } });
    await enable(cookieOf(login));
    await exam();
    service.answer = (url) => (url === phone.endpoint ? 201 : 503);
    expect(await run(DAY_BEFORE)).toEqual({ sent: 1, failed: 1, left: 0 });
    expect(await run(DAY_BEFORE + MINUTE)).toEqual({ sent: 0, failed: 0, left: 0 });
  });

  it('30일 지난 기록은 지운다', async () => {
    await enable();
    const { id } = await exam();
    const now = DAY_BEFORE - HOUR;
    const add = (due: string, sentAt: number) =>
      api.db.prepare('INSERT INTO reminder_log (item_id, offset, due_key, sent_at) VALUES (?, 1440, ?, ?)').bind(id, due, sentAt).run();
    await add('옛것', now - 30 * DAY - 1);
    await add('남길 것', now - 30 * DAY + 1);
    await run(now);
    const { results } = await api.db.prepare('SELECT due_key FROM reminder_log').all();
    expect(results).toEqual([{ due_key: '남길 것' }]);
  });
});

describe('일정이 바뀌면', () => {
  it('완료했거나 지운 일정은 보내지 않는다', async () => {
    await enable();
    const done = await exam({ kind: 'assignment' });
    const gone = await exam();
    await patch(done.id, { done: true });
    await api.call('DELETE', `/api/items/${gone.id}`, { cookie });
    expect(await run(DAY_BEFORE)).toEqual({ sent: 0, failed: 0, left: 0 });
  });

  it('마감을 바꾸면 새 마감으로 다시 간다', async () => {
    await enable();
    const { id } = await exam();
    expect((await run(DAY_BEFORE)).sent).toBe(1);
    await patch(id, { dueTime: '18:00' }, DAY_BEFORE + HOUR);
    expect((await run(DAY_BEFORE + 2 * HOUR)).sent).toBe(0);
    expect((await run(DAY_BEFORE + 3 * HOUR)).sent).toBe(1);
  });

  it('보낼 시각보다 늦게 만들었거나 마감을 옮긴 일정은 보내지 않는다', async () => {
    await enable();
    const late = await api.call('POST', '/api/items', {
      cookie, now: DAY_BEFORE + 1, body: { kind: 'exam', title: '늦게', courseName: '자료구조', dueDate: DATE, dueTime: '15:00' },
    });
    expect(late.status).toBe(201);
    const { id } = await exam({ dueTime: '20:00' });
    await patch(id, { dueTime: '15:00' }, DAY_BEFORE + MINUTE);
    expect((await run(DAY_BEFORE + 2 * MINUTE)).sent).toBe(0);
  });

  it('파일로 날짜를 늦게 바꾼 일정도 보내지 않고, 날짜가 그대로면 보낸다', async () => {
    await enable();
    const moved = await exam({ dueTime: '20:00', title: '옮김' });
    const same = await exam({ title: '그대로' });
    const res = await api.call('POST', '/api/imports', {
      cookie,
      now: DAY_BEFORE + MINUTE,
      body: { ...newImport([]), updates: [moved, same].map(({ id }) => ({ itemId: id, dueDate: DATE, dueTime: '15:00' })) },
    });
    expect(res.status).toBe(201);
    expect((await run(DAY_BEFORE + 2 * MINUTE)).sent).toBe(1);
  });

  it('제목을 고치거나 완료를 눌렀다 풀어도 기다리던 알림은 간다', async () => {
    const device = await enable();
    const { id } = await exam({ kind: 'assignment' });
    await patch(id, { done: true }, DAY_BEFORE - 2 * MINUTE);
    await patch(id, { done: false }, DAY_BEFORE - MINUTE);
    await patch(id, { title: '바꾼 제목', dueDate: DATE, dueTime: '15:00', done: false }, DAY_BEFORE + MINUTE);
    expect((await run(DAY_BEFORE + 2 * MINUTE)).sent).toBe(1);
    expect((await messages(device))[0].title).toBe('내일 과제: 자료구조 바꾼 제목');
  });

  it('보낼 시각이 지난 뒤 완료를 풀면 늦은 알림을 보내지 않는다', async () => {
    await enable();
    const { id } = await exam({ kind: 'assignment' });
    const other = await exam({ kind: 'assignment' });
    for (const each of [id, other.id]) await patch(each, { done: true });
    await patch(id, { done: false }, DAY_BEFORE + MINUTE);
    await patch(other.id, { kind: 'exam' }, DAY_BEFORE + MINUTE);
    expect((await run(DAY_BEFORE + 2 * MINUTE)).sent).toBe(0);
  });
});

describe('고른 시각', () => {
  it('무료는 하루 전만 켜고 끌 수 있고, 다른 값은 403이며 저장하지 않는다', async () => {
    expect(await read()).toMatchObject({ offsets: [1440], multiple: false, device: null, devices: 0 });
    for (const offsets of [[180], [1440, 180], [10080, 4320, 1440, 180]]) {
      expect(await errorOf(await setOffsets(offsets))).toEqual([403, 'pass_required']);
    }
    expect((await dump(api)).reminder_settings).toEqual([]);
    expect((await setOffsets([])).status).toBe(200);
    expect((await read()).offsets).toEqual([]);
    await enable();
    await exam();
    expect((await run(DAY_BEFORE)).sent).toBe(0);
    expect((await setOffsets([1440])).status).toBe(200);
    expect((await run(DAY_BEFORE)).sent).toBe(1);
  });

  it.each([[[60]], [['1440']], [[1440, 1440]], [1440], [null], [[1440.5]], [[10080, 4320, 1440, 180, 180]]])(
    '틀린 값은 400: %j', async (offsets) => {
      await api.grantPass(EMAIL);
      expect(await errorOf(await setOffsets(offsets))).toEqual([400, 'bad_request']);
    },
  );

  it('학기권이 끝나면 저장된 값과 상관없이 하루 전만 간다', async () => {
    await api.grantPass(EMAIL, { endsAt: DUE - 4320 * MINUTE });
    await enable();
    await setOffsets([10080, 4320, 1440, 180]);
    await exam();
    expect((await read()).multiple).toBe(true);
    expect((await run(DUE - 10080 * MINUTE)).sent).toBe(1);
    expect((await run(DUE - 4320 * MINUTE)).sent).toBe(0);
    expect((await run(DAY_BEFORE)).sent).toBe(1);
    expect((await run(DUE - 180 * MINUTE)).sent).toBe(0);
    expect(await read(cookie, DAY_BEFORE)).toMatchObject({ offsets: [1440], multiple: false });
  });

  it('학기권이 끝났을 때 하루 전을 꺼 두었으면 아무것도 가지 않는다', async () => {
    await api.grantPass(EMAIL, { endsAt: DUE - 8 * DAY });
    await enable();
    await setOffsets([10080, 180]);
    await exam();
    for (const minutes of [10080, 4320, 1440, 180]) expect((await run(DUE - minutes * MINUTE)).sent).toBe(0);
    expect((await read(cookie, DAY_BEFORE)).offsets).toEqual([]);
  });
});

describe('기기와 로그인', () => {
  it('켜면 바로 시험 알림 1건이 가고, 이 기기의 상태를 알려 준다', async () => {
    const device = await createDevice();
    const res = await api.call('POST', '/api/reminders/subscription', { cookie, body: device.subscription });
    expect([res.status, await res.json()]).toEqual([201, { test: 'sent' }]);
    expect(await messages(device)).toEqual([{ title: expect.any(String), body: expect.any(String), tag: 'test' }]);
    const state = await read();
    expect(state).toMatchObject({ publicKey: api.env.VAPID_PUBLIC_KEY, device: await sha256Hex(device.endpoint), devices: 1 });
    expect(Math.abs(state.until - (Date.now() + 30 * DAY))).toBeLessThan(MINUTE);
    expect(JSON.stringify(state)).not.toContain('fcm.googleapis');
  });

  it.each([400, 401, 403, 413])('시험 알림이 %i로 거절되면 켜지 않고, 켜 두었던 같은 기기도 지운다', async (status) => {
    const device = await enable();
    service.answer = () => status;
    const res = await api.call('POST', '/api/reminders/subscription', { cookie, body: device.subscription });
    expect(await errorOf(res)).toEqual([409, 'push_rejected']);
    expect((await dump(api)).push_subscriptions).toEqual([]);
    expect(await read()).toMatchObject({ device: null, devices: 0 });
  });

  it('시험 알림이 일시 오류면 저장은 하고, 못 쓰는 구독이면 저장하지 않는다', async () => {
    const device = await createDevice();
    const post = () => api.call('POST', '/api/reminders/subscription', { cookie, body: device.subscription });
    service.answer = () => 410;
    expect(await errorOf(await post())).toEqual([409, 'push_gone']);
    expect((await dump(api)).push_subscriptions).toEqual([]);
    service.answer = () => 503;
    expect(await (await post()).json()).toEqual({ test: 'failed' });
    expect((await dump(api)).push_subscriptions).toHaveLength(1);
  });

  it('알 수 없는 푸시 주소와 깨진 키는 400이고 요청을 보내지 않는다', async () => {
    const { subscription } = await createDevice();
    const { keys } = subscription;
    for (const body of [
      {},
      { ...subscription, endpoint: 'https://evil.test/push' },
      { ...subscription, endpoint: subscription.endpoint.replace('https', 'http') },
      { ...subscription, keys: undefined },
      { ...subscription, keys: { ...keys, auth: 'abc' } },
      { ...subscription, keys: { ...keys, p256dh: `B${'A'.repeat(86)}` } },
    ]) {
      const res = await api.call('POST', '/api/reminders/subscription', { cookie, body });
      expect(await errorOf(res)).toEqual([400, 'bad_request']);
    }
    expect(service.sent).toEqual([]);
    expect((await dump(api)).push_subscriptions).toEqual([]);
  });

  it('410이면 그 구독만 지우고, 404도 같다', async () => {
    for (const status of [410, 404]) {
      const phone = await enable();
      const other = cookieOf(await api.call('POST', '/api/auth/login', { body: { email: EMAIL, authKey } }));
      const laptop = await enable(other);
      await exam({ title: `시험 ${status}` });
      service.answer = (url) => (url === phone.endpoint ? status : 201);
      expect(await run(DAY_BEFORE)).toEqual({ sent: 1, failed: 0, left: 0 });
      const rows = (await dump(api)).push_subscriptions as { endpoint: string }[];
      expect(rows.map(({ endpoint }) => endpoint)).toEqual([laptop.endpoint]);
      service.answer = () => 201;
      await api.db.prepare('DELETE FROM push_subscriptions').run();
    }
  });

  it('로그아웃, 비밀번호 다시 만들기, 탈퇴 뒤에는 0건이고 구독 행이 없다', async () => {
    await exam();
    const ends: [string, () => Promise<Response>][] = [
      ['logout', () => api.call('POST', '/api/auth/logout', { cookie })],
      ['reset', () => api.call('POST', '/api/auth/reset', { body: { email: EMAIL, authKey, recoveryCode } })],
      ['delete', () => api.call('POST', '/api/account/delete', { cookie, body: { authKey } })],
    ];
    for (const [name, end] of ends) {
      cookie = cookieOf(await api.call('POST', '/api/auth/login', { body: { email: EMAIL, authKey } }));
      await enable();
      expect([name, (await end()).ok]).toEqual([name, true]);
      expect([name, (await dump(api)).push_subscriptions]).toEqual([name, []]);
      expect([name, (await run(DAY_BEFORE)).sent]).toEqual([name, 0]);
    }
    const left = await dump(api);
    expect([left.reminder_settings, left.reminder_log]).toEqual([[], []]);
  });

  it('로그인이 만료되면 구독 행이 남아 있어도 보내지 않고, 켜진 기기로 세지 않는다', async () => {
    await enable();
    await exam();
    await api.db.prepare('UPDATE sessions SET expires_at = ?').bind(DAY_BEFORE).run();
    expect((await run(DAY_BEFORE)).sent).toBe(0);
    expect((await dump(api)).push_subscriptions).toHaveLength(1);
    const again = cookieOf(await api.call('POST', '/api/auth/login', { now: DAY_BEFORE, body: { email: EMAIL, authKey } }));
    expect(await read(again, DAY_BEFORE)).toMatchObject({ device: null, devices: 0 });
  });

  it('같은 기기를 B가 등록하면 B의 것이 되고 A의 알림은 가지 않는다', async () => {
    const device = await enable();
    await exam({ title: 'A의 시험' });
    const b = (await api.signup('b@example.com')).cookie;
    await exam({ title: 'B의 시험' }, b);
    await enable(b, device);
    expect((await run(DAY_BEFORE)).sent).toBe(1);
    expect((await messages(device)).map(({ title }) => title)).toEqual(['내일 시험: 자료구조 B의 시험']);
    expect(await read()).toMatchObject({ device: null, devices: 0 });
  });

  it('로그아웃하지 않은 브라우저에서 다른 계정으로 로그인하면 앞 계정의 로그인과 구독이 끝난다', async () => {
    const other = await api.signup('b@example.com');
    const login = (body: unknown) => api.call('POST', '/api/auth/login', { cookie, body });
    await enable();
    await exam();
    // 틀린 비밀번호로는 앞 로그인이 끝나지 않는다.
    expect((await login({ email: 'b@example.com', authKey: randomHex() })).status).toBe(401);
    expect((await read()).devices).toBe(1);
    expect((await login({ email: 'b@example.com', authKey: other.authKey })).status).toBe(200);
    expect((await run(DAY_BEFORE)).sent).toBe(0);
    expect((await api.call('GET', '/api/me', { cookie })).status).toBe(401);
  });

  it('한 로그인에는 마지막 구독 하나만 남고, 계정에는 새것부터 10개까지 남는다', async () => {
    await enable();
    const last = await enable();
    expect(await read()).toMatchObject({ device: await sha256Hex(last.endpoint), devices: 1 });
    let newest = cookie;
    for (let i = 0; i < 10; i++) {
      newest = cookieOf(await api.call('POST', '/api/auth/login', { ip: `203.0.113.${i}`, body: { email: EMAIL, authKey } }));
      await enable(newest, undefined, { now: Date.now() + (i + 1) * 1000 });
    }
    expect((await dump(api)).push_subscriptions).toHaveLength(10);
    expect(await read()).toMatchObject({ device: null, devices: 10 });
    expect((await read(newest)).device).not.toBeNull();
  });

  it('끄면 이 기기만 꺼지고, 다시 꺼도 204다', async () => {
    const other = cookieOf(await api.call('POST', '/api/auth/login', { body: { email: EMAIL, authKey } }));
    await enable();
    const laptop = await enable(other);
    await exam();
    for (let i = 0; i < 2; i++) {
      expect((await api.call('DELETE', '/api/reminders/subscription', { cookie })).status).toBe(204);
    }
    await run(DAY_BEFORE);
    expect(service.sent.map(({ url }) => url)).toEqual([laptop.endpoint]);
  });
});

describe('한 번에 보내는 양', () => {
  const fill = async (who: string, count: number, prefix = '일정') => {
    const items = Array.from({ length: count }, (_, i) => ({
      kind: 'exam', title: `${prefix} ${i}`, courseName: '자료구조', dueDate: DATE, dueTime: '15:00', place: '', scope: '', submitMethod: '',
    }));
    const res = await api.call('POST', '/api/imports', { cookie: who, body: newImport(items) });
    expect(res.status).toBe(201);
  };

  it('한도보다 1건 많으면 한도만큼 보내고 나머지는 다음 분에 보낸다', async () => {
    await enable();
    await fill(cookie, MAX_ITEMS + 1);
    expect((await run(DAY_BEFORE)).sent).toBe(MAX_ITEMS);
    expect((await run(DAY_BEFORE + MINUTE)).sent).toBe(1);
    expect((await run(DAY_BEFORE + 2 * MINUTE)).sent).toBe(0);
  });

  it('한도를 넘으면 남은 일정 수를 함께 알려 준다', async () => {
    await enable();
    await fill(cookie, MAX_ITEMS + 7);
    const res = await cron(`Bearer ${SECRET}`);
    expect(await res.json()).toEqual({ sent: MAX_ITEMS, failed: 0, left: 7 });
    expect(await run(DAY_BEFORE + MINUTE)).toEqual({ sent: 7, failed: 0, left: 0 });
  });

  it('기기가 많아도 전송은 한도를 넘지 않고, 일정 하나는 모든 기기에 함께 간다', async () => {
    await enable();
    for (let i = 1; i < 7; i++) {
      await enable(cookieOf(await api.call('POST', '/api/auth/login', { ip: `203.0.113.${i}`, body: { email: EMAIL, authKey } })));
    }
    await fill(cookie, 8);
    let total = 0;
    for (let minute = 0; total < 56; minute++) {
      const { sent } = await run(DAY_BEFORE + minute * MINUTE);
      expect(sent).toBeGreaterThan(0);
      expect(sent).toBeLessThanOrEqual(MAX_SENDS);
      expect(sent % 7).toBe(0);
      total += sent;
    }
    expect(total).toBe(56);
  });

  it('한 사람의 일정이 많이 밀리거나 계속 실패해도 다른 사람의 알림이 먼저 간다', async () => {
    const mine = await enable();
    await fill(cookie, 50);
    const b = (await api.signup('b@example.com')).cookie;
    const theirs = await enable(b);
    await fill(b, 1);
    service.answer = (url) => (url === mine.endpoint ? 503 : 201);
    await run(DAY_BEFORE);
    expect(service.sent.filter(({ url }) => url === theirs.endpoint)).toHaveLength(1);
  });

  it('보낼 일정을 색인으로 찾고 표를 훑지 않는다', async () => {
    const plan = await api.db.prepare(`EXPLAIN QUERY PLAN ${DUE_SQL}`).bind(...dueParams(DAY_BEFORE, 20)).all<{ detail: string }>();
    const details = (plan.results as { detail: string }[]).map(({ detail }) => detail);
    expect(details.filter((detail) => detail.includes('items_due'))).toHaveLength(2);
    expect(details.filter((detail) => /^SCAN (?!w\b|json_each|due\b|open\b|ranked\b|\(|value|o\b)/.test(detail))).toEqual([]);
  });
});

describe('계속 실패하는 기기', () => {
  interface Row { endpoint: string; failed_days: number; failed_at: number | null }
  const rows = async () => (await dump(api)).push_subscriptions as unknown as Row[];
  const loginAgain = async (key: string, email: string, i: number) =>
    cookieOf(await api.call('POST', '/api/auth/login', { ip: `203.0.113.${i + 1}`, body: { email, authKey: key } }));
  const sentTo = (device: Device) => service.sent.filter(({ url }) => url === device.endpoint).length;

  /** 계정마다 기기를 켜고 같은 마감의 시험을 넣는다. */
  async function crowd(accounts: number, devicesEach: number) {
    const dead = new Set<string>();
    const cookies: string[] = [];
    for (let i = 0; i < accounts; i++) {
      const email = `dead${i}@example.com`;
      const user = await api.signup(email);
      cookies.push(user.cookie);
      dead.add((await enable(user.cookie)).endpoint);
      for (let j = 1; j < devicesEach; j++) dead.add((await enable(await loginAgain(user.authKey, email, i * 10 + j))).endpoint);
    }
    return { dead, cookies };
  }

  it('두 계정의 죽은 기기 20대가 처음 실패해도, 한 대뿐인 사람은 첫 실행에 받는다', async () => {
    const { dead, cookies } = await crowd(2, 10);
    for (const each of cookies) await exam({ dueTime: '14:59' }, each);
    const mine = await enable();
    await exam();
    service.answer = (url) => (dead.has(url) ? 503 : 201);
    await run(DAY_BEFORE);
    expect(sentTo(mine)).toBe(1);
  });

  it.each([[2, 10, 503], [20, 1, 403]])(
    '%i계정 x %i대가 앞에서 %i로 실패했으면, 다음 마감은 멀쩡한 기기가 첫 실행에 받는다', async (accounts, each, status) => {
      const { dead, cookies } = await crowd(accounts, each);
      for (const who of cookies) {
        await exam({ dueDate: addDays(DATE, -1), title: '먼저' }, who);
        await exam({ dueTime: '14:59' }, who);
      }
      const mine = await enable();
      await exam();
      service.answer = (url) => (dead.has(url) ? status : 201);
      await run(DAY_BEFORE - DAY);
      expect((await rows()).filter(({ failed_days }) => failed_days === 1)).toHaveLength(20);
      service.sent.length = 0;
      const counts = await run(DAY_BEFORE);
      expect(sentTo(mine)).toBe(1);
      expect(counts).toMatchObject({ sent: 1, failed: MAX_PROBES });
    },
    60_000,
  );

  it('기록이 없던 기기 20대가 403이어도, 멀쩡한 기기는 늦어도 다음 실행에 받는다', async () => {
    const { dead, cookies } = await crowd(20, 1);
    for (const who of cookies) await exam({ dueTime: '14:59' }, who);
    const mine = await enable();
    await exam();
    service.answer = (url) => (dead.has(url) ? 403 : 201);
    await run(DAY_BEFORE);
    await run(DAY_BEFORE + MINUTE);
    expect(sentTo(mine)).toBe(1);
  });

  it('실패하던 기기만 있으면 실행마다 조금씩, 오래 못 본 것부터 돌아가며 확인한다', async () => {
    const { cookies } = await crowd(10, 1);
    for (const who of cookies) await exam({}, who);
    service.answer = () => 503;
    await run(DAY_BEFORE);
    service.sent.length = 0;
    for (let minute = 1; minute <= 3; minute++) {
      expect(await run(DAY_BEFORE + minute * MINUTE)).toEqual({ sent: 0, failed: MAX_PROBES, left: 10 - MAX_PROBES });
    }
    expect(new Set(service.sent.map(({ url }) => url)).size).toBe(10);
  });

  it('멀쩡한 기기와 실패하던 기기가 함께 있으면 멀쩡한 기기가 먼저이고, 실패하던 기기도 확인한다', async () => {
    const good = await enable();
    const bad = await enable(await loginAgain(authKey, EMAIL, 1));
    await exam({ dueTime: '14:00' });
    await exam();
    service.answer = (url) => (url === bad.endpoint ? 503 : 201);
    await run(DAY_BEFORE - HOUR);
    service.sent.length = 0;
    service.answer = () => 201;
    expect(await run(DAY_BEFORE)).toEqual({ sent: 2, failed: 0, left: 0 });
    expect([sentTo(good), sentTo(bad)]).toEqual([1, 1]);
    expect((await rows()).map(({ failed_days, failed_at }) => [failed_days, failed_at])).toEqual([[0, null], [0, null]]);
  });

  it('푸시 서비스가 몇 시간 멈췄다가 돌아오면 구독이 모두 남고 알림이 다시 간다', async () => {
    const { cookies } = await crowd(3, 1);
    for (const who of cookies) {
      for (const dueTime of ['12:00', '13:00', '14:00', '15:00']) await exam({ dueTime }, who);
    }
    service.answer = () => 503;
    for (let minute = 0; minute < 170; minute += 5) await run(DAY_BEFORE - 3 * HOUR + minute * MINUTE);
    expect((await rows()).map(({ failed_days }) => failed_days)).toEqual([1, 1, 1]);
    service.answer = () => 201;
    expect((await run(DAY_BEFORE)).sent).toBe(3);
    expect((await rows()).map(({ failed_days, failed_at }) => [failed_days, failed_at])).toEqual(Array(3).fill([0, null]));
  });

  it(`서로 다른 ${MAX_FAILED_DAYS}일에 이어서 실패하면 지우고, 사이에 한 번이라도 가면 처음부터 센다`, async () => {
    await enable();
    const day = (i: number) => addDays(DATE, i - 9);
    for (let i = 0; i < 9; i++) await exam({ dueDate: addDays(day(i), 1) });
    const go = async (i: number, status: number) => {
      service.answer = () => status;
      await run(at(day(i), '15:00'));
      await run(at(day(i), '15:01'));
      return (await rows()).map(({ failed_days }) => failed_days);
    };
    for (let i = 0; i < MAX_FAILED_DAYS - 1; i++) expect(await go(i, i % 2 ? 403 : 503)).toEqual([i + 1]);
    expect(await go(MAX_FAILED_DAYS - 1, 201)).toEqual([0]);
    // 남은 날은 직접 앞당겨 센다.
    await api.db.prepare('UPDATE push_subscriptions SET failed_days = ?, failed_at = ?')
      .bind(MAX_FAILED_DAYS - 1, at(day(MAX_FAILED_DAYS - 1), '15:01')).run();
    expect(await go(MAX_FAILED_DAYS, 503)).toEqual([]);
  });

  it.each([400, 401, 403, 413])('%i로 거절된 일정은 다시 보내지 않고, 다음 일정은 보내 본다', async (status) => {
    await enable();
    await exam();
    await exam({ dueTime: '15:10', title: '다음' });
    service.answer = () => status;
    expect(await run(DAY_BEFORE)).toEqual({ sent: 0, failed: 1, left: 0 });
    expect(await run(DAY_BEFORE + MINUTE)).toEqual({ sent: 0, failed: 0, left: 0 });
    service.answer = () => 201;
    expect(await run(DAY_BEFORE + 10 * MINUTE)).toEqual({ sent: 1, failed: 0, left: 0 });
  });

  it('실패했던 기기도 되살아나면, 같은 때의 일정 두 건을 멀쩡한 기기와 똑같이 받는다', async () => {
    const phone = await enable();
    const laptop = await enable(await loginAgain(authKey, EMAIL, 1));
    await exam({ dueDate: addDays(DATE, -1), title: '먼저' });
    service.answer = (url) => (url === phone.endpoint ? 503 : 201);
    await run(DAY_BEFORE - DAY);
    await exam({ title: '하나' });
    await exam({ title: '둘' });
    service.answer = () => 201;
    service.sent.length = 0;
    await run(DAY_BEFORE);
    expect([sentTo(phone), sentTo(laptop)]).toEqual([2, 2]);
  });

  it('한 번 거절돼도, 아직 보내 보지 않은 다른 일정은 보낸다', async () => {
    const mine = await enable();
    await exam({ title: '하나' });
    await exam({ title: '둘' });
    let first = true;
    service.answer = () => (first ? ((first = false), 403) : 201);
    service.sent.length = 0;
    for (let minute = 0; minute < 3; minute++) await run(DAY_BEFORE + minute * MINUTE);
    expect(sentTo(mine)).toBe(2);
  });

  it('없어진 기기뿐이었으면 일정을 놓아, 실패하던 다른 기기가 다음에 받는다', async () => {
    const flaky = await enable();
    const gone = await enable(await loginAgain(authKey, EMAIL, 1));
    await exam({ dueDate: addDays(DATE, -1), title: '먼저' });
    service.answer = (url) => (url === flaky.endpoint ? 503 : 201);
    await run(DAY_BEFORE - DAY);
    await exam();
    service.answer = (url) => (url === gone.endpoint ? 410 : 503);
    await run(DAY_BEFORE);
    service.answer = () => 201;
    service.sent.length = 0;
    expect(await run(DAY_BEFORE + MINUTE)).toMatchObject({ sent: 1 });
    expect(sentTo(flaky)).toBe(1);
  });

  it('한 기기는 거절되고 한 기기는 일시 오류면, 그 일정을 다시 보낸다', async () => {
    const refused = await enable();
    const busy = await enable(await loginAgain(authKey, EMAIL, 1));
    await exam();
    service.answer = (url) => (url === refused.endpoint ? 403 : 503);
    expect(await run(DAY_BEFORE)).toEqual({ sent: 0, failed: 2, left: 0 });
    service.answer = () => 201;
    expect(await run(DAY_BEFORE + MINUTE)).toEqual({ sent: 2, failed: 0, left: 0 });
    expect([sentTo(refused), sentTo(busy)]).toEqual([2, 2]);
  });

  it('확인용 알림이 일시 오류였던 기기는 멀쩡한 기기 뒤로 가고, 다시 켜면 처음부터 센다', async () => {
    const device = await createDevice();
    const post = () => api.call('POST', '/api/reminders/subscription', { cookie, body: device.subscription });
    service.answer = () => 429;
    expect(await (await post()).json()).toEqual({ test: 'failed' });
    expect(await rows()).toMatchObject([{ failed_days: 1, failed_at: expect.any(Number) }]);
    service.answer = () => 201;
    expect(await (await post()).json()).toEqual({ test: 'sent' });
    expect(await rows()).toMatchObject([{ failed_days: 0, failed_at: null }]);
  });
});

describe('예약 실행 주소', () => {
  it('비밀 값이 맞으면 Origin 없이도 되고 개수만 준다', async () => {
    await enable();
    await exam();
    const res = await cron(`Bearer ${SECRET}`);
    expect([res.status, await res.json()]).toEqual([200, { sent: 1, failed: 0, left: 0 }]);
  });

  it('틀리거나 없으면 없는 주소와 똑같은 404이고 보내지 않는다', async () => {
    await enable();
    await exam();
    const none = await (await api.call('POST', '/api/none')).text();
    for (const value of [undefined, '', SECRET, 'Bearer ', `Bearer ${SECRET}x`, `Bearer ${randomHex(16)}`, `Basic ${SECRET}`]) {
      const res = await cron(value);
      expect([value === undefined, res.status, await res.text()]).toEqual([value === undefined, 404, none]);
    }
    for (const unset of [undefined, '']) {
      api.env.CRON_SECRET = unset;
      for (const value of ['Bearer ', 'Bearer undefined', undefined]) expect((await cron(value)).status).toBe(404);
    }
    expect(service.sent).toEqual([]);
  });

  it('다른 주소는 Origin 검사를 그대로 받는다', async () => {
    const { subscription } = await createDevice();
    for (const [method, path] of [['POST', '/api/reminders/subscription'], ['PUT', '/api/reminders'], ['DELETE', '/api/reminders/subscription']]) {
      expect(await errorOf(await api.call(method!, path!, { cookie, origin: null, body: subscription }))).toEqual([403, 'bad_origin']);
    }
  });
});

it('키가 없으면 503 push_unavailable이고, 끄기는 된다', async () => {
  await enable();
  await exam();
  api.env.VAPID_PRIVATE_KEY = undefined;
  const { subscription } = await createDevice();
  for (const [method, path, body] of [
    ['GET', '/api/reminders'],
    ['PUT', '/api/reminders', { offsets: [1440] }],
    ['POST', '/api/reminders/subscription', subscription],
  ] as [string, string, unknown?][]) {
    expect(await errorOf(await api.call(method, path, { cookie, body }))).toEqual([503, 'push_unavailable']);
  }
  expect(await errorOf(await cron(`Bearer ${SECRET}`))).toEqual([503, 'push_unavailable']);
  // 보내지 못했으니 차지한 기록도 없다.
  expect((await dump(api)).reminder_log).toEqual([]);
  expect((await api.call('DELETE', '/api/reminders/subscription', { cookie })).status).toBe(204);
  expect((await dump(api)).push_subscriptions).toEqual([]);
});

it('로그에 푸시 주소, 키, 일정 내용이 남지 않는다', async () => {
  const device = await enable();
  await exam({ title: '비밀시험' });
  service.answer = () => 500;
  await run(DAY_BEFORE);
  service.answer = () => { throw new TypeError(`실패: ${device.endpoint}`); };
  await run(DAY_BEFORE + MINUTE);
  const logged = JSON.stringify(log.mock.calls, (_, value) => (value instanceof Error ? value.message : value));
  expect(logged).toContain('500');
  for (const secret of ['fcm.googleapis', device.subscription.keys.auth, device.subscription.keys.p256dh, '비밀시험', EMAIL, SECRET]) {
    expect(logged).not.toContain(secret);
  }
});

it('이미 있던 일정에는 마이그레이션 시각이 적혀, 지나간 알림이 한꺼번에 가지 않는다', async () => {
  const { readFileSync } = await import('node:fs');
  const sql = readFileSync(new URL('../migrations/0005_reminders.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  await exam();
  const before = (await dump(api)).daily_counts;
  const userId = await userIdOf(api, EMAIL);
  // 0005 앞의 상태로 되돌린 뒤, 0010의 트리거와 행이 있는 채로 다시 적용한다.
  await api.db.batch(
    ['DROP TABLE reminder_log', 'DROP TABLE reminder_settings', 'DROP TABLE push_subscriptions', 'DROP INDEX items_due',
      'ALTER TABLE items DROP COLUMN deadline_changed_at'].map((each) => api.db.prepare(each)),
  );
  await api.db.batch((sql.match(/[^;]+;/g) ?? []).map((each) => api.db.prepare(each.trim())));
  const [item] = (await dump(api, userId)).items as { deadline_changed_at: number }[];
  expect(Math.abs(item!.deadline_changed_at - Date.now())).toBeLessThan(MINUTE);
  expect((await dump(api)).daily_counts).toEqual(before);
  await enable();
  expect((await run(DAY_BEFORE)).sent).toBe(1);
});

describe('로그인 연장', () => {
  it('2주마다 앱을 열면 16주 뒤에도 알림이 온다', async () => {
    await enable();
    const start = Date.now();
    for (let day = 14; day <= 112; day += 14) {
      expect((await api.call('GET', '/api/me', { cookie, now: start + day * DAY })).status).toBe(200);
    }
    const dueDate = addDays(kstNow(start).date, 114);
    await exam({ dueDate });
    expect((await run(at(dueDate, '15:00') - DAY)).sent).toBe(1);
  });
});

it('다른 기기가 켜져 있는지 셀 때 이 기기는 뺀다', async () => {
  const { othersOn } = await import('../src/app/push');
  expect(othersOn({ device: null, devices: 0 })).toBe(false);
  expect(othersOn({ device: 'a', devices: 1 })).toBe(false);
  expect(othersOn({ device: 'a', devices: 2 })).toBe(true);
  expect(othersOn({ device: null, devices: 1 })).toBe(true);
});
