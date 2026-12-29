import { toIcs } from '../../shared/ics';
import { requireUser } from './auth';
import { randomBytes, sha256Hex, toBase64Url } from './crypto';
import * as db from './db/feeds';
import { listItems } from './db/schedule';
import type { Env } from './env';
import { ApiError, apiHeaders, json, noContent } from './http';

export async function createFeed(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  // 토큰은 이 응답에만 싣는다. DB에는 해시만 두고 로그에 남기지 않는다.
  const token = toBase64Url(randomBytes(32));
  if (!(await db.replaceFeed(env.DB, user.id, await sha256Hex(token), clock()))) {
    throw new ApiError(403, 'pass_required', '캘린더 구독은 학기권 기능이에요.');
  }
  return json({ url: `${new URL(request.url).origin}/api/feed/${token}.ics` }, 201);
}

/** 학기권이 끝난 뒤에도 끌 수 있다. */
export async function deleteFeed(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  await db.deleteFeed(env.DB, user.id);
  return noContent();
}

/** 캘린더 앱이 로그인과 쿠키 없이 읽는다. 쿠키는 보지 않는다. */
export async function readFeed(_request: Request, env: Env, clock: () => number, name: string): Promise<Response> {
  const token = /^([A-Za-z0-9_-]{43})\.ics$/.exec(name)?.[1];
  const userId = token ? await db.findFeedOwner(env.DB, await sha256Hex(token), clock()) : null;
  // 까닭이 무엇이든, 없는 주소와 똑같이 답해 주소가 있는지 알리지 않는다.
  if (!userId) throw new ApiError(404, 'not_found', '찾을 수 없는 주소예요.');
  return new Response(toIcs(await listItems(env.DB, userId), clock(), { subscription: true }), {
    headers: apiHeaders({
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="schedule.ics"',
    }),
  });
}
