-- 처음으로 책의 마지막 글까지 본 때(유닉스 밀리초). 다 읽지 않았으면 NULL이다.
ALTER TABLE book ADD COLUMN finished_at INTEGER;
