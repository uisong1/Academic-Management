-- 학기권과 캘린더 구독 주소. 시각은 모두 epoch ms입니다.
-- 활성: starts_at <= 지금 < ends_at 이고 revoked_at이 NULL.
-- 지금은 관리자가 시험 계정에만 source 'test'로 직접 넣습니다.
CREATE TABLE passes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('test', 'polar')),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX passes_user ON passes(user_id);

-- 구독 주소의 토큰은 SHA-256(16진수)만 둡니다. 한 계정에 하나입니다.
CREATE TABLE calendar_feeds (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
