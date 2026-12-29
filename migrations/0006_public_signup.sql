-- 공개 가입 준비. 시각은 모두 epoch ms입니다.

-- 가입할 때 약관에 동의하고 만 14세 이상이라고 확인한 시각과, 그때의 약관 시행일('YYYY-MM-DD').
-- 초대 코드로 만든 시험 계정과 그 전에 만든 계정은 NULL이다.
ALTER TABLE users ADD COLUMN agreed_at INTEGER;
ALTER TABLE users ADD COLUMN terms_date TEXT;

-- 날(UTC, D1의 하루 한도가 새로 시작하는 때)마다 계정에 한 줄. 저장, 수정, 삭제를 요청한 횟수.
-- count는 window_start에 시작한 10분, total은 그날 전체다. day가 기본 키의 앞이라 지난 줄을 표 전체를 읽지 않고 지우고,
-- 색인이 따로 없어 한 번 셀 때 한 줄만 쓴다.
CREATE TABLE write_counts (
  day INTEGER NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  total INTEGER NOT NULL,
  PRIMARY KEY (day, user_id)
) WITHOUT ROWID;
