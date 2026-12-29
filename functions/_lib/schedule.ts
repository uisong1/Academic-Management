import { toIcs } from '../../shared/ics';
import { FREE_IMPORTS, type Me } from '../../shared/types';
import { validateCourseName, validateImportItem, validateImportUpdate, validatePatch } from '../../shared/validate';
import { renewSession, requireUser } from './auth';
import { billingOf } from './billing/routes';
import { findFeed } from './db/feeds';
import { activePass } from './db/passes';
import * as db from './db/schedule';
import type { Env } from './env';
import { ApiError, json, noContent, readJson, apiHeaders } from './http';

const MAX_IMPORT_ITEMS = 50;
// 모든 칸을 한도까지 채운 50개가 들어가는 크기.
const MAX_IMPORT_BYTES = 256 * 1024;

const badRequest = (message: string) => new ApiError(400, 'bad_request', message);
const itemNotFound = () => new ApiError(404, 'not_found', '일정을 찾을 수 없어요.');
const courseNotFound = () => new ApiError(404, 'not_found', '과목을 찾을 수 없어요.');
const limitReached = () =>
  new ApiError(409, 'limit_reached', `일정은 ${db.MAX_ITEMS}개, 과목은 ${db.MAX_COURSES}개까지 저장할 수 있어요.`);

function parsed<T extends { ok: true }>(result: T | { ok: false; message: string }): T {
  if (!result.ok) throw badRequest(result.message);
  return result;
}

const imports = (used: number, unlimited: boolean) => ({ used, limit: unlimited ? null : FREE_IMPORTS });

export async function me(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  const pass = await activePass(env.DB, user.id, clock());
  const body: Me = {
    user: { email: user.email },
    imports: imports(await db.countImports(env.DB, user.id), !!pass),
    pass,
    feed: await findFeed(env.DB, user.id),
    billing: await billingOf(env, user, clock()),
  };
  await renewSession(env, user.session, clock());
  return json(body);
}

export async function listItems(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  return json({ items: await db.listItems(env.DB, user.id) });
}

export async function createItem(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  const { item: input } = parsed(validateImportItem(await readJson(request)));
  const item = await db.insertItem(env.DB, user.id, input, clock());
  if (!item) throw limitReached();
  return json({ item }, 201);
}

export async function getItem(request: Request, env: Env, clock: () => number, id: string): Promise<Response> {
  const user = await requireUser(request, env, clock());
  const item = await db.findItem(env.DB, user.id, id);
  if (!item) throw itemNotFound();
  return json({ item });
}

export async function updateItem(request: Request, env: Env, clock: () => number, id: string): Promise<Response> {
  const user = await requireUser(request, env, clock());
  const { patch } = parsed(validatePatch(await readJson(request)));
  const item = await db.updateItem(env.DB, user.id, id, patch, clock());
  if (item) return json({ item });

  // 바꾸지 못한 까닭을 고른다.
  const current = await db.findItem(env.DB, user.id, id);
  if (!current) throw itemNotFound();
  if (patch.done && (patch.kind ?? current.kind) === 'exam') throw badRequest('시험은 완료로 표시할 수 없어요.');
  throw limitReached();
}

export async function deleteItem(request: Request, env: Env, clock: () => number, id: string): Promise<Response> {
  const user = await requireUser(request, env, clock());
  if (!(await db.deleteItem(env.DB, user.id, id))) throw itemNotFound();
  return noContent();
}

export async function listCourses(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  return json({ courses: await db.listCourses(env.DB, user.id) });
}

export async function renameCourse(request: Request, env: Env, clock: () => number, id: string): Promise<Response> {
  const user = await requireUser(request, env, clock());
  const { name } = parsed(validateCourseName(await readJson(request)));
  try {
    const course = await db.renameCourse(env.DB, user.id, id, name);
    if (!course) throw courseNotFound();
    return json({ course });
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed: courses.user_id, courses.name')) {
      throw new ApiError(409, 'course_exists', '같은 이름의 과목이 이미 있어요.');
    }
    throw error;
  }
}

export async function deleteCourse(request: Request, env: Env, clock: () => number, id: string): Promise<Response> {
  const user = await requireUser(request, env, clock());
  if (await db.deleteEmptyCourse(env.DB, user.id, id)) return noContent();
  if (!(await db.courseExists(env.DB, user.id, id))) throw courseNotFound();
  throw new ApiError(409, 'course_in_use', '일정이 있는 과목은 지울 수 없어요. 일정을 먼저 옮기거나 지워 주세요.');
}

export async function importItems(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  const body = await readJson(request, MAX_IMPORT_BYTES);
  const id = typeof body.id === 'string' ? body.id.toLowerCase() : '';
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw badRequest('요청 형식이 올바르지 않아요.');
  const { items: rawItems, updates: rawUpdates = [] } = body;
  if (!Array.isArray(rawItems) || !Array.isArray(rawUpdates)) throw badRequest('요청 형식이 올바르지 않아요.');
  const total = rawItems.length + rawUpdates.length;
  if (total < 1 || total > MAX_IMPORT_ITEMS) {
    throw badRequest(`일정은 한 번에 1개에서 ${MAX_IMPORT_ITEMS}개까지 저장할 수 있어요.`);
  }
  const items = rawItems.map((value) => parsed(validateImportItem(value)).item);
  const updates = rawUpdates.map((value) => parsed(validateImportUpdate(value)).update);
  if (new Set(updates.map(({ itemId }) => itemId)).size < updates.length) throw badRequest('요청 형식이 올바르지 않아요.');

  const result = await db.saveImport(env.DB, user.id, id, items, updates, clock(), FREE_IMPORTS);
  const { saved, created, used, unlimited } = result;
  if (saved === null) {
    if (result.missing) {
      throw new ApiError(404, 'not_found', '바꾸려는 일정 중에 지워진 것이 있어요. 파일을 다시 골라 주세요.');
    }
    if (unlimited || used < FREE_IMPORTS) throw limitReached();
    throw new ApiError(403, 'import_limit', `무료 가져오기 ${FREE_IMPORTS}번을 모두 썼어요. 직접 입력은 계속할 수 있어요.`);
  }
  return json({ saved, imports: imports(used, unlimited) }, created ? 201 : 200);
}

export async function calendar(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  return new Response(toIcs(await db.listItems(env.DB, user.id), clock()), {
    headers: apiHeaders({
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'attachment; filename="schedule.ics"',
    }),
  });
}
