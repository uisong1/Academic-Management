// 모든 함수는 세션에서 얻은 userId를 받고, 모든 문장에 user_id 조건을 건다.
import type { Course, Item, ItemInput } from '../../../shared/types';
import type { ItemPatch } from '../../../shared/validate';

export const MAX_ITEMS = 1000;
export const MAX_COURSES = 200;

const SELECT_ITEMS = `SELECT i.id, i.course_id AS courseId, i.kind, i.title, c.name AS courseName, i.due_date AS dueDate,
  i.due_time AS dueTime, i.place, i.scope, i.submit_method AS submitMethod, i.done
  FROM items i JOIN courses c ON c.id = i.course_id AND c.user_id = i.user_id WHERE i.user_id = ?`;

type ItemRow = Omit<Item, 'done'> & { done: number };

const toItem = (row: ItemRow): Item => ({ ...row, done: row.done === 1 });

/** 날짜, 시각 순. 시각 미정은 그날의 끝. */
export async function listItems(db: D1Database, userId: string): Promise<Item[]> {
  const { results } = await db
    .prepare(`${SELECT_ITEMS} ORDER BY i.due_date, i.due_time IS NULL, i.due_time, i.created_at, i.rowid`)
    .bind(userId)
    .all<ItemRow>();
  return results.map(toItem);
}

const itemStatement = (db: D1Database, userId: string, id: string) =>
  db.prepare(`${SELECT_ITEMS} AND i.id = ?`).bind(userId, id);

export async function findItem(db: D1Database, userId: string, id: string): Promise<Item | null> {
  const row = await itemStatement(db, userId, id).first<ItemRow>();
  return row && toItem(row);
}

const ITEM_COUNT = 'SELECT COUNT(*) FROM items WHERE user_id = ?';
const COURSE_COUNT = 'SELECT COUNT(*) FROM courses WHERE user_id = ?';

/** 같은 이름의 과목이 없고 조건(where)과 과목 한도를 지키면 만든다. */
const addCourseStatement = (
  db: D1Database,
  userId: string,
  name: string,
  now: number,
  where: string,
  ...values: unknown[]
) =>
  db
    .prepare(
      `INSERT INTO courses (id, user_id, name, created_at)
       SELECT ?, ?, ?, ? WHERE (${COURSE_COUNT}) < ${MAX_COURSES} AND ${where}
       ON CONFLICT (user_id, name) DO NOTHING`,
    )
    .bind(crypto.randomUUID(), userId, name, now, userId, ...values);

/** 그 사용자의 그 이름 과목에 일정을 넣는다. 과목이 없거나 조건(where)이 거짓이면 넣지 않는다. */
const addItemStatement = (
  db: D1Database,
  userId: string,
  id: string,
  item: ItemInput,
  now: number,
  where: string,
  ...values: unknown[]
) =>
  db
    .prepare(
      `INSERT INTO items (id, user_id, course_id, kind, title, due_date, due_time, place, scope, submit_method, created_at)
       SELECT ?, user_id, id, ?, ?, ?, ?, ?, ?, ?, ? FROM courses WHERE user_id = ? AND name = ? AND ${where}`,
    )
    .bind(
      id,
      item.kind,
      item.title,
      item.dueDate,
      item.dueTime,
      item.place,
      item.scope,
      item.submitMethod,
      now,
      userId,
      item.courseName,
      ...values,
    );

/** 일정이나 과목 한도를 넘으면 아무것도 만들지 않고 null. */
export async function insertItem(db: D1Database, userId: string, item: ItemInput, now: number): Promise<Item | null> {
  const id = crypto.randomUUID();
  const room = `(${ITEM_COUNT}) < ${MAX_ITEMS}`;
  const [, , selected] = await db.batch<ItemRow>([
    addCourseStatement(db, userId, item.courseName, now, room, userId),
    addItemStatement(db, userId, id, item, now, room, userId),
    itemStatement(db, userId, id),
  ]);
  const row = selected!.results[0];
  return row ? toItem(row) : null;
}

const COLUMNS = {
  kind: 'kind',
  title: 'title',
  dueDate: 'due_date',
  dueTime: 'due_time',
  place: 'place',
  scope: 'scope',
  submitMethod: 'submit_method',
} as const;

/**
 * 보낸 칸만 한 transaction으로 바꾼다. 다른 칸을 동시에 고친 요청을 덮어쓰지 않는다.
 * 일정이 없거나, 시험을 완료로 만들거나, 새 과목이 한도를 넘으면 아무것도 바꾸지 않고 null.
 */
export async function updateItem(
  db: D1Database,
  userId: string,
  id: string,
  patch: ItemPatch,
  now: number,
): Promise<Item | null> {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [name, column] of Object.entries(COLUMNS)) {
    const value = patch[name as keyof typeof COLUMNS];
    if (value === undefined) continue;
    sets.push(`${column} = ?`);
    values.push(value);
  }
  // 시험이 되면 완료가 풀린다.
  if (patch.kind === 'exam') sets.push('done = 0');
  else if (patch.done !== undefined) sets.push(`done = ${patch.done ? 1 : 0}`);

  // 종류를 함께 보내지 않은 완료 요청은 지금 과제일 때만 된다.
  const allowed = patch.done && !patch.kind ? "kind = 'assignment'" : '1';
  const statements: D1PreparedStatement[] = [];
  const where = ['id = ?', 'user_id = ?', allowed];
  const whereValues: unknown[] = [id, userId];
  const { courseName } = patch;
  if (courseName !== undefined) {
    const target = `EXISTS (SELECT 1 FROM items WHERE id = ? AND user_id = ? AND ${allowed})`;
    statements.push(addCourseStatement(db, userId, courseName, now, target, id, userId));
    sets.push('course_id = (SELECT id FROM courses WHERE user_id = ? AND name = ?)');
    values.push(userId, courseName);
    where.push('EXISTS (SELECT 1 FROM courses WHERE user_id = ? AND name = ?)');
    whereValues.push(userId, courseName);
  }
  statements.push(
    db.prepare(`UPDATE items SET ${sets.join(', ')} WHERE ${where.join(' AND ')}`).bind(...values, ...whereValues),
    itemStatement(db, userId, id),
  );

  const results = await db.batch<ItemRow>(statements);
  const updated = results.at(-2)!.meta.changes > 0;
  const row = results.at(-1)!.results[0];
  return updated && row ? toItem(row) : null;
}

