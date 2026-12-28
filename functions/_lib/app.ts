import { login, logout, me, reset, signup } from './auth';
import type { Env } from './env';
import { ApiError, json } from './http';

/** 시각은 epoch ms. 본문을 기다린 뒤의 시각이 필요해서 값 대신 시계를 넘긴다. */
type Handler = (request: Request, env: Env, clock: () => number) => Promise<Response>;

const routes = new Map<string, Handler>([
  ['POST /api/auth/signup', signup],
  ['POST /api/auth/login', login],
  ['POST /api/auth/logout', logout],
  ['POST /api/auth/reset', reset],
  ['GET /api/me', me],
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
    if (!['GET', 'HEAD'].includes(request.method) && request.headers.get('Origin') !== url.origin) {
      throw new ApiError(403, 'bad_origin', '허용되지 않은 요청이에요.');
    }
    const handler = routes.get(`${request.method} ${url.pathname}`);
    if (!handler) throw new ApiError(404, 'not_found', '찾을 수 없는 주소예요.');
    return await handler(request, env, clock);
  } catch (error) {
    if (error instanceof ApiError) {
      return json({ error: { code: error.code, message: error.message } }, error.status);
    }
    console.error('api: 처리 실패', error);
    return json({ error: { code: 'internal', message: '문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요.' } }, 500);
  }
}
