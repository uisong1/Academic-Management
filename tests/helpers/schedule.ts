import type { createTestApi } from './api';

type Api = Awaited<ReturnType<typeof createTestApi>>;

export const input = (over: Record<string, unknown> = {}) => ({
  kind: 'assignment',
  title: '3장 연습문제',
  courseName: '자료구조',
  dueDate: '2027-04-20',
  dueTime: '23:59',
  place: '',
  scope: '',
  submitMethod: '강의실 제출',
  ...over,
});

export async function addItem(api: Api, cookie: string, over: Record<string, unknown> = {}) {
  const res = await api.call('POST', '/api/items', { cookie, body: input(over) });
  if (res.status !== 201) throw new Error(`추가 실패 ${res.status}: ${await res.text()}`);
  return ((await res.json()) as { item: { id: string; courseId: string } }).item;
}

export const get = async <T>(api: Api, cookie: string, path: string) =>
  (await (await api.call('GET', path, { cookie })).json()) as T;

/** 모든 표의 행을 그대로 뜬다. userId를 주면 그 사용자의 행만. 요청 횟수(write_counts)는 거절된 요청에도 늘어서 뺀다. */
export async function dump(api: Api, userId?: string) {
  const out: Record<string, unknown[]> = {};
  const { results } = await api.db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*' ORDER BY name")
    .all<{ name: string }>();
  for (const { name } of results as { name: string }[]) {
    if (name === 'write_counts') continue;
    const column = name === 'users' ? 'id' : 'user_id';
    const columns = await api.db.prepare(`SELECT name FROM pragma_table_info('${name}')`).all<{ name: string }>();
    if (userId && !(columns.results as { name: string }[]).some((c) => c.name === column)) continue;
    const statement = userId
      ? api.db.prepare(`SELECT * FROM ${name} WHERE ${column} = ? ORDER BY rowid`).bind(userId)
      : api.db.prepare(`SELECT * FROM ${name} ORDER BY rowid`);
    out[name] = (await statement.all()).results;
  }
  return out;
}

export const userIdOf = async (api: Api, email: string) =>
  (await api.db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>())!.id;

export const newImport = (items: unknown[] = [input()]) => ({ id: crypto.randomUUID(), items });

