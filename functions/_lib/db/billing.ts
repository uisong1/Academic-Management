import type { Me } from '../../../shared/types';
import { PASS_ACTIVE_SQL } from './passes';

type Purchase = NonNullable<Me['billing']['purchase']>;

export interface SetupRow {
  productId: string | null;
  webhookSecret: string | null;
}

export const findSetup = (db: D1Database) =>
  db
    .prepare("SELECT product_id AS productId, webhook_secret AS webhookSecret FROM billing_setup WHERE id = 'sandbox'")
    .first<SetupRow>();

/** 준비할 자리를 차지한다. seen은 방금 읽은(쓸 수 없는) 비밀 값이고, 그 사이에 누가 새로 준비했으면 차지하지 않는다. */
export async function claimSetup(db: D1Database, claim: string, seen: string | null, now: number, claimMs: number): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `INSERT INTO billing_setup (id, claim, claimed_at) VALUES ('sandbox', ?1, ?2)
       ON CONFLICT (id) DO UPDATE SET claim = excluded.claim, claimed_at = excluded.claimed_at
       WHERE webhook_secret IS ?3 AND (claimed_at IS NULL OR claimed_at <= ?4)`,
    )
    .bind(claim, now, seen, now - claimMs)
    .run();
  return meta.changes > 0;
}

/** 아직 내 자리일 때만 적는다. */
export async function finishSetup(
  db: D1Database,
  claim: string,
  made: { productId: string; webhookId: string; webhookSecret: string },
): Promise<void> {
  await db
    .prepare(
      'UPDATE billing_setup SET product_id = ?, webhook_id = ?, webhook_secret = ?, claim = NULL, claimed_at = NULL WHERE claim = ?',
    )
    .bind(made.productId, made.webhookId, made.webhookSecret, claim)
    .run();
}

export async function releaseSetup(db: D1Database, claim: string): Promise<void> {
  await db.prepare('UPDATE billing_setup SET claim = NULL, claimed_at = NULL WHERE claim = ?').bind(claim).run();
}

/** 끝내지 않은 채 staleBefore보다 오래된 결제를 지우고 새로 연다. 시험 계정이 아니거나 이용권이 있으면 열지 않고 false. */
export async function openPurchase(
  db: D1Database,
  { id, userId, amount, now, staleBefore }: { id: string; userId: string; amount: number; now: number; staleBefore: number },
): Promise<boolean> {
  const [, opened] = await db.batch([
    db.prepare("DELETE FROM purchases WHERE status = 'open' AND created_at < ?").bind(staleBefore),
    db
      .prepare(
        `INSERT INTO purchases (id, user_id, status, amount, currency, is_test, created_at)
         SELECT ?1, u.id, 'open', ?3, 'krw', u.is_test, ?4 FROM users u
         WHERE u.id = ?2 AND u.is_test = 1 AND NOT ${PASS_ACTIVE_SQL('u.id', '?4')}`,
      )
      .bind(id, userId, amount, now),
  ]);
  return opened!.meta.changes > 0;
}

export async function setCheckout(db: D1Database, id: string, checkoutId: string): Promise<void> {
  await db.prepare('UPDATE purchases SET checkout_id = ? WHERE id = ?').bind(checkoutId, id).run();
}

/** 결제 창을 만들지 못한 구매를 지운다. */
export async function dropPurchase(db: D1Database, id: string): Promise<void> {
  await db.prepare("DELETE FROM purchases WHERE id = ? AND status = 'open'").bind(id).run();
}

