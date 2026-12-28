-- 날짜와 시각은 한국 시간 문자열, created_at은 epoch ms입니다.
CREATE TABLE courses (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, name),
  UNIQUE (id, user_id)
);

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('exam', 'assignment')),
  title TEXT NOT NULL,
  due_date TEXT NOT NULL,
  due_time TEXT,
  place TEXT NOT NULL,
  scope TEXT NOT NULL,
  submit_method TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0 CHECK (done = 0 OR kind = 'assignment'),
  created_at INTEGER NOT NULL,
  -- 남의 과목에는 넣을 수 없다.
  FOREIGN KEY (course_id, user_id) REFERENCES courses(id, user_id)
);
CREATE INDEX items_user_due ON items(user_id, due_date);
CREATE INDEX items_course ON items(course_id, user_id);

-- 같은 가져오기(id)는 한 번만 저장하고, 행 수가 곧 쓴 횟수다.
CREATE TABLE imports (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  item_count INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);
