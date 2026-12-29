import { TEST_MESSAGE, readOffsets, reminderMessage, type Offset } from '../../shared/reminders';
import type { Reminders } from '../../shared/types';
import { requireUser } from './auth';
import { sha256Hex, timingSafeEqual } from './crypto';
import * as db from './db/reminders';
import type { Env } from './env';
import { ApiError, json, noContent, readJson } from './http';
import { createVapid, readPushTarget, sendPush, type PushResult, type Vapid } from './webpush';

/**
 * 한 번 실행에 보내는 양. 나머지는 다음 분에 보낸다. 무료 요금제의 CPU 10ms와 바깥 요청 50번 안에 들어야 한다.
 * 전송 한 번의 암호화가 workerd에서 0.19ms쯤이고(2026-12), 요청을 만드는 일이 더 붙어 40번은 10ms를 넘을 수 있다.
 */
export const MAX_ITEMS = 20;
export const MAX_SENDS = 20;
/** 그 가운데 마지막 전송이 실패했던 기기에 쓰는 몫 */
export const MAX_PROBES = 4;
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

/** 이 기기를 켜고 바로 시험 알림을 보낸다. 그 알림이 거절되면 켜지 않은 것으로 되돌린다. */
export async function subscribe(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  const vapid = await requireVapid(env, clock());
  const target = await readPushTarget(await readJson(request));
  if (!target) throw badRequest('이 브라우저의 알림은 쓸 수 없어요.');
  const id = await db.saveSubscription(env.DB, user.id, user.session, target, clock());
  const test = await sendPush(target, JSON.stringify(TEST_MESSAGE), vapid);
  if (test === 'gone' || test === 'rejected') {
    // 번호로 지워서, 그 사이에 다시 켠 구독은 건드리지 않는다.
    await db.recordResults(env.DB, new Map([[id, 'gone']]), clock());
    throw test === 'gone'
      ? new ApiError(409, 'push_gone', '알림을 켜지 못했어요. 다시 눌러 주세요.')
      : new ApiError(409, 'push_rejected', '푸시 서비스가 거절해서 알림을 켜지 못했어요. 다시 눌러도 안 되면 다른 브라우저로 해 주세요.');
  }
  await db.recordResults(env.DB, new Map([[id, test]]), clock());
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

interface Send {
  item: db.DueReminder;
  device: db.Subscription;
}

/**
 * 한도 안에서 보낼 것을 고른다. 일정 하나는 멀쩡한 기기 모두에 함께 보낸다.
 * 실패하던 기기는 멀쩡한 기기를 모두 챙기고 자리가 남았을 때만, 기기마다 한 건씩 돌아가며 오래 못 본 것부터 MAX_PROBES까지 보내 본다.
 */
function plan(due: db.DueReminder[], devices: Map<string, db.Subscription[]>): Send[] {
  const sends: Send[] = [];
  const failing: (Send & { turn: number })[] = [];
  const turns = new Map<db.Subscription, number>();
  let room = MAX_SENDS;
  for (const item of due) {
    const mine = devices.get(item.userId) ?? [];
    const healthy = mine.filter(({ failedAt }) => failedAt === null);
    if (healthy.length > room) {
      room = 0;
      break;
    }
    room -= healthy.length;
    sends.push(...healthy.map((device) => ({ item, device })));
    for (const device of mine) {
      if (device.failedAt === null) continue;
      const turn = turns.get(device) ?? 0;
      turns.set(device, turn + 1);
      failing.push({ item, device, turn });
    }
  }
  failing.sort((a, b) => a.turn - b.turn || a.device.failedAt! - b.device.failedAt!);
  return [...sends, ...failing.slice(0, Math.min(room, MAX_PROBES))];
}

/** 푸시 서비스에 맡길 시간(초). 마감을 넘기지 않고, 늦으면 쓸모없으니 3시간 전 알림은 1시간, 나머지는 6시간까지다. */
export const pushTtl = (dueAt: number, offset: Offset, now: number) =>
  Math.max(0, Math.min(Math.floor((dueAt - now) / 1000), (offset === 180 ? 1 : 6) * 3600));

/** 한 기기에 여러 건을 보냈을 때 그 기기의 상태로 남길 것. 앞의 것이 이긴다. */
const WEIGHT: PushResult[] = ['gone', 'sent', 'rejected', 'failed'];

/**
 * 지금 보낼 알림을 보낸다. 겹쳐 실행해도 먼저 차지한 실행만 보낸다.
 * sent와 failed는 전송 수, left는 한도 때문에 이번에 보내 보지 못한 일정 수다.
 */
export async function sendDueReminders(
  env: Env,
  now: number,
  fetcher: typeof fetch = fetch,
): Promise<{ sent: number; failed: number; left: number }> {
  const vapid = await requireVapid(env, now);
  await db.forgetOldLog(env.DB, now - LOG_DAYS * 86_400_000);
  const { list, total } = await db.findDue(env.DB, now, MAX_ITEMS);
  if (total === 0) return { sent: 0, failed: 0, left: 0 };
  const sends = plan(list, await db.findSubscriptions(env.DB, list.map(({ userId }) => userId), now));
  const picked = [...new Set(sends.map(({ item }) => item))];
  const claimed = new Map((await db.claim(env.DB, picked, now)).map((item) => [item, new Set<PushResult>()]));

  const counts = { sent: 0, failed: 0, left: total - picked.length };
  const byDevice = new Map<string, PushResult>();
  const payloads = new Map([...claimed.keys()].map((item) => [item, JSON.stringify(reminderMessage(item, now))]));
  const queue = sends.filter(({ item }) => claimed.has(item));
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { item, device } = next;
      const ttl = pushTtl(item.sendAt + item.offset * 60_000, item.offset, now);
      const result = await sendPush(device, payloads.get(item)!, vapid, fetcher, ttl);
      claimed.get(item)!.add(result);
      const before = byDevice.get(device.id);
      if (!before || WEIGHT.indexOf(result) < WEIGHT.indexOf(before)) byDevice.set(device.id, result);
      if (result === 'sent') counts.sent++;
      else if (result !== 'gone') counts.failed++;
    }
  };
  await Promise.all(Array.from({ length: CONNECTIONS }, work));

  // 거절만 받은 일정은 다시 보내도 같으므로 놓지 않는다. 없어진 기기뿐이었으면 아직 못 보내 본 기기가 있을 수 있어 놓는다.
  const unsent = [...claimed].filter(([, got]) => !got.has('sent') && (got.has('failed') || got.has('gone')));
  await db.release(env.DB, unsent.map(([item]) => item));
  await db.recordResults(env.DB, byDevice, now);
  return counts;
}
