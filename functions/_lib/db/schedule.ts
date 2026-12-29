// 모든 함수는 세션에서 얻은 userId를 받고, 모든 문장에 user_id 조건을 건다.
import type { Course, ImportItem, ImportUpdate, Item } from '../../../shared/types';
import type { ItemPatch } from '../../../shared/validate';
import { FREE_IMPORT_COUNT_SQL, PASS_ACTIVE_SQL } from './passes';

export const MAX_ITEMS = 1000;
export const MAX_COURSES = 200;

const SELECT_ITEMS = `SELECT i.id, i.course_id AS courseId, i.kind, i.title, c.name AS courseName, i.due_date AS dueDate,
  i.due_time AS dueTime, i.place, i.scope, i.submit_method AS submitMethod, i.done, i.source_key AS sourceKey
  FROM items i JOIN courses c ON c.id = i.course_id AND c.user_id = i.user_id WHERE i.user_id = ?`;

type ItemRow = Omit<Item, 'done'> & { done: number };

const toItem = (row: ItemRow): Item => ({ ...row, done: row.done === 1 });

/** 날짜, 시각 순. 시각 미정은 그날의 끝. since를 주면 그 날짜부터만 읽는다. */
export async function listItems(db: D1Database, userId: string, since = ''): Promise<Item[]> {
  const { results } = await db
    .prepare(
      `${SELECT_ITEMS} AND i.due_date >= ? ORDER BY i.due_date, i.due_time IS NULL, i.due_time, i.created_at, i.rowid`,
    )
    .bind(userId, since)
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
  item: ImportItem,
  now: number,
  where: string,
  ...values: unknown[]
) =>
  db
    .prepare(
      `INSERT INTO items
         (id, user_id, course_id, kind, title, due_date, due_time, place, scope, submit_method, source_key, created_at)
       SELECT ?, user_id, id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM courses WHERE user_id = ? AND name = ? AND ${where}`,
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
      item.sourceKey ?? null,
      now,
      userId,
      item.courseName,
      ...values,
    );

/**
 * 일정이나 과목 한도를 넘으면 아무것도 만들지 않고 null.
 * 같은 sourceKey의 일정이 이미 있으면 새로 만들지 않고 그것을 준다.
 */
