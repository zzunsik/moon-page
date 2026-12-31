-- 서재의 묶음. 직접 만든 묶음과 폴더를 추가해 생긴 묶음이 함께 있다(docs/architecture.md 6.2절).
-- 묶음을 지워도 책과 작품은 지우지 않는다. 화면이 옛 번호를 들고 있을 수 있어 지운 번호를 다시 주지 않는다.

CREATE TABLE shelf_group (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    -- 바로 위 폴더의 묶음. 맨 위에 있거나 직접 만든 묶음이면 NULL이다.
    parent_id INTEGER REFERENCES shelf_group (id) ON DELETE CASCADE,
    -- 폴더의 지금 자리. 직접 만든 묶음이면 둘 다 NULL이다.
    path TEXT,
    path_key TEXT UNIQUE,
    -- 폴더가 바뀌었을 때 [유지]를 골랐다. title과 parent_id가 실제 폴더와 다를 수 있고, 폴더를 다시 추가해도
    -- 고치지 않는다.
    kept INTEGER NOT NULL DEFAULT 0 CHECK (kept IN (0, 1)),
    created_at INTEGER NOT NULL,
    CHECK ((path IS NULL) = (path_key IS NULL))
) STRICT;

CREATE INDEX shelf_group_parent_id ON shelf_group (parent_id);

-- 책이 든 묶음. 작품에 든 책은 비우고 작품의 것을 쓴다.
ALTER TABLE book ADD COLUMN group_id INTEGER REFERENCES shelf_group (id) ON DELETE SET NULL;
-- 사용자가 직접 넣거나 뺐다. 폴더를 다시 추가해도 옮기지 않는다. 뺀 책은 group_id가 NULL이고 이것이 1이다.
ALTER TABLE book ADD COLUMN group_by_user INTEGER NOT NULL DEFAULT 0 CHECK (group_by_user IN (0, 1));
ALTER TABLE work ADD COLUMN group_id INTEGER REFERENCES shelf_group (id) ON DELETE SET NULL;
ALTER TABLE work ADD COLUMN group_by_user INTEGER NOT NULL DEFAULT 0 CHECK (group_by_user IN (0, 1));

CREATE INDEX book_group_id ON book (group_id);
CREATE INDEX work_group_id ON work (group_id);
