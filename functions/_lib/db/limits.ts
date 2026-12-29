/**
 * windowStart에 시작한 창에서 쓰기 한 번을 센다. 한도를 다 썼으면 false.
 * 한 문장이라 동시에 와도 한도를 넘지 않고, 다 쓴 뒤에는 아무것도 바꾸지 않는다(D1에 쓴 줄 0).
 */
export async function addWrite(db: D1Database, userId: string, windowStart: number, limit: number): Promise<boolean> {
  const { results } = await db
    .prepare(
      `INSERT INTO write_counts (window_start, user_id, count) VALUES (?, ?, 1)
       ON CONFLICT (window_start, user_id) DO UPDATE SET count = count + 1 WHERE count < ? RETURNING count`,
    )
    .bind(windowStart, userId, limit)
    .all<{ count: number }>();
  const count = results[0]?.count;
  // 그 창의 첫 쓰기에서만 지난 창의 줄을 지운다. 지우지 못해도 다음에 지우므로 하던 일은 막지 않는다.
  if (count === 1) {
    try {
      await db.prepare('DELETE FROM write_counts WHERE window_start < ?').bind(windowStart).run();
    } catch (error) {
      console.error('limits: 지난 횟수를 지우지 못함', error);
    }
  }
  return count !== undefined;
}
