import { TEST_MESSAGE, readOffsets, reminderMessage } from '../../shared/reminders';
import type { Reminders } from '../../shared/types';
import { requireUser } from './auth';
import { sha256Hex, timingSafeEqual } from './crypto';
import * as db from './db/reminders';
import type { Env } from './env';
import { ApiError, json, noContent, readJson } from './http';
import { createVapid, readPushTarget, sendPush, type Vapid } from './webpush';

/**
 * 한 번 실행에 보내는 양. 나머지는 다음 분에 보낸다. 무료 요금제의 CPU 10ms와 바깥 요청 50번 안에 들어야 한다.
 * 전송 한 번의 암호화가 workerd에서 0.19ms쯤이고(2026-12), 요청을 만드는 일이 더 붙어 40번은 10ms를 넘을 수 있다.
 */
export const MAX_ITEMS = 20;
export const MAX_SENDS = 20;
/** Workers는 응답을 기다리는 연결을 한 번에 6개까지만 연다. 더 만들면 기다리다 시간 제한에 걸린다. */
const CONNECTIONS = 6;
const LOG_DAYS = 30;

const badRequest = (message: string) => new ApiError(400, 'bad_request', message);

async function requireVapid(env: Env, now: number): Promise<Vapid> {
  const vapid = await createVapid(env, now);
  if (!vapid) throw new ApiError(503, 'push_unavailable', '알림은 준비 중이에요.');
  return vapid;
}

async function state(env: Env, vapid: Vapid, user: { id: string; session: string }, now: number): Promise<Response> {
  const { offsets, multiple, endpoint, devices, until } = await db.readReminders(env.DB, user.id, user.session, now);
  const body: Reminders = {
    publicKey: vapid.publicKey,
    offsets,
    multiple,
    device: endpoint && (await sha256Hex(endpoint)),
    devices,
    until,
  };
  return json(body);
}

export async function getReminders(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  return state(env, await requireVapid(env, clock()), user, clock());
}

export async function putReminders(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  const vapid = await requireVapid(env, clock());
  const offsets = readOffsets((await readJson(request)).offsets);
  if (!offsets) throw badRequest('알림 시각을 다시 골라 주세요.');
  if (!(await db.saveOffsets(env.DB, user.id, offsets, clock()))) {
    throw new ApiError(403, 'pass_required', '하루 전 말고 다른 알림은 학기권 기능이에요.');
  }
  return state(env, vapid, user, clock());
}

/** 이 기기를 켜고 바로 시험 알림을 보낸다. */
export async function subscribe(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  const vapid = await requireVapid(env, clock());
  const target = await readPushTarget(await readJson(request));
  if (!target) throw badRequest('이 브라우저의 알림은 쓸 수 없어요.');
  const id = await db.saveSubscription(env.DB, user.id, user.session, target, clock());
  const test = await sendPush(target, JSON.stringify(TEST_MESSAGE), vapid);
  if (test === 'gone') {
    await db.settle(env.DB, [], [id]);
    throw new ApiError(409, 'push_gone', '알림을 켜지 못했어요. 다시 눌러 주세요.');
  }
  return json({ test }, 201);
}

/** 서버 키가 없어도 끌 수 있다. */
export async function unsubscribe(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  await db.deleteSubscription(env.DB, user.id, user.session);
  return noContent();
}

/** worker/reminder-cron.js만 부르는 주소. 비밀 값이 틀리면 없는 주소와 똑같이 답한다. */
export async function runReminders(request: Request, env: Env, clock: () => number): Promise<Response> {
  const given = request.headers.get('Authorization') ?? '';
  // 길이도 드러나지 않게 해시끼리 비교한다.
  const [left, right] = await Promise.all([sha256Hex(given), sha256Hex(`Bearer ${env.CRON_SECRET}`)]);
  if (!env.CRON_SECRET || !timingSafeEqual(left, right)) throw new ApiError(404, 'not_found', '찾을 수 없는 주소예요.');
  return json(await sendDueReminders(env, clock()));
}

/** 기기 수의 한도 안에서 앞에서부터 고른다. 일정 하나를 기기마다 다른 실행으로 나누지 않는다. */
function pick(due: db.DueReminder[], devices: Map<string, db.Subscription[]>): db.DueReminder[] {
  let sends = 0;
  const end = due.findIndex(({ userId }) => (sends += devices.get(userId)?.length ?? 0) > MAX_SENDS);
  return (end < 0 ? due : due.slice(0, end)).filter(({ userId }) => devices.has(userId));
}

/** 지금 보낼 알림을 보낸다. 겹쳐 실행해도 먼저 차지한 실행만 보낸다. 돌려주는 값은 전송 수다. */
export async function sendDueReminders(
  env: Env,
  now: number,
  fetcher: typeof fetch = fetch,
): Promise<{ sent: number; failed: number }> {
  const vapid = await requireVapid(env, now);
  await db.forgetOldLog(env.DB, now - LOG_DAYS * 86_400_000);
  const due = await db.findDue(env.DB, now, MAX_ITEMS);
  if (due.length === 0) return { sent: 0, failed: 0 };
  const devices = await db.findSubscriptions(env.DB, due.map(({ userId }) => userId), now);
  const claimed = await db.claim(env.DB, pick(due, devices), now);

  const counts = { sent: 0, failed: 0 };
  const gone = new Set<string>();
  const results = claimed.map((item) => ({ item, sent: 0, failed: 0 }));
  const queue = results.flatMap((result) => {
    const payload = JSON.stringify(reminderMessage(result.item, now));
    return devices.get(result.item.userId)!.map((device) => ({ result, payload, device }));
  });
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { result, payload, device } = next;
      // 마감 뒤에 도착하지 않게, 3시간 전 알림은 3시간만 맡긴다.
      const ttl = Math.min(result.item.offset, 12 * 60) * 60;
      const outcome = await sendPush(device, payload, vapid, fetcher, ttl);
      if (outcome === 'gone') gone.add(device.id);
      else {
        result[outcome]++;
        counts[outcome]++;
      }
    }
  };
  await Promise.all(Array.from({ length: CONNECTIONS }, work));

  const unsent = results.filter(({ sent, failed }) => sent === 0 && failed > 0).map(({ item }) => item);
  await db.settle(env.DB, unsent, [...gone]);
  return counts;
}
