import type { Env } from '../_lib/env';
import { json } from '../_lib/http';

/** 배포와 DB 연결이 살아 있는지 확인하는 주소. 오류 내용은 밖으로 내보내지 않는다. */
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  let db = false;
  try {
    // 마이그레이션이 빠졌으면 실패하도록 실제 테이블을 묻는다. 줄이 없어도 괜찮다.
    await env.DB.prepare(
      `SELECT (SELECT 1 FROM imports LIMIT 1), (SELECT 1 FROM passes LIMIT 1), (SELECT 1 FROM calendar_feeds LIMIT 1),
         (SELECT 1 FROM push_subscriptions LIMIT 1), (SELECT 1 FROM reminder_settings LIMIT 1),
         (SELECT 1 FROM reminder_log LIMIT 1), (SELECT 1 FROM write_counts LIMIT 1), (SELECT agreed_at FROM users LIMIT 1),
         (SELECT 1 FROM purchases LIMIT 1), (SELECT 1 FROM billing_setup LIMIT 1)`,
    ).first();
    db = true;
  } catch (error) {
    console.error('health: DB 확인 실패', error);
  }
  return json({ ok: db, db, signupOpen: env.SIGNUP_OPEN === 'true' }, db ? 200 : 503);
};