/** 내가 연 결제 창 가운데 아직 결제를 확인하지 못한 최근 것 */
export async function openCheckouts(db: D1Database, userId: string, limit: number): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT checkout_id AS id FROM purchases WHERE user_id = ? AND status = 'open' AND checkout_id IS NOT NULL
       ORDER BY created_at DESC LIMIT ?`,
    )
    .bind(userId, limit)
    .all<{ id: string }>();
  return results.map(({ id }) => id);
}

export const findPurchase = (db: D1Database, id: string) =>
  db
    .prepare('SELECT checkout_id AS checkoutId, user_id AS userId, status FROM purchases WHERE id = ?')
    .bind(id)
    .first<{ checkoutId: string | null; userId: string | null; status: string }>();

/** 화면에 보일 구매 하나. 이용권이 남은 것이 먼저고, 그다음은 최근 것이다. */
export function shownPurchase(db: D1Database, userId: string, now: number) {
  return db
    .prepare(
      `SELECT id, status, paid_at AS paidAt FROM purchases b WHERE user_id = ?1 AND status <> 'open'
       ORDER BY EXISTS (SELECT 1 FROM passes p WHERE p.id = b.id AND p.ends_at > ?2 AND p.revoked_at IS NULL) DESC,
         paid_at DESC, rowid DESC LIMIT 1`,
    )
    .bind(userId, now)
    .first<{ id: string; status: Purchase['status']; paidAt: number }>();
}

/**
 * open인 구매를 결제됨으로 바꾸고, 바꾼 그 한 번만 이용권을 넣는다. 탈퇴한 계정이면 이용권은 없다.
 * 남은 이용권이 있으면 그 끝부터 시작한다. 바꿨으면 true.
 */
export async function markPaid(
  db: D1Database,
  id: string,
  order: { id: string; total: number },
  now: number,
  passMs: number,
): Promise<boolean> {
  const [updated] = await db.batch([
    db
      .prepare("UPDATE purchases SET status = 'paid', order_id = ?, amount = ?, paid_at = ? WHERE id = ? AND status = 'open'")
      .bind(order.id, order.total, now, id),
    // paid_at이 지금인 것만 보아서, 이미 결제됨이던 구매에는 다시 넣지 않는다.
    db
      .prepare(
        `INSERT INTO passes (id, user_id, source, starts_at, ends_at, created_at)
         SELECT id, user_id, 'polar', start, start + ?3, ?2 FROM (
           SELECT b.id, b.user_id, MAX(?2, COALESCE((SELECT MAX(p.ends_at) FROM passes p
             WHERE p.user_id = b.user_id AND p.revoked_at IS NULL), 0)) AS start
           FROM purchases b WHERE b.id = ?1 AND b.status = 'paid' AND b.paid_at = ?2 AND b.user_id IS NOT NULL)
         WHERE NOT EXISTS (SELECT 1 FROM passes WHERE id = ?1)`,
      )
      .bind(id, now, passMs),
  ]);
  return updated!.meta.changes > 0;
}

/** 어떤 상태든 환불됨으로 바꾸고 이용권을 끝낸다. 결제보다 환불을 먼저 알았으면 결제한 때도 지금으로 적는다. */
export async function markRefunded(db: D1Database, id: string, order: { id: string; total: number }, now: number): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE purchases SET status = 'refunded', order_id = ?1, amount = ?2, paid_at = COALESCE(paid_at, ?3), refunded_at = ?3
         WHERE id = ?4 AND status <> 'refunded'`,
      )
      .bind(order.id, order.total, now, id),
    db
      .prepare(
        `UPDATE passes SET revoked_at = ?1 WHERE id = ?2 AND revoked_at IS NULL
         AND EXISTS (SELECT 1 FROM purchases WHERE id = ?2 AND status = 'refunded')`,
      )
      .bind(now, id),
  ]);
}

/** 환불을 시작한다. 내 것이고 paidAfter 뒤에 냈거나, 이미 시작했다가 끝내지 못한 것만. 아니면 null */
export async function startRefund(db: D1Database, userId: string, id: string, paidAfter: number): Promise<string | null> {
  return db
    .prepare(
      `UPDATE purchases SET status = 'refunding' WHERE id = ? AND user_id = ?
       AND (status = 'refunding' OR (status = 'paid' AND paid_at > ?)) RETURNING order_id AS orderId`,
    )
    .bind(id, userId, paidAfter)
    .first<string>('orderId');
}

/** 돌려주지 않은 것이 분명할 때 되돌린다. 그 사이에 환불됐으면 그대로 둔다. */
export async function cancelRefund(db: D1Database, id: string): Promise<void> {
  await db.prepare("UPDATE purchases SET status = 'paid' WHERE id = ? AND status = 'refunding'").bind(id).run();
}