export async function insertItem(db: D1Database, userId: string, item: ImportItem, now: number): Promise<Item | null> {
  const id = crypto.randomUUID();
  const key = item.sourceKey ?? null;
  const room = `(${ITEM_COUNT}) < ${MAX_ITEMS} AND NOT EXISTS (SELECT 1 FROM items WHERE user_id = ? AND source_key = ?)`;
  const [, , selected] = await db.batch<ItemRow>([
    addCourseStatement(db, userId, item.courseName, now, room, userId, userId, key),
    addItemStatement(db, userId, id, item, now, room, userId, userId, key),
    db.prepare(`${SELECT_ITEMS} AND (i.id = ? OR i.source_key = ?)`).bind(userId, id, key),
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

  // 마감을 옮기거나 완료를 풀 때만 적는다. 이보다 앞서 보냈어야 할 알림은 보내지 않는다.
  // SET의 오른쪽 식은 모두 바꾸기 전의 값을 읽는다.
  const moved: string[] = [];
  const movedValues: unknown[] = [];
  for (const [value, column] of [[patch.dueDate, 'due_date'], [patch.dueTime, 'due_time']] as const) {
    if (value === undefined) continue;
    moved.push(`${column} IS NOT ?`);
    movedValues.push(value);
  }
  if (patch.kind === 'exam' || patch.done === false) moved.push('done = 1');
  if (moved.length > 0) {
    sets.push(`deadline_changed_at = CASE WHEN ${moved.join(' OR ')} THEN ? ELSE deadline_changed_at END`);
    values.push(...movedValues, now);
  }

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

/** 무료 한도에서 센 가져오기 횟수 */
export async function countImports(db: D1Database, userId: string): Promise<number> {
  return (await db.prepare(FREE_IMPORT_COUNT_SQL('?')).bind(userId).first<number>('COUNT(*)'))!;
}

// 가져오기는 일정 수만큼 문장을 만들지 않고 JSON 하나를 json_each로 펼친다.
// ?1은 userId, ?2는 그 JSON이다.
const field = (name: string) => `json_extract(value, '$.${name}')`;
/** 같은 sourceKey의 일정이 아직 없는 것 */
const NEW_ITEMS = `json_each(?2) WHERE (${field('sourceKey')} IS NULL OR ${field('sourceKey')} NOT IN
  (SELECT source_key FROM items WHERE user_id = ?1 AND source_key IS NOT NULL))`;

/**
 * 한도 검사, 횟수 기록, 새 일정 저장, 바뀐 일정의 날짜와 시각 고치기를 한 transaction으로 한다.
 * 학기권이 있으면(unlimited) 가져오기 횟수 한도만 건너뛴다. 횟수는 그래도 기록한다.
 * saved가 null이면 아무것도 저장하지 않은 것이다(missing이면 바꿀 일정이 내 것에 없고, 아니면 한도).
 * created가 false면 전에 저장한 번호이고, saved는 처음과 같다.
 */
export async function saveImport(
  db: D1Database,
  userId: string,
  importId: string,
  items: ImportItem[],
  updates: ImportUpdate[],
  now: number,
  limit: number,
): Promise<{ saved: number | null; created: boolean; missing: boolean; used: number; unlimited: boolean }> {
  const added = JSON.stringify(
    items.map((item) => ({ ...item, id: crypto.randomUUID(), courseId: crypto.randomUUID() })),
  );
  const changes = JSON.stringify(updates);
  const owned = `SELECT COUNT(*) FROM items WHERE user_id = ?1 AND id IN (SELECT ${field('itemId')} FROM json_each(?2))`;
  // 음수 item_count는 이 transaction 안에서만 있는 "이번에 새로 받은 번호" 표시다.
  // -1에서 실제로 날짜나 시각이 달라지는 일정 수를 뺀 값을 적어 둔다.
  const fresh = 'EXISTS (SELECT 1 FROM imports WHERE user_id = ?1 AND id = ?3 AND item_count < 0)';

  const results = await db.batch<{ saved: number; used: number; owned: number; unlimited: number }>([
    db
      .prepare(
        `INSERT INTO imports (user_id, id, item_count, created_at)
         SELECT ?1, ?3, -1 - (SELECT COUNT(*) FROM items i JOIN json_each(?4) u
             ON i.id = json_extract(u.value, '$.itemId') WHERE i.user_id = ?1
             AND (i.due_date IS NOT json_extract(u.value, '$.dueDate')
               OR i.due_time IS NOT json_extract(u.value, '$.dueTime'))), ?5
         WHERE (${PASS_ACTIVE_SQL('?1', '?5')} OR (${FREE_IMPORT_COUNT_SQL('?1')}) < ?6)
         AND (SELECT COUNT(*) FROM items WHERE user_id = ?1) + (SELECT COUNT(*) FROM ${NEW_ITEMS}) <= ${MAX_ITEMS}
         AND (SELECT COUNT(*) FROM courses WHERE user_id = ?1)
           + (SELECT COUNT(DISTINCT ${field('courseName')}) FROM ${NEW_ITEMS}
              AND ${field('courseName')} NOT IN (SELECT name FROM courses WHERE user_id = ?1))
           <= ${MAX_COURSES}
         AND (SELECT COUNT(*) FROM items WHERE user_id = ?1
              AND id IN (SELECT ${field('itemId')} FROM json_each(?4))) = json_array_length(?4)
         ON CONFLICT (user_id, id) DO NOTHING`,
      )
      .bind(userId, added, importId, changes, now, limit),
    db
      .prepare(
        `INSERT INTO courses (id, user_id, name, created_at)
         SELECT ${field('courseId')}, ?1, ${field('courseName')}, ?4 FROM ${NEW_ITEMS} AND ${fresh}
         ON CONFLICT (user_id, name) DO NOTHING`,
      )
      .bind(userId, added, importId, now),
    db
      .prepare(
        `INSERT INTO items
           (id, user_id, course_id, kind, title, due_date, due_time, place, scope, submit_method, source_key, created_at)
         SELECT ${field('id')}, ?1, (SELECT id FROM courses WHERE user_id = ?1 AND name = ${field('courseName')}),
           ${field('kind')}, ${field('title')}, ${field('dueDate')}, ${field('dueTime')}, ${field('place')},
           ${field('scope')}, ${field('submitMethod')}, ${field('sourceKey')}, ?4
         FROM ${NEW_ITEMS} AND ${fresh} ORDER BY key
         ON CONFLICT (user_id, source_key) DO NOTHING`,
      )
      .bind(userId, added, importId, now),
    db
      .prepare(
        `UPDATE items SET due_date = json_extract(u.value, '$.dueDate'), due_time = json_extract(u.value, '$.dueTime'),
           deadline_changed_at = CASE WHEN due_date IS NOT json_extract(u.value, '$.dueDate')
             OR due_time IS NOT json_extract(u.value, '$.dueTime') THEN ?4 ELSE deadline_changed_at END
         FROM json_each(?2) AS u
         WHERE items.user_id = ?1 AND items.id = json_extract(u.value, '$.itemId') AND ${fresh}`,
      )
      .bind(userId, changes, importId, now),
    db
      .prepare(
        `UPDATE imports SET item_count = -1 - item_count
           + (SELECT COUNT(*) FROM items WHERE user_id = ?1 AND id IN (SELECT ${field('id')} FROM json_each(?2)))
         WHERE user_id = ?1 AND id = ?3 AND item_count < 0`,
      )
      .bind(userId, added, importId),
    db.prepare('SELECT item_count AS saved FROM imports WHERE user_id = ? AND id = ?').bind(userId, importId),
    db.prepare(`SELECT (${owned}) AS owned`).bind(userId, changes),
    db
      .prepare(`SELECT (${FREE_IMPORT_COUNT_SQL('?1')}) AS used, ${PASS_ACTIVE_SQL('?1', '?2')} AS unlimited`)
      .bind(userId, now),
  ]);

  const saved = results[5]!.results[0]?.saved ?? null;
  return {
    saved,
    created: results[0]!.meta.changes > 0,
    missing: saved === null && results[6]!.results[0]!.owned < updates.length,
    used: results[7]!.results[0]!.used,
    unlimited: results[7]!.results[0]!.unlimited === 1,
  };
}
