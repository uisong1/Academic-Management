import type { Env } from '../_lib/env';

/** 배포와 DB 연결이 살아 있는지 확인하는 주소. 오류 내용은 밖으로 내보내지 않는다. */
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  let db = false;
  try {
    const row = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    db = row?.ok === 1;
  } catch (error) {
    console.error('health: DB 확인 실패', error);
  }
  return Response.json(
    { ok: db, db, signupOpen: env.SIGNUP_OPEN === 'true' },
    { status: db ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  );
};
