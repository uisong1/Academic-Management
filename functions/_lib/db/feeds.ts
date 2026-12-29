import { PASS_ACTIVE_SQL } from './passes';

export function findFeed(db: D1Database, userId: string) {
  return db
    .prepare('SELECT created_at AS createdAt FROM calendar_feeds WHERE user_id = ?')
    .bind(userId)
    .first<{ createdAt: number }>();
}

/** 학기권이 있을 때만 만들거나 바꾼다. 예전 토큰은 그 순간 못 쓰게 된다. 학기권이 없으면 false. */
export async function replaceFeed(db: D1Database, userId: string, tokenHash: string, now: number): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `INSERT INTO calendar_feeds (user_id, token_hash, created_at)
       SELECT ?1, ?2, ?3 WHERE ${PASS_ACTIVE_SQL('?1', '?3')}
       ON CONFLICT (user_id) DO UPDATE SET token_hash = excluded.token_hash, created_at = excluded.created_at`,
    )
    .bind(userId, tokenHash, now)
    .run();
  return meta.changes > 0;
}

export async function deleteFeed(db: D1Database, userId: string): Promise<void> {
  await db.prepare('DELETE FROM calendar_feeds WHERE user_id = ?').bind(userId).run();
}

/**
 * 로그인 없이 읽는 단 하나의 길이라, 세션 대신 토큰의 해시로 주인을 찾는다.
 * 학기권 확인을 같은 문장에서 해서, 끝났거나 환불한 계정은 찾히지 않는다.
 */
export function findFeedOwner(db: D1Database, tokenHash: string, now: number): Promise<string | null> {
  return db
    .prepare(
      `SELECT f.user_id AS userId FROM calendar_feeds f
       WHERE f.token_hash = ?1 AND ${PASS_ACTIVE_SQL('f.user_id', '?2')}`,
    )
    .bind(tokenHash, now)
    .first<string>('userId');
}
