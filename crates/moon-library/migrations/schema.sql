CREATE INDEX book_added_at ON book (added_at);
CREATE INDEX book_aux_hash ON book (aux_hash);
CREATE INDEX book_group_id ON book (group_id);
CREATE INDEX book_last_opened_at ON book (last_opened_at);
CREATE INDEX book_path_book_id ON book_path (book_id);
CREATE INDEX book_title ON book (title);
CREATE INDEX book_work_id ON book (work_id);
CREATE INDEX bookmark_book_id ON bookmark (book_id, byte);
CREATE INDEX shelf_group_parent_id ON shelf_group (parent_id);
CREATE INDEX work_group_id ON work (group_id);
CREATE TABLE app_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;
CREATE TABLE book (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 처음 열기 전에는 파일 ID와 보조 해시가 없다.
    file_id BLOB UNIQUE,
    aux_hash BLOB,
    title TEXT NOT NULL,
    author TEXT,
    title_source TEXT NOT NULL CHECK (title_source IN ('file_name', 'user')),
    encoding_override TEXT,
    unwrap_override INTEGER CHECK (unwrap_override IN (0, 1)),
    work_id INTEGER REFERENCES work (id) ON DELETE SET NULL,
    work_order INTEGER,
    added_at INTEGER NOT NULL,
    last_opened_at INTEGER,
    removed_at INTEGER
, finished_at INTEGER, group_id INTEGER REFERENCES shelf_group (id) ON DELETE SET NULL, group_by_user INTEGER NOT NULL DEFAULT 0 CHECK (group_by_user IN (0, 1))) STRICT;
CREATE TABLE book_path (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL REFERENCES book (id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    path_key TEXT NOT NULL UNIQUE,
    -- 캐시 키를 비우면 둘 다 NULL이다(5.2절).
    size INTEGER,
    mtime_ns INTEGER,
    is_primary INTEGER NOT NULL CHECK (is_primary IN (0, 1))
) STRICT;
CREATE TABLE bookmark (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL REFERENCES book (id) ON DELETE CASCADE,
    byte INTEGER NOT NULL,
    snippet TEXT NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE font (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    family TEXT NOT NULL,
    file_name TEXT NOT NULL,
    added_at INTEGER NOT NULL
) STRICT;
CREATE TABLE reading_position (
    book_id INTEGER PRIMARY KEY REFERENCES book (id) ON DELETE CASCADE,
    byte INTEGER NOT NULL,
    anchor TEXT NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE setting (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;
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
CREATE TABLE sqlite_sequence(name,seq);
CREATE TABLE work (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    -- 외래 키가 아니다. 열기 흐름이 직접 맞춘다(docs/architecture.md 11장).
    last_book_id INTEGER,
    created_at INTEGER NOT NULL
, group_id INTEGER REFERENCES shelf_group (id) ON DELETE SET NULL, group_by_user INTEGER NOT NULL DEFAULT 0 CHECK (group_by_user IN (0, 1))) STRICT;
