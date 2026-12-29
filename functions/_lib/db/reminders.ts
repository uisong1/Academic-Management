import { FREE_OFFSET, UNTIMED, dueWindows, type Offset } from '../../../shared/reminders';
import type { Kind } from '../../../shared/types';
import type { PushResult, PushTarget } from '../webpush';
import { PASS_ACTIVE_SQL } from './passes';

/** 한 계정에 남기는 구독 수. 넘으면 오래된 것부터 지운다. */
export const MAX_SUBSCRIPTIONS = 10;

/**
 * 한 번도 보내지 못한 채 서로 다른 날(한국 날짜) 이만큼 실패한 구독은 지운다.
 * 횟수가 아니라 날로 세므로, 푸시 서비스가 며칠 멈춰 매분 실패해도 하루에 1만 늘고 한 번 보내면 0이 된다.
 */
export const MAX_FAILED_DAYS = 5;

// ── 로그인한 사용자의 설정과 기기. 모든 문장에 user_id 조건을 건다. ──

/** 만료된 로그인에 묶인 구독은 행이 남아 있어도 없는 것으로 본다. */
const LIVE_SUBSCRIPTIONS = (user: string, at: string) =>
  `FROM push_subscriptions p JOIN sessions s ON s.token_hash = p.session_hash AND s.user_id = p.user_id
   WHERE p.user_id = ${user} AND s.expires_at > ${at}`;

export async function readReminders(db: D1Database, userId: string, sessionHash: string, now: number) {
  const row = (await db
    .prepare(
      `SELECT (SELECT offsets FROM reminder_settings WHERE user_id = ?1) AS offsets,
         ${PASS_ACTIVE_SQL('?1', '?3')} AS multiple,
         (SELECT p.endpoint ${LIVE_SUBSCRIPTIONS('?1', '?3')} AND p.session_hash = ?2) AS endpoint,
         (SELECT COUNT(*) ${LIVE_SUBSCRIPTIONS('?1', '?3')}) AS devices,
         (SELECT expires_at FROM sessions WHERE token_hash = ?2 AND user_id = ?1) AS until`,
    )
    .bind(userId, sessionHash, now)
    .first<{ offsets: string | null; multiple: number; endpoint: string | null; devices: number; until: number }>())!;
  const saved = row.offsets === null ? [FREE_OFFSET] : (JSON.parse(row.offsets) as Offset[]);
  const multiple = row.multiple === 1;
  return { ...row, multiple, offsets: multiple ? saved : saved.filter((offset) => offset === FREE_OFFSET) };
}

/** 학기권 없이 하루 전 말고 다른 것을 고르면 저장하지 않고 false. */
export async function saveOffsets(db: D1Database, userId: string, offsets: Offset[], now: number): Promise<boolean> {
  const free = offsets.every((offset) => offset === FREE_OFFSET);
  const { meta } = await db
    .prepare(
      `INSERT INTO reminder_settings (user_id, offsets) SELECT ?1, ?2 WHERE ?3 OR ${PASS_ACTIVE_SQL('?1', '?4')}
       ON CONFLICT (user_id) DO UPDATE SET offsets = excluded.offsets`,
    )
    .bind(userId, JSON.stringify(offsets), free ? 1 : 0, now)
    .run();
  return meta.changes > 0;
}

/** 이 로그인의 구독을 바꾼다. 다른 계정이나 로그인이 쓰던 푸시 주소면 가져온다. */
export async function saveSubscription(
  db: D1Database,
  userId: string,
  sessionHash: string,
  { endpoint, keys }: PushTarget,
  now: number,
): Promise<string> {
  const id = crypto.randomUUID();
  await db.batch([
    // 만료된 로그인의 구독이 아래의 개수를 차지하지 않게 한다.
    db
      .prepare(
        `DELETE FROM push_subscriptions WHERE user_id = ?1
         AND session_hash IN (SELECT token_hash FROM sessions WHERE user_id = ?1 AND expires_at <= ?2)`,
      )
      .bind(userId, now),
    db
      .prepare(
        `INSERT INTO push_subscriptions (id, user_id, session_hash, endpoint, p256dh, auth, created_at)
         SELECT ?1, user_id, token_hash, ?4, ?5, ?6, ?7 FROM sessions
         WHERE token_hash = ?3 AND user_id = ?2 AND expires_at > ?7
         ON CONFLICT (endpoint) DO UPDATE SET id = excluded.id, user_id = excluded.user_id,
           session_hash = excluded.session_hash, p256dh = excluded.p256dh, auth = excluded.auth,
           created_at = excluded.created_at, failed_at = NULL, failed_days = 0, rejected = 0`,
      )
      .bind(id, userId, sessionHash, endpoint, keys.p256dh, keys.auth, now),
    db
      .prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND session_hash = ? AND endpoint <> ?')
      .bind(userId, sessionHash, endpoint),
    db
      .prepare(
        `DELETE FROM push_subscriptions WHERE user_id = ?1 AND id NOT IN
         (SELECT id FROM push_subscriptions WHERE user_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT ?2)`,
      )
      .bind(userId, MAX_SUBSCRIPTIONS),
  ]);
  return id;
}

