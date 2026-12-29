export interface WriteLimits {
  /** day와 windowStart에 시작한 창에서 할 수 있는 쓰기 */
  day: number;
  dayLimit: number;
  windowStart: number;
  windowLimit: number;
}

/**
 * 쓰기 한 번을 센다. 어느 한도든 다 썼으면 그 한도를 돌려주고, 아직이면 null.
 * 한 문장이라 동시에 와도 한도를 넘지 않고, 다 쓴 뒤에는 아무것도 바꾸지 않는다(D1에 쓴 줄 0).
 */
export async function addWrite(db: D1Database, userId: string, limits: WriteLimits): Promise<'day' | 'window' | null> {
  const { day, dayLimit, windowStart, windowLimit } = limits;
  const { results } = await db
    .prepare(
      `INSERT INTO write_counts (day, user_id, window_start, count, total) VALUES (?1, ?2, ?3, 1, 1)
       ON CONFLICT (day, user_id) DO UPDATE SET total = total + 1, window_start = excluded.window_start,
         count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END
       WHERE total < ?4 AND (window_start <> excluded.window_start OR count < ?5) RETURNING total`,
    )
    .bind(day, userId, windowStart, dayLimit, windowLimit)
    .all<{ total: number }>();
  const total = results[0]?.total;
  if (total === undefined) {
    const spent = await db.prepare('SELECT total FROM write_counts WHERE day = ? AND user_id = ?').bind(day, userId).first<number>('total');
    return (spent ?? 0) >= dayLimit ? 'day' : 'window';
  }
  // 그날의 첫 쓰기에서만 지난 날의 줄을 지운다. 지우지 못해도 다음에 지우므로 하던 일은 막지 않는다.
  if (total === 1) {
    try {
      await db.prepare('DELETE FROM write_counts WHERE day < ?').bind(day).run();
    } catch (error) {
      console.error('limits: 지난 횟수를 지우지 못함', error);
    }
  }
  return null;
}
