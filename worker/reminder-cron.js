// 매분 Pages의 내부 주소 하나를 불러 마감 전 알림을 보내게 한다. 고르고 보내는 일은 functions/_lib/reminders.ts가 한다.
// Pages와 따로인 Worker다. main에 push해도 자동으로 배포되지 않으니, 이 폴더를 고치면 직접 배포한다.
//   npx wrangler deploy --config worker/wrangler.toml
//   npx wrangler secret put CRON_SECRET --config worker/wrangler.toml   (Pages의 CRON_SECRET과 같은 값)

// Pages가 전송을 마칠 때까지 기다린다(연결 6개, 전송마다 최대 5초).
const TIMEOUT_MS = 40_000;

export default {
  async scheduled(_controller, env) {
    const response = await fetch(env.REMINDER_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 던져야 Cloudflare의 예약 실행 기록에 실패로 남는다. 응답은 개수뿐이다.
    if (!response.ok) throw new Error(`reminders: ${response.status}`);
    console.log('reminders', await response.text());
  },
};