/** 이 로그인으로 켠 기기만 끈다. */
export async function deleteSubscription(db: D1Database, userId: string, sessionHash: string): Promise<void> {
  await db
    .prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND session_hash = ?')
    .bind(userId, sessionHash)
    .run();
}

// ── 예약 실행. 로그인한 사용자가 없는 단 하나의 길이다. 일정의 주인(user_id)이 켠 기기로만 보낸다. ──

const DUE_KEY = `i.due_date || COALESCE(' ' || i.due_time, '')`;
const field = (name: string) => `json_extract(w.value, '$.${name}')`;
/** CROSS JOIN은 순서를 정한다. 범위 하나마다 items_due 색인을 한 번 찾는다. */
const inWindow = (time: string) =>
  `SELECT i.id, i.user_id, i.course_id, i.kind, i.title, i.due_date, i.due_time, i.place, i.done,
     MAX(i.created_at, i.deadline_changed_at) AS set_at, ${DUE_KEY} AS due_key, ${field('offset')} AS offset,
     (unixepoch(i.due_date || ' ' || COALESCE(i.due_time, '${UNTIMED}')) - 9 * 3600 - ${field('offset')} * 60) * 1000 AS send_at
   FROM json_each(?1) w CROSS JOIN items i WHERE i.due_date = ${field('date')} AND ${time}`;

/**
 * 지금 보낼 일정. ?1은 dueWindows의 JSON, ?2는 지금, ?3은 최대 개수다. total은 자르기 전의 개수다.
 * 멀쩡한 기기(마지막 전송이 실패하지 않은 것)가 있는 사람이 모두 앞이고, 그 안에서 사람마다 한 건씩 돌아가며,
 * 기기가 적은 사람부터 골라 한 번에 더 많은 사람에게 보낸다. 실패하던 기기뿐인 사람은 뒤에서 오래 못 본 순서로 돈다.
 * 알림 때가 된 뒤에 거절된 기기는 그 일정을 보낼 곳으로 치지 않는다.
 */
export const DUE_SQL = `
  WITH due AS (
    ${inWindow(`i.due_time BETWEEN ${field('from')} AND ${field('to')}`)}
    UNION ALL
    ${inWindow(`i.due_time IS NULL AND ${field('untimed')}`)}
  ), open AS (
    SELECT due.* FROM due
    WHERE due.done = 0 AND due.set_at <= due.send_at
    AND (due.offset = ${FREE_OFFSET} OR ${PASS_ACTIVE_SQL('due.user_id', '?2')})
    AND COALESCE(
      (SELECT EXISTS (SELECT 1 FROM json_each(r.offsets) o WHERE o.value = due.offset)
       FROM reminder_settings r WHERE r.user_id = due.user_id),
      due.offset = ${FREE_OFFSET})
    AND NOT EXISTS (SELECT 1 FROM reminder_log l
      WHERE l.item_id = due.id AND l.offset = due.offset AND l.due_key = due.due_key)
  ), ranked AS (
    SELECT open.*, COUNT(*) - COUNT(p.failed_at) AS healthy, MIN(p.failed_at) AS failed_at,
      ROW_NUMBER() OVER (PARTITION BY open.user_id ORDER BY open.send_at, open.id) AS turn
    FROM open CROSS JOIN push_subscriptions p CROSS JOIN sessions s
    WHERE p.user_id = open.user_id AND s.token_hash = p.session_hash AND s.user_id = p.user_id AND s.expires_at > ?2
    AND NOT (p.rejected = 1 AND p.failed_at >= open.send_at)
    GROUP BY open.id, open.offset
  )
  SELECT ranked.id, ranked.user_id AS userId, ranked.offset, ranked.due_key AS dueKey, ranked.kind, ranked.title,
    c.name AS courseName, ranked.due_date AS dueDate, ranked.due_time AS dueTime, ranked.place,
    ranked.send_at AS sendAt, COUNT(*) OVER () AS total
  FROM ranked JOIN courses c ON c.id = ranked.course_id AND c.user_id = ranked.user_id
  ORDER BY ranked.healthy = 0, ranked.turn, ranked.healthy, CASE WHEN ranked.healthy = 0 THEN ranked.failed_at END,
    ranked.send_at, ranked.id LIMIT ?3`;

export const dueParams = (now: number, limit: number) => [JSON.stringify(dueWindows(now)), now, limit];

export interface DueReminder {
  id: string;
  userId: string;
  offset: Offset;
  dueKey: string;
  kind: Kind;
  title: string;
  courseName: string;
  dueDate: string;
  dueTime: string | null;
  place: string;
  /** 이 알림을 보낼 때(epoch ms) */
  sendAt: number;
}

/** list는 limit까지, total은 지금 보낼 것 모두의 수 */
export async function findDue(db: D1Database, now: number, limit: number): Promise<{ list: DueReminder[]; total: number }> {
  const { results } = await db.prepare(DUE_SQL).bind(...dueParams(now, limit)).all<DueReminder & { total: number }>();
  return { list: results, total: results[0]?.total ?? 0 };
}

