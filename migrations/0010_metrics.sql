-- 방문과 이용 흐름을 날짜별 합계로만 센다. 주소(IP), 이메일, 일정 내용은 넣지 않는다.
-- day는 한국 날짜. name: visit, view, demo, signup, first_item, items_3, imports_5 (결제가 생기면 pay, refund).
-- path와 source는 visit, view, demo에만 쓴다.
CREATE TABLE daily_counts (
  day TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  is_test INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, name, path, source, is_test)
);

-- 한 계정이 같은 단계를 두 번 세지 않게 한다. 탈퇴하면 함께 지워지고 합계만 남는다.
CREATE TABLE user_milestones (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, name)
);

CREATE TRIGGER count_milestone AFTER INSERT ON user_milestones BEGIN
  INSERT INTO daily_counts (day, name, is_test, count)
  SELECT date(NEW.created_at / 1000, 'unixepoch', '+9 hours'), NEW.name, is_test, 1
  FROM users WHERE id = NEW.user_id
  ON CONFLICT DO UPDATE SET count = count + 1;
END;

CREATE TRIGGER milestone_signup AFTER INSERT ON users BEGIN
  INSERT INTO user_milestones (user_id, name, created_at) VALUES (NEW.id, 'signup', NEW.created_at);
END;

CREATE TRIGGER milestone_first_item AFTER INSERT ON items
WHEN NOT EXISTS (SELECT 1 FROM user_milestones WHERE user_id = NEW.user_id AND name = 'first_item') BEGIN
  INSERT INTO user_milestones (user_id, name, created_at) VALUES (NEW.user_id, 'first_item', NEW.created_at);
END;

CREATE TRIGGER milestone_items_3 AFTER INSERT ON items
WHEN NOT EXISTS (SELECT 1 FROM user_milestones WHERE user_id = NEW.user_id AND name = 'items_3')
  AND (SELECT COUNT(*) FROM (SELECT 1 FROM items WHERE user_id = NEW.user_id LIMIT 3)) = 3 BEGIN
  INSERT INTO user_milestones (user_id, name, created_at) VALUES (NEW.user_id, 'items_3', NEW.created_at);
END;

-- 5는 shared/types.ts의 FREE_IMPORTS와 같은 값이다.
CREATE TRIGGER milestone_imports_5 AFTER INSERT ON imports
WHEN NOT EXISTS (SELECT 1 FROM user_milestones WHERE user_id = NEW.user_id AND name = 'imports_5')
  AND (SELECT COUNT(*) FROM (SELECT 1 FROM imports WHERE user_id = NEW.user_id LIMIT 5)) = 5 BEGIN
  INSERT INTO user_milestones (user_id, name, created_at) VALUES (NEW.user_id, 'imports_5', NEW.created_at);
END;
