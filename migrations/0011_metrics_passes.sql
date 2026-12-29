-- 학기권 기간의 가져오기는 무료 횟수가 아니다. imports_5(무료 횟수를 다 씀)는 기간 밖의 가져오기만 센다.
-- 조건은 functions/_lib/db/passes.ts의 FREE_IMPORT_COUNT_SQL과 같다. 나머지는 0010과 같다.
DROP TRIGGER milestone_imports_5;

-- 5는 shared/types.ts의 FREE_IMPORTS와 같은 값이다.
CREATE TRIGGER milestone_imports_5 AFTER INSERT ON imports
WHEN NOT EXISTS (SELECT 1 FROM user_milestones WHERE user_id = NEW.user_id AND name = 'imports_5')
  AND (SELECT COUNT(*) FROM (SELECT 1 FROM imports m WHERE m.user_id = NEW.user_id AND NOT EXISTS
    (SELECT 1 FROM passes p WHERE p.user_id = m.user_id AND p.starts_at <= m.created_at AND p.ends_at > m.created_at
     AND (p.revoked_at IS NULL OR p.revoked_at > m.created_at)) LIMIT 5)) = 5 BEGIN
  INSERT INTO user_milestones (user_id, name, created_at) VALUES (NEW.user_id, 'imports_5', NEW.created_at);
END;