export async function deleteItem(db: D1Database, userId: string, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM items WHERE id = ? AND user_id = ?').bind(id, userId).run();
  return result.meta.changes > 0;
}

const SELECT_COURSES = `SELECT c.id, c.name, COUNT(i.id) AS itemCount FROM courses c
  LEFT JOIN items i ON i.course_id = c.id AND i.user_id = c.user_id WHERE c.user_id = ?`;

export async function listCourses(db: D1Database, userId: string): Promise<Course[]> {
  const { results } = await db.prepare(`${SELECT_COURSES} GROUP BY c.id ORDER BY c.name`).bind(userId).all<Course>();
  return results;
}

export async function courseExists(db: D1Database, userId: string, id: string): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 FROM courses WHERE id = ? AND user_id = ?').bind(id, userId).first());
}

/** 그 사용자의 과목이 아니면 null. 이름이 겹치면 UNIQUE 오류를 던진다. */
export async function renameCourse(db: D1Database, userId: string, id: string, name: string): Promise<Course | null> {
  const [, selected] = await db.batch<Course>([
    db.prepare('UPDATE courses SET name = ? WHERE id = ? AND user_id = ?').bind(name, id, userId),
    db.prepare(`${SELECT_COURSES} AND c.id = ? GROUP BY c.id`).bind(userId, id),
  ]);
  return selected!.results[0] ?? null;
}

/** 일정이 없는 과목만 지운다. */
export async function deleteEmptyCourse(db: D1Database, userId: string, id: string): Promise<boolean> {
  const result = await db
    .prepare(
      `DELETE FROM courses WHERE id = ?1 AND user_id = ?2
       AND NOT EXISTS (SELECT 1 FROM items WHERE course_id = ?1 AND user_id = ?2)`,
    )
    .bind(id, userId)
    .run();
  return result.meta.changes > 0;
}

const IMPORT_COUNT = 'SELECT COUNT(*) FROM imports WHERE user_id = ?';

export async function countImports(db: D1Database, userId: string): Promise<number> {
  return (await db.prepare(IMPORT_COUNT).bind(userId).first<number>('COUNT(*)'))!;
}

/**
 * 한도 검사, 횟수 기록, 일정 저장을 한 transaction으로 한다.
 * saved가 null이면 한도에 걸려 아무것도 저장하지 않은 것이고, created가 false면 전에 저장한 번호다.
 */
export async function saveImport(
  db: D1Database,
  userId: string,
  importId: string,
  items: ItemInput[],
  now: number,
  limit: number,
): Promise<{ saved: number | null; created: boolean; used: number }> {
  const names = [...new Set(items.map((item) => item.courseName))];
  // item_count = -1은 이 transaction 안에서만 있는 "이번에 새로 받은 번호" 표시다.
  const fresh = 'EXISTS (SELECT 1 FROM imports WHERE user_id = ? AND id = ? AND item_count = -1)';

  const results = await db.batch<{ saved: number; used: number }>([
    db
      .prepare(
        `INSERT INTO imports (user_id, id, item_count, created_at) SELECT ?1, ?2, -1, ?3
         WHERE (SELECT COUNT(*) FROM imports WHERE user_id = ?1) < ?4
         AND (SELECT COUNT(*) FROM items WHERE user_id = ?1) + ?5 <= ${MAX_ITEMS}
         AND (SELECT COUNT(*) FROM courses WHERE user_id = ?1)
           + (SELECT COUNT(*) FROM json_each(?6) WHERE value NOT IN (SELECT name FROM courses WHERE user_id = ?1))
           <= ${MAX_COURSES}
         ON CONFLICT (user_id, id) DO NOTHING`,
      )
      .bind(userId, importId, now, limit, items.length, JSON.stringify(names)),
    ...names.map((name) => addCourseStatement(db, userId, name, now, fresh, userId, importId)),
    ...items.map((item) => addItemStatement(db, userId, crypto.randomUUID(), item, now, fresh, userId, importId)),
    db
      .prepare('UPDATE imports SET item_count = ? WHERE user_id = ? AND id = ? AND item_count = -1')
      .bind(items.length, userId, importId),
    db
      .prepare('SELECT item_count AS saved FROM imports WHERE user_id = ? AND id = ?')
      .bind(userId, importId),
    db.prepare('SELECT COUNT(*) AS used FROM imports WHERE user_id = ?').bind(userId),
  ]);

  return {
    saved: results.at(-2)!.results[0]?.saved ?? null,
    created: results[0]!.meta.changes > 0,
    used: results.at(-1)!.results[0]!.used,
  };
}
