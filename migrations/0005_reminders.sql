-- 마감 전 알림. 시각은 모두 epoch ms, offset은 마감까지 남은 분입니다(shared/reminders.ts의 OFFSETS).

-- 마감(날짜와 시각)을 옮기거나 완료를 푼 마지막 시각. 제목을 고치거나 완료로 바꾼 것은 적지 않는다.
-- 만든 뒤 바꾼 적이 없으면 0이다. 0이 기본값이라 예전 코드가 넣는 일정도 그대로 들어간다.
ALTER TABLE items ADD COLUMN deadline_changed_at INTEGER NOT NULL DEFAULT 0;
-- 이미 있던 일정은 언제 옮겼는지 모른다. 지금 옮긴 것으로 보아 이미 지나간 알림을 뒤늦게 보내지 않는다.
UPDATE items SET deadline_changed_at = unixepoch() * 1000;
CREATE INDEX items_due ON items(due_date, due_time);

-- 구독은 만든 로그인에 묶는다. 로그아웃, 비밀번호 다시 만들기, 탈퇴로 로그인이 지워지면 함께 지워진다.
CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  -- 마지막 전송이 실패한 구독만 failed_at(그 시각)이 있다. 한 번이라도 보내면 셋 다 처음 값으로 돌아간다.
  failed_at INTEGER,
  -- 그 사이 한 번도 보내지 못하고 실패한 날(한국 날짜)의 수
  failed_days INTEGER NOT NULL DEFAULT 0,
  -- 마지막 실패가 다시 보내도 소용없는 거절(4xx)이었으면 1
  rejected INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id);
CREATE INDEX push_subscriptions_session ON push_subscriptions(session_hash);

-- 행이 없으면 하루 전 하나([1440])다.
CREATE TABLE reminder_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  offsets TEXT NOT NULL
);

-- 보내기 전에 먼저 넣은 실행만 보낸다. due_key는 'YYYY-MM-DD HH:MM', 시각 미정이면 'YYYY-MM-DD'.
CREATE TABLE reminder_log (
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  offset INTEGER NOT NULL,
  due_key TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (item_id, offset, due_key)
);
CREATE INDEX reminder_log_sent ON reminder_log(sent_at);
