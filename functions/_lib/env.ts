export interface Env {
  DB: D1Database;
  SIGNUP_OPEN?: string;
  /** 알림 서버 키. 공개 키는 65바이트를 base64url로, 비밀 키는 JWK 문자열로 둔다. 없으면 알림은 "준비 중"이다. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** 예약 실행 Worker(worker/reminder-cron.js)와 나눠 가진 비밀 값 */
  CRON_SECRET?: string;
  /** Polar 시험 환경의 토큰. 없으면 학기권은 "준비 중"이다. */
  POLAR_SANDBOX_TOKEN?: string;
}
