-- 캘린더 파일에서 온 일정의 UID를 SHA-256한 값. 직접 적은 일정은 NULL이다(NULL끼리는 겹쳐도 된다).
ALTER TABLE items ADD COLUMN source_key TEXT;
CREATE UNIQUE INDEX items_user_source ON items(user_id, source_key);