/** failedAt은 마지막 전송이 실패한 시각, 실패하지 않았으면 null */
export type Subscription = PushTarget & { id: string; failedAt: number | null; rejected: boolean };

/** 사용자마다 지금 켜져 있는 기기 */
export async function findSubscriptions(db: D1Database, userIds: string[], now: number): Promise<Map<string, Subscription[]>> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.user_id AS userId, p.endpoint, p.p256dh, p.auth, p.failed_at AS failedAt, p.rejected
       ${LIVE_SUBSCRIPTIONS('p.user_id', '?2')} AND p.user_id IN (SELECT value FROM json_each(?1))`,
    )
    .bind(JSON.stringify([...new Set(userIds)]), now)
    .all<{
      id: string; userId: string; endpoint: string; p256dh: string; auth: string; failedAt: number | null; rejected: number;
    }>();
  const byUser = new Map<string, Subscription[]>();
  for (const { id, userId, endpoint, p256dh, auth, failedAt, rejected } of results) {
    const mine = byUser.get(userId) ?? [];
    mine.push({ id, endpoint, keys: { p256dh, auth }, failedAt, rejected: rejected === 1 });
    byUser.set(userId, mine);
  }
  return byUser;
}

const claimKey = ({ id, offset, dueKey }: Pick<DueReminder, 'id' | 'offset' | 'dueKey'>) => `${id} ${offset} ${dueKey}`;
const claimList = (list: DueReminder[]) => JSON.stringify(list.map(({ id, offset, dueKey }) => ({ id, offset, dueKey })));

/** 이 실행이 보낼 것을 차지한다. 다른 실행이 먼저 차지했거나, 그 사이에 지우거나 바꾼 일정은 빠진다. */
export async function claim(db: D1Database, list: DueReminder[], now: number): Promise<DueReminder[]> {
  const { results } = await db
    .prepare(
      `INSERT INTO reminder_log (item_id, offset, due_key, sent_at)
       SELECT i.id, ${field('offset')}, ${field('dueKey')}, ?2 FROM json_each(?1) w CROSS JOIN items i
       WHERE i.id = ${field('id')} AND i.done = 0 AND ${DUE_KEY} = ${field('dueKey')}
       ON CONFLICT DO NOTHING RETURNING item_id AS id, offset, due_key AS dueKey`,
    )
    .bind(claimList(list), now)
    .all<Pick<DueReminder, 'id' | 'offset' | 'dueKey'>>();
  const claimed = new Set(results.map(claimKey));
  return list.filter((each) => claimed.has(claimKey(each)));
}

/** 하나도 보내지 못한 것을 놓아 다음 실행이 다시 보내게 한다. */
export async function release(db: D1Database, unsent: DueReminder[]): Promise<void> {
  if (unsent.length === 0) return;
  await db
    .prepare(
      `DELETE FROM reminder_log WHERE (item_id, offset, due_key) IN
       (SELECT ${field('id')}, ${field('offset')}, ${field('dueKey')} FROM json_each(?) w)`,
    )
    .bind(claimList(unsent))
    .run();
}

/** 한국 날짜가 바뀌면 1 커지는 수. D1은 넣은 숫자를 실수로 다뤄서 정수로 바꾼 뒤 나눈다. */
const KST_DAY = (ms: string) => `((CAST(${ms} AS INTEGER) + 9 * 3600000) / 86400000)`;

/** 구독마다 이번 결과를 적는다. 없어졌거나 MAX_FAILED_DAYS만큼 실패한 구독은 지운다. */
export async function recordResults(db: D1Database, results: Map<string, PushResult>, now: number): Promise<void> {
  if (results.size === 0) return;
  const ids = (...wanted: PushResult[]) =>
    JSON.stringify([...results].filter(([, result]) => wanted.includes(result)).map(([id]) => id));
  const listed = (param: string) => `id IN (SELECT value FROM json_each(${param}))`;
  await db.batch([
    db
      .prepare(`UPDATE push_subscriptions SET failed_at = NULL, failed_days = 0, rejected = 0
         WHERE ${listed('?1')} AND failed_at IS NOT NULL`)
      .bind(ids('sent')),
    db
      .prepare(
        `UPDATE push_subscriptions SET rejected = ${listed('?2')}, failed_at = ?3,
           failed_days = failed_days + (failed_at IS NULL OR ${KST_DAY('failed_at')} < ${KST_DAY('?3')})
         WHERE ${listed('?1')}`,
      )
      .bind(ids('failed', 'rejected'), ids('rejected'), now),
    db
      .prepare(`DELETE FROM push_subscriptions WHERE ${listed('?1')} OR (${listed('?2')} AND failed_days >= ?3)`)
      .bind(ids('gone'), ids('failed', 'rejected'), MAX_FAILED_DAYS),
  ]);
}

export async function forgetOldLog(db: D1Database, before: number): Promise<void> {
  await db.prepare('DELETE FROM reminder_log WHERE sent_at < ?').bind(before).run();
}
