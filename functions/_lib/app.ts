import { deleteAccount, login, logout, reset, signup } from './auth';
import * as billing from './billing/routes';
import type { Env } from './env';
import * as feed from './feed';
import { ApiError, json } from './http';
import * as reminders from './reminders';
import * as schedule from './schedule';

/** 시각은 epoch ms. 본문을 기다린 뒤의 시각이 필요해서 값 대신 시계를 넘긴다. */
type Handler = (request: Request, env: Env, clock: () => number, id: string) => Promise<Response>;

/** 쿠키 대신 비밀 값이나 서명으로 확인하는 주소. 브라우저가 아니라서 Origin이 없다. */
const CRON_ROUTE = 'POST /api/internal/reminders';
const WEBHOOK_ROUTE = 'POST /api/webhooks/polar';

const routes = new Map<string, Handler>([
  ['POST /api/auth/signup', signup],
  ['POST /api/auth/login', login],
  ['POST /api/auth/logout', logout],
  ['POST /api/auth/reset', reset],
  ['POST /api/account/delete', deleteAccount],
  ['GET /api/me', schedule.me],
  ['GET /api/items', schedule.listItems],
  ['POST /api/items', schedule.createItem],
  ['GET /api/items/:id', schedule.getItem],
  ['PATCH /api/items/:id', schedule.updateItem],
  ['DELETE /api/items/:id', schedule.deleteItem],
  ['GET /api/courses', schedule.listCourses],
  ['PATCH /api/courses/:id', schedule.renameCourse],
  ['DELETE /api/courses/:id', schedule.deleteCourse],
  ['POST /api/imports', schedule.importItems],
  ['GET /api/calendar.ics', schedule.calendar],
  ['POST /api/feed', feed.createFeed],
  ['DELETE /api/feed', feed.deleteFeed],
  ['GET /api/feed/:id', feed.readFeed],
  // 주소를 더하기 전에 HEAD로 확인하는 캘린더 앱이 있다.
  ['HEAD /api/feed/:id', feed.readFeed],
  ['GET /api/reminders', reminders.getReminders],
  ['PUT /api/reminders', reminders.putReminders],
  ['POST /api/reminders/subscription', reminders.subscribe],
  ['DELETE /api/reminders/subscription', reminders.unsubscribe],
  ['POST /api/billing/checkout', billing.checkout],
  ['POST /api/billing/check', billing.check],
  ['POST /api/billing/refund', billing.refund],
  [CRON_ROUTE, reminders.runReminders],
  [WEBHOOK_ROUTE, billing.webhook],
]);

export async function handleApi(
  request: Request,
  env: Env,
  now: number | (() => number) = Date.now,
): Promise<Response> {
  const clock = typeof now === 'function' ? now : () => now;
  try {
    const url = new URL(request.url);
    // 다른 사이트가 쿠키를 실어 보내는 요청을 막는다.
    const checksOrigin =
      !['GET', 'HEAD'].includes(request.method) && ![CRON_ROUTE, WEBHOOK_ROUTE].includes(`${request.method} ${url.pathname}`);
    if (checksOrigin && request.headers.get('Origin') !== url.origin) {
      throw new ApiError(403, 'bad_origin', '허용되지 않은 요청이에요.');
    }
    // 일정과 과목 번호, 구독 파일 이름은 `:id`로 바꿔 찾는다.
    const [, base, id = ''] = /^(\/api\/(?:items|courses|feed))\/([^/]+)$/.exec(url.pathname) ?? [];
    const handler = routes.get(`${request.method} ${base ? `${base}/:id` : url.pathname}`);
    if (!handler) throw new ApiError(404, 'not_found', '찾을 수 없는 주소예요.');
    return await handler(request, env, clock, id);
  } catch (error) {
    if (error instanceof ApiError) {
      return json({ error: { code: error.code, message: error.message } }, error.status, error.headers);
    }
    console.error('api: 처리 실패', error);
    return json({ error: { code: 'internal', message: '문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요.' } }, 500);
  }
}
