/**
 * 지금 쓸 수 있는 학기권이 있는지 묻는 `EXISTS` 조건. 다른 문장 안에 넣어, 확인과 저장 사이에 틈이 없게 한다.
 * user와 at은 SQL 식이다(`?1`, `f.user_id` 등). 값은 넣지 않는다.
 */
export const PASS_ACTIVE_SQL = (user: string, at: string) =>
  `EXISTS (SELECT 1 FROM passes p WHERE p.user_id = ${user}
     AND p.starts_at <= ${at} AND p.ends_at > ${at} AND p.revoked_at IS NULL)`;

/** 학기권 기간(환불했다면 그 전까지) 밖에 한 가져오기의 수. 무료 한도는 이것만 센다. */
export const FREE_IMPORT_COUNT_SQL = (user: string) =>
  `SELECT COUNT(*) FROM imports m WHERE m.user_id = ${user} AND NOT EXISTS
     (SELECT 1 FROM passes p WHERE p.user_id = m.user_id AND p.starts_at <= m.created_at AND p.ends_at > m.created_at
      AND (p.revoked_at IS NULL OR p.revoked_at > m.created_at))`;

export async function activePass(db: D1Database, userId: string, now: number): Promise<{ endsAt: number } | null> {
  const endsAt = await db
    .prepare(
      `SELECT MAX(ends_at) AS endsAt FROM passes
       WHERE user_id = ?1 AND starts_at <= ?2 AND ends_at > ?2 AND revoked_at IS NULL`,
    )
    .bind(userId, now)
    .first<number>('endsAt');
  return endsAt === null ? null : { endsAt };
}
