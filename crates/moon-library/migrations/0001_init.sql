-- library.db 첫 스키마. 근거: docs/architecture.md 6.2절
-- 시각은 유닉스 밀리초다. book_path.mtime_ns만 나노초다.
-- AUTOINCREMENT는 지운 번호를 다시 주지 않게 한다. 화면과 열린 책이 옛 번호를 들고 있을 수 있다.

CREATE TABLE work (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    -- 외래 키가 아니다. 열기 흐름이 직접 맞춘다(docs/architecture.md 11장).
    last_book_id INTEGER,
    created_at INTEGER NOT NULL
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
) STRICT;

CREATE INDEX book_aux_hash ON book (aux_hash);
CREATE INDEX book_work_id ON book (work_id);
CREATE INDEX book_last_opened_at ON book (last_opened_at);
CREATE INDEX book_title ON book (title);
CREATE INDEX book_added_at ON book (added_at);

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

CREATE INDEX book_path_book_id ON book_path (book_id);

CREATE TABLE reading_position (
    book_id INTEGER PRIMARY KEY REFERENCES book (id) ON DELETE CASCADE,
    byte INTEGER NOT NULL,
    anchor TEXT NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE bookmark (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL REFERENCES book (id) ON DELETE CASCADE,
    byte INTEGER NOT NULL,
    snippet TEXT NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX bookmark_book_id ON bookmark (book_id, byte);

CREATE TABLE setting (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;

CREATE TABLE font (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    family TEXT NOT NULL,
    file_name TEXT NOT NULL,
    added_at INTEGER NOT NULL
) STRICT;

CREATE TABLE app_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;
