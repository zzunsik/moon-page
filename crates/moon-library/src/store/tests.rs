use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::mpsc,
    thread,
    time::Duration,
};

use moon_text::chapter::{Entry, Toc, TocKind};
use rusqlite::{Connection, ErrorCode};
use rusqlite_migration::{M, Migrations};
use serde_json::{Map, Value, json};
use tempfile::TempDir;

use super::{
    BookId, Cache, CustomTheme, Day, IndexKey, LIBRARY_FILE, LibraryShelves, LibrarySort, Settings,
    Store, StoreError, UpdateCheck, WindowState, backup,
    migrate::{self, MIGRATIONS},
};

const ADD_COLUMN: &str = "ALTER TABLE book ADD COLUMN note TEXT;";

fn temp_dir() -> TempDir {
    tempfile::tempdir().expect("임시 폴더를 만들지 못했다")
}

fn day(text: &str) -> Day {
    Day::parse(text).expect("날짜 모양이 아니다")
}

fn open(dir: &Path, today: &str) -> Store {
    Store::open(dir, &day(today)).expect("저장소를 열지 못했다")
}

fn connect(path: &Path) -> Connection {
    Connection::open(path).expect("DB를 열지 못했다")
}

fn run_sql(conn: &Connection, sql: &str) {
    conn.execute_batch(sql).expect("SQL이 실패했다");
}

fn query_text(conn: &Connection, sql: &str) -> String {
    conn.query_row(sql, [], |row| row.get(0))
        .expect("질의가 실패했다")
}

fn query_int(conn: &Connection, sql: &str) -> i64 {
    conn.query_row(sql, [], |row| row.get(0))
        .expect("질의가 실패했다")
}

fn schema_version() -> i64 {
    i64::try_from(MIGRATIONS.len()).expect("판 번호가 너무 크다")
}

fn add_book(conn: &Connection, title: &str) {
    conn.execute(
        "INSERT INTO book (title, title_source, added_at) VALUES (?1, 'user', 1)",
        [title],
    )
    .expect("책을 넣지 못했다");
    run_sql(
        conn,
        "INSERT INTO reading_position (book_id, byte, anchor, updated_at)
         VALUES (last_insert_rowid(), 4096, '달이 떴다', 2);",
    );
}

/// 책 제목과 위치. 제목 순서.
fn books(conn: &Connection) -> Vec<(String, i64)> {
    let mut statement = conn
        .prepare("SELECT title, byte FROM book JOIN reading_position ON book_id = book.id ORDER BY title")
        .expect("질의를 준비하지 못했다");
    statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .expect("질의가 실패했다")
        .collect::<Result<_, _>>()
        .expect("줄을 읽지 못했다")
}

fn file_names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .expect("폴더를 읽지 못했다")
        .map(|entry| {
            let name = entry.expect("항목을 읽지 못했다").file_name();
            name.into_string().expect("UTF-8 이름이 아니다")
        })
        .collect();
    names.sort();
    names
}

fn migrations_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations")
}

/// 번호 붙은 마이그레이션 파일의 이름과 내용.
fn migration_files() -> BTreeMap<String, String> {
    file_names(&migrations_dir())
        .into_iter()
        .filter(|name| name.ends_with(".sql") && name != "schema.sql")
        .map(|name| {
            let text = fs::read_to_string(migrations_dir().join(&name)).expect("읽지 못했다");
            (name, text)
        })
        .collect()
}

// 스키마 변경 잡기(docs/architecture.md 6.5절)

#[test]
fn migrations_validate() {
    Migrations::new(MIGRATIONS.iter().map(|sql| M::up(sql)).collect())
        .validate()
        .expect("빈 DB에 적용하지 못했다");
}

#[test]
fn schema_snapshot() {
    let dir = temp_dir();
    let store = open(dir.path(), "2026-01-01");
    let mut statement = store
        .conn
        .prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type, name")
        .expect("질의를 준비하지 못했다");
    let actual: String = statement
        .query_map([], |row| row.get::<_, String>(0))
        .expect("질의가 실패했다")
        .map(|sql| sql.expect("줄을 읽지 못했다") + ";\n")
        .collect();

    let expected = fs::read_to_string(migrations_dir().join("schema.sql")).expect("읽지 못했다");
    assert!(
        actual == expected,
        "스키마가 migrations/schema.sql과 다르다. 의도한 변경이면 아래 내용으로 바꾼다.\n{actual}"
    );
}

#[test]
fn migrations_frozen() {
    let actual: String = migration_files()
        .iter()
        .map(|(name, text)| format!("{}  {name}\n", blake3::hash(text.as_bytes())))
        .collect();
    let lock = fs::read_to_string(migrations_dir().join("LOCK")).expect("LOCK을 읽지 못했다");
    assert_eq!(
        actual, lock,
        "마이그레이션 파일이 LOCK과 다르다. 머지된 파일은 고치지 말고 새 번호를 더한다. \
         새 파일이면 LOCK 끝에 그 줄을 더한다"
    );
}

#[test]
fn every_migration_file_is_applied_in_order() {
    let files = migration_files();
    assert_eq!(
        files.values().map(String::as_str).collect::<Vec<_>>(),
        MIGRATIONS,
        "MIGRATIONS가 migrations 폴더의 번호 순서와 다르다"
    );
    for (index, name) in files.keys().enumerate() {
        assert!(
            name.starts_with(&format!("{:04}_", index + 1)),
            "번호가 이어지지 않는다: {name}"
        );
    }
}

// 열기

#[test]
fn new_store_is_wal_with_foreign_keys_and_no_copies() {
    let dir = temp_dir();
    let store = open(dir.path(), "2026-01-01");

    assert_eq!(query_text(&store.conn, "PRAGMA journal_mode"), "wal");
    assert_eq!(query_int(&store.conn, "PRAGMA synchronous"), 1, "NORMAL");
    assert_eq!(query_int(&store.conn, "PRAGMA foreign_keys"), 1);
    assert!(
        !dir.path().join("backups").exists(),
        "빈 DB는 사본을 남길 것이 없다"
    );
}

#[test]
fn deleting_a_book_deletes_its_records() {
    let dir = temp_dir();
    let store = open(dir.path(), "2026-01-01");
    add_book(&store.conn, "달빛 서재");

    run_sql(&store.conn, "DELETE FROM book;");

    assert_eq!(
        query_int(&store.conn, "SELECT count(*) FROM reading_position"),
        0,
        "책을 지웠는데 위치가 남았다"
    );
}

#[test]
fn newer_schema_is_refused_and_left_untouched() {
    let source = temp_dir();
    let store = open(source.path(), "2026-01-01");
    add_book(&store.conn, "달빛 서재");
    store
        .conn
        .pragma_update(None, "user_version", schema_version() + 1)
        .expect("판 번호를 바꾸지 못했다");

    // 앱이 갑자기 꺼진 것처럼 WAL이 남은 상태로 옮긴다.
    let dir = temp_dir();
    let names = ["library.db", "library.db-wal"];
    for name in names {
        fs::copy(source.path().join(name), dir.path().join(name)).expect("복사하지 못했다");
    }
    let read = || names.map(|name| fs::read(dir.path().join(name)).expect("읽지 못했다"));
    let before = read();

    let result = Store::open(dir.path(), &day("2026-01-02"));

    assert!(matches!(result, Err(StoreError::Newer)), "{result:?}");
    assert!(read() == before, "새 스키마의 파일을 건드렸다");
    assert!(!dir.path().join("backups").exists(), "사본을 만들었다");
}

#[test]
fn damaged_database_is_refused_without_copies() {
    let dir = temp_dir();
    let path = dir.path().join(LIBRARY_FILE);
    let store = open(dir.path(), "2026-01-01");
    add_book(&store.conn, "달빛 서재");
    drop(store);
    // 첫 쪽(머리말과 스키마)만 남기고 나머지를 망가뜨린다.
    let mut bytes = fs::read(&path).expect("읽지 못했다");
    bytes[4096..].fill(0xAA);
    fs::write(&path, &bytes).expect("쓰지 못했다");

    let result = Store::open(dir.path(), &day("2026-01-02"));

    assert!(matches!(result, Err(StoreError::Corrupt)), "{result:?}");
    assert!(
        fs::read(&path).expect("읽지 못했다") == bytes,
        "깨진 파일을 건드렸다"
    );
    assert!(!dir.path().join("backups").exists(), "깨진 DB를 복사했다");
}

#[test]
fn file_that_is_not_a_database_is_corrupt() {
    let dir = temp_dir();
    fs::write(dir.path().join(LIBRARY_FILE), "달이 떴다. ".repeat(500)).expect("쓰지 못했다");

    let result = Store::open(dir.path(), &day("2026-01-01"));

    assert!(matches!(result, Err(StoreError::Corrupt)), "{result:?}");
}

// 사라진 DB: 새 저장소로 열면 빈 DB의 사본이 좋은 사본을 밀어낸다

/// 폴더 안 파일의 이름과 내용. SQLite가 읽기만 해도 만드는 `-shm`과 빈 `-wal`은 뺀다.
fn contents(dir: &Path) -> BTreeMap<String, Vec<u8>> {
    file_names(dir)
        .into_iter()
        .filter(|name| dir.join(name).is_file())
        .map(|name| {
            let bytes = fs::read(dir.join(&name)).expect("읽지 못했다");
            (name, bytes)
        })
        .filter(|(name, bytes)| {
            !name.ends_with("-shm") && !(name.ends_with("-wal") && bytes.is_empty())
        })
        .collect()
}

/// 책 한 권이 든 저장소와 하루 사본 3개.
fn dir_with_copies() -> TempDir {
    let dir = temp_dir();
    let store = open(dir.path(), "2026-01-01");
    add_book(&store.conn, "달빛 서재");
    for today in ["2026-01-01", "2026-01-02", "2026-01-03"] {
        store
            .daily_backup()
            .run(&day(today))
            .expect("사본을 만들지 못했다");
    }
    drop(store);
    dir
}

/// 열기를 거절하고, 데이터 폴더와 사본을 하나도 바꾸지 않아야 한다.
fn assert_refused_untouched(dir: &Path, case: &str) {
    let backups = dir.join("backups");
    let copies = || backups.exists().then(|| contents(&backups));
    let before = (contents(dir), copies());

    let result = Store::open(dir, &day("2026-01-04"));

    assert!(
        matches!(result, Err(StoreError::Corrupt)),
        "{case}: {result:?}"
    );
    assert!(
        (contents(dir), copies()) == before,
        "{case}: 파일을 건드렸다"
    );
}

#[test]
fn lost_database_with_copies_is_refused() {
    let dir = dir_with_copies();
    let path = dir.path().join(LIBRARY_FILE);

    fs::write(&path, "").expect("쓰지 못했다");
    assert_refused_untouched(dir.path(), "0바이트");

    fs::remove_file(&path).expect("지우지 못했다");
    assert_refused_untouched(dir.path(), "없는 파일");

    // WAL에만 있던 내용을 잃으면 머리말만 있는 정상 DB가 남는다.
    connect(&path)
        .pragma_update(None, "journal_mode", "WAL")
        .expect("빈 DB를 만들지 못했다");
    assert_refused_untouched(dir.path(), "빈 DB");
}

#[test]
fn migration_copy_alone_also_marks_a_lost_database() {
    let dir = temp_dir();
    let backups = dir.path().join("backups");
    fs::create_dir(&backups).expect("폴더를 만들지 못했다");
    fs::write(backups.join("library-before-v2-2025-03-01.db"), "사본").expect("쓰지 못했다");

    assert_refused_untouched(dir.path(), "마이그레이션 전 사본");
}

#[test]
fn file_shorter_than_the_header_is_corrupt_without_copies() {
    for length in [1, 99] {
        let dir = temp_dir();
        let header = &b"SQLite format 3\0".repeat(7)[..length];
        fs::write(dir.path().join(LIBRARY_FILE), header).expect("쓰지 못했다");

        assert_refused_untouched(dir.path(), &format!("{length}바이트"));
    }
}

#[test]
fn wal_without_its_database_is_refused() {
    let source = temp_dir();
    let store = open(source.path(), "2026-01-01");
    add_book(&store.conn, "달빛 서재");
    let dir = temp_dir();
    let wal = "library.db-wal";
    fs::copy(source.path().join(wal), dir.path().join(wal)).expect("복사하지 못했다");

    assert_refused_untouched(dir.path(), "없는 파일");

    fs::write(dir.path().join(LIBRARY_FILE), "").expect("쓰지 못했다");
    assert_refused_untouched(dir.path(), "0바이트");
}

#[test]
fn first_run_that_was_cut_short_opens() {
    let dir = temp_dir();
    // 파일만 만들고 꺼진 상태. 빈 WAL, 빈 사본 폴더, 쓰다 만 사본은 데이터가 아니다.
    fs::write(dir.path().join(LIBRARY_FILE), "").expect("쓰지 못했다");
    fs::write(dir.path().join("library.db-wal"), "").expect("쓰지 못했다");
    let backups = dir.path().join("backups");
    fs::create_dir(&backups).expect("폴더를 만들지 못했다");
    fs::write(backups.join("library-daily-2026-01-01.tmp"), "").expect("쓰지 못했다");
    drop(open(dir.path(), "2026-01-01"));

    // 머리말만 쓰고 꺼진 상태.
    let dir = temp_dir();
    connect(&dir.path().join(LIBRARY_FILE))
        .pragma_update(None, "journal_mode", "WAL")
        .expect("빈 DB를 만들지 못했다");
    let store = open(dir.path(), "2026-01-01");
    assert_eq!(
        query_int(&store.conn, "PRAGMA user_version"),
        schema_version()
    );
}

#[test]
fn first_run_that_lost_its_wal_opens() {
    let source = temp_dir();
    let store = open(source.path(), "2026-01-01");
    store
        .daily_backup()
        .run(&day("2026-01-01"))
        .expect("사본을 만들지 못했다");

    // 전원이 끊겨 디스크에 내려가지 않은 WAL을 잃었다. 저장소를 닫기 전이라 본 파일만 옮긴다.
    let dir = temp_dir();
    let copy = "backups/library-daily-2026-01-01.db";
    fs::create_dir(dir.path().join("backups")).expect("폴더를 만들지 못했다");
    for name in [LIBRARY_FILE, copy] {
        fs::copy(source.path().join(name), dir.path().join(name)).expect("복사하지 못했다");
    }

    let result = Store::open(dir.path(), &day("2026-01-02"));

    assert!(result.is_ok(), "첫 실행의 스키마를 잃었다: {result:?}");
}

#[test]
fn daily_copy_of_a_database_emptied_after_opening_is_refused() {
    let dir = dir_with_copies();
    let backups = dir.path().join("backups");
    let before = contents(&backups);
    let daily_backup = open(dir.path(), "2026-01-04").daily_backup();
    fs::write(dir.path().join(LIBRARY_FILE), "").expect("쓰지 못했다");

    let result = daily_backup.run(&day("2026-01-04"));

    assert!(matches!(result, Err(StoreError::Corrupt)), "{result:?}");
    assert!(contents(&backups) == before, "사본이 바뀌었다");
}

// 마이그레이션

fn upgrade(dir: &Path, today: &str, added: &[&'static str]) -> Result<Store, StoreError> {
    let migrations = [MIGRATIONS, added].concat();
    Store::open_with(dir, &day(today), &migrations)
}

#[test]
fn migration_keeps_data_and_leaves_both_copies_of_old_schema() {
    let dir = temp_dir();
    add_book(&open(dir.path(), "2026-01-01").conn, "달빛 서재");

    let store = upgrade(dir.path(), "2026-01-02", &[ADD_COLUMN]).expect("올리지 못했다");

    let expected = [("달빛 서재".to_owned(), 4096)];
    let old_version = schema_version();
    assert_eq!(books(&store.conn), expected);
    assert_eq!(
        query_int(&store.conn, "PRAGMA user_version"),
        old_version + 1
    );
    assert_eq!(query_int(&store.conn, "PRAGMA foreign_keys"), 1);
    let backups = dir.path().join("backups");
    let names = [
        format!("library-before-v{}-2026-01-02.db", old_version + 1),
        "library-daily-2026-01-02.db".to_owned(),
    ];
    assert_eq!(file_names(&backups), names);
    for name in names {
        let copy = connect(&backups.join(&name));
        assert_eq!(
            query_int(&copy, "PRAGMA user_version"),
            old_version,
            "{name}"
        );
        assert_eq!(books(&copy), expected, "{name}");
    }
}

#[test]
fn failed_migration_is_restored_from_the_copy() {
    let dir = temp_dir();
    add_book(&open(dir.path(), "2026-01-01").conn, "달빛 서재");

    // 중간에 커밋하면 트랜잭션 되돌리기만으로는 데이터가 돌아오지 않는다.
    let broken = "DELETE FROM book; COMMIT; SELECT * FROM no_such_table;";
    let result = upgrade(dir.path(), "2026-01-02", &[ADD_COLUMN, broken]);

    assert!(
        matches!(result, Err(StoreError::MigrationFailed(_))),
        "{result:?}"
    );
    let store = open(dir.path(), "2026-01-02");
    assert_eq!(books(&store.conn), [("달빛 서재".to_owned(), 4096)]);
    assert_eq!(
        query_int(
            &store.conn,
            "SELECT count(*) FROM pragma_table_info('book') WHERE name = 'note'"
        ),
        0,
        "앞 단계의 스키마 변경이 남았다"
    );
}

/// v0.1.0의 서재를 묶음이 있는 판으로 올리다 실패해도 읽던 곳이 그대로고, 다시 켜면 이어서 올린다(#228).
#[test]
fn released_library_v2_is_untouched_when_adding_groups_fails() {
    let released =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/db/library-v2.db");
    let everything = |conn: &Connection| {
        [
            "book",
            "book_path",
            "reading_position",
            "bookmark",
            "work",
            "setting",
        ]
        .map(|table| {
            let mut statement = conn
                .prepare(&format!("SELECT * FROM {table} ORDER BY 1"))
                .expect("질의를 준비하지 못했다");
            let columns = statement.column_count();
            let rows = statement
                .query_map([], |row| {
                    (0..columns)
                        .map(|at| row.get(at))
                        .collect::<Result<Vec<rusqlite::types::Value>, _>>()
                })
                .expect("질의가 실패했다");
            rows.collect::<Result<Vec<_>, _>>()
                .expect("줄을 읽지 못했다")
        })
    };
    let before = everything(&connect(&released));

    for (case, broken) in [
        ("되돌림", "DELETE FROM book; SELECT * FROM no_such_table;"),
        ("사본으로 되돌림", COMMITS_THEN_FAILS),
    ] {
        let dir = temp_dir();
        let file = dir.path().join(LIBRARY_FILE);
        fs::copy(&released, &file).expect("복사하지 못했다");
        let result = upgrade(dir.path(), "2026-12-31", &[broken]);
        assert!(
            matches!(result, Err(StoreError::MigrationFailed(_))),
            "{case}: {result:?}"
        );
        drop(result);

        let left = connect(&file);
        assert_eq!(query_int(&left, "PRAGMA user_version"), 2, "{case}");
        assert_eq!(everything(&left), before, "{case}");
        drop(left);

        let store = open(dir.path(), "2026-12-31");
        assert_eq!(
            schema_version(),
            query_int(&store.conn, "PRAGMA user_version")
        );
        assert_eq!(
            query_int(&store.conn, "SELECT count(*) FROM shelf_group"),
            0
        );
        assert_eq!(
            query_int(&store.conn, "SELECT count(*) FROM reading_position"),
            4
        );
    }
}

/// 중간에 커밋한 뒤 실패하는 SQL. 트랜잭션만으로는 되돌아가지 않는다.
const COMMITS_THEN_FAILS: &str = "DELETE FROM book; COMMIT; SELECT * FROM no_such_table;";

#[test]
fn restore_failure_is_reported_only_when_something_was_committed() {
    let dir = temp_dir();
    add_book(&open(dir.path(), "2026-01-01").conn, "달빛 서재");
    let mut conn = connect(&dir.path().join(LIBRARY_FILE));
    let missing_copy = dir.path().join("no-such-copy.db");
    let mut apply = |sql| {
        let migrations = [MIGRATIONS, &[sql]].concat();
        migrate::apply(&mut conn, Some(&missing_copy), &migrations)
    };

    let rolled_back = apply("DELETE FROM book; SELECT * FROM no_such_table;");
    assert!(
        matches!(rolled_back, Err(StoreError::MigrationFailed(_))),
        "트랜잭션이 되돌렸으면 사본이 필요 없다: {rolled_back:?}"
    );
    let committed = apply(COMMITS_THEN_FAILS);
    assert!(
        matches!(committed, Err(StoreError::RestoreFailed { .. })),
        "{committed:?}"
    );
}

#[test]
fn first_migration_copy_of_the_day_is_not_overwritten() {
    let dir = temp_dir();
    let path = dir.path().join(LIBRARY_FILE);
    add_book(&open(dir.path(), "2026-01-01").conn, "달빛 서재");
    let backups = dir.path().join("backups");
    let first = format!("library-before-v{}-2026-01-02.db", MIGRATIONS.len() + 1);
    let second = first.replace(".db", "-2.db");

    let fail = || {
        let result = upgrade(dir.path(), "2026-01-02", &[COMMITS_THEN_FAILS]);
        assert!(
            matches!(result, Err(StoreError::MigrationFailed(_))),
            "{result:?}"
        );
    };
    fail();
    // 되돌리기 전에 꺼져 책을 잃은 상태로 같은 날 두 번 더 연다.
    run_sql(&connect(&path), "DELETE FROM book;");
    fail();
    add_book(&connect(&path), "새 책");
    fail();

    assert_eq!(
        books(&connect(&backups.join(&first))),
        [("달빛 서재".to_owned(), 4096)],
        "그날 첫 사본을 덮어썼다"
    );
    assert_eq!(
        file_names(&backups),
        [
            second.as_str(),
            first.as_str(),
            "library-daily-2026-01-02.db"
        ]
    );
    // 되돌릴 때는 옛 사본이 아니라 방금 만든 사본을 쓴다.
    let now = [("새 책".to_owned(), 4096)];
    assert_eq!(books(&connect(&backups.join(&second))), now);
    assert_eq!(books(&connect(&path)), now);
}

/// 한계: SQL을 `;`로만 나누므로 `CREATE TRIGGER … BEGIN …; END;`의 정상 `END`도 막는다.
/// 트리거가 든 마이그레이션을 처음 더할 때 이 시험이 트리거 본문을 건너뛰게 고친다.
#[test]
fn migrations_do_not_control_transactions() {
    for (name, text) in migration_files() {
        let code: String = text
            .lines()
            .map(|line| line.split("--").next().unwrap_or_default())
            .collect::<Vec<_>>()
            .join("\n")
            .to_uppercase();
        for statement in code.split(';') {
            let first = statement.split_whitespace().next().unwrap_or_default();
            assert!(
                !["BEGIN", "COMMIT", "END", "ROLLBACK", "SAVEPOINT", "RELEASE"].contains(&first),
                "{name}: {first}을 쓰면 실패했을 때 트랜잭션으로 되돌리지 못한다"
            );
        }
    }
}

#[test]
fn restore_gives_up_when_the_database_stays_locked() {
    let dir = temp_dir();
    let path = dir.path().join(LIBRARY_FILE);
    let store = open(dir.path(), "2026-01-01");
    add_book(&store.conn, "달빛 서재");
    store
        .daily_backup()
        .run(&day("2026-01-01"))
        .expect("사본을 만들지 못했다");
    let copy = dir.path().join("backups/library-daily-2026-01-01.db");
    run_sql(&store.conn, "BEGIN IMMEDIATE;");

    // 끝없이 기다리면 시험도 멈추므로 다른 스레드에서 돌린다.
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let result = backup::restore(&mut connect(&path), &copy);
        sender.send(result.map_err(|error| error.sqlite_error_code()))
    });
    let result = receiver.recv_timeout(Duration::from_secs(30));

    assert_eq!(result, Ok(Err(Some(rusqlite::ErrorCode::DatabaseBusy))));
}

#[test]
fn rebuilding_a_table_does_not_delete_child_rows() {
    let dir = temp_dir();
    add_book(&open(dir.path(), "2026-01-01").conn, "달빛 서재");

    let rebuild = "CREATE TABLE new_book AS SELECT * FROM book;
                   DROP TABLE book;
                   CREATE TABLE book (id INTEGER PRIMARY KEY, title TEXT NOT NULL);
                   INSERT INTO book SELECT id, title FROM new_book;
                   DROP TABLE new_book;";
    let store = upgrade(dir.path(), "2026-01-02", &[rebuild]).expect("올리지 못했다");

    assert_eq!(books(&store.conn), [("달빛 서재".to_owned(), 4096)]);
}

#[test]
fn migration_that_breaks_foreign_keys_fails() {
    let dir = temp_dir();
    add_book(&open(dir.path(), "2026-01-01").conn, "달빛 서재");

    let result = upgrade(dir.path(), "2026-01-02", &["DELETE FROM book;"]);

    assert!(
        matches!(result, Err(StoreError::MigrationFailed(_))),
        "{result:?}"
    );
    assert_eq!(
        books(&open(dir.path(), "2026-01-02").conn),
        [("달빛 서재".to_owned(), 4096)]
    );
}

#[test]
fn only_three_latest_migration_copies_are_kept() {
    let dir = temp_dir();
    drop(open(dir.path(), "2026-01-01"));
    let backups = dir.path().join("backups");
    fs::create_dir(&backups).expect("폴더를 만들지 못했다");
    // 글자 순서로는 v10이 v9보다 앞이다.
    for name in [
        "library-before-v9-2025-03-01.db",
        "library-before-v10-2025-03-01.db",
        "library-before-v8-2025-02-01.db",
        "library-daily-2025-01-01.db",
        "library-before-v8-내 사본.db",
    ] {
        fs::write(backups.join(name), "").expect("쓰지 못했다");
    }

    drop(upgrade(dir.path(), "2026-01-02", &[ADD_COLUMN]).expect("올리지 못했다"));

    let new_copy = format!("library-before-v{}-2026-01-02.db", MIGRATIONS.len() + 1);
    let mut expected = vec![
        "library-before-v10-2025-03-01.db",
        "library-before-v9-2025-03-01.db",
        "library-before-v8-내 사본.db",
        "library-daily-2025-01-01.db",
        "library-daily-2026-01-02.db",
        &new_copy,
    ];
    expected.sort_unstable();
    assert_eq!(file_names(&backups), expected);
}

#[test]
fn migration_copies_from_the_future_are_removed_first() {
    let dir = temp_dir();
    drop(open(dir.path(), "2026-01-01"));
    let backups = dir.path().join("backups");
    fs::create_dir(&backups).expect("폴더를 만들지 못했다");
    for name in [
        "library-before-v9-2030-01-01.db",
        "library-before-v9-2030-01-02.db",
        "library-before-v8-2025-03-01.db",
        "library-before-v8-2025-03-02.db",
    ] {
        fs::write(backups.join(name), "").expect("쓰지 못했다");
    }

    drop(upgrade(dir.path(), "2026-01-02", &[ADD_COLUMN]).expect("올리지 못했다"));

    let mut kept = file_names(&backups);
    kept.retain(|name| name.starts_with("library-before-"));
    let new_copy = format!("library-before-v{}-2026-01-02.db", MIGRATIONS.len() + 1);
    let mut expected = [
        "library-before-v8-2025-03-01.db",
        "library-before-v8-2025-03-02.db",
        &new_copy,
    ];
    expected.sort_unstable();
    assert_eq!(kept, expected);
}

#[test]
fn copy_just_made_survives_a_clock_set_back() {
    let dir = temp_dir();
    let store = open(dir.path(), "2026-01-01");
    for today in ["2026-05-01", "2026-05-02", "2026-05-03", "2026-01-01"] {
        store
            .daily_backup()
            .run(&day(today))
            .expect("사본을 만들지 못했다");
    }

    assert_eq!(
        file_names(&dir.path().join("backups")),
        [
            "library-daily-2026-01-01.db",
            "library-daily-2026-05-02.db",
            "library-daily-2026-05-03.db",
        ]
    );
}

#[test]
fn copies_from_the_future_are_removed_first() {
    let dir = temp_dir();
    let backups = dir.path().join("backups");
    let mut kept = Vec::new();
    for today in [
        "2030-01-01",
        "2030-01-02",
        "2026-01-02",
        "2026-01-03",
        "2026-01-04",
        "2026-01-05",
    ] {
        open(dir.path(), today)
            .daily_backup()
            .run(&day(today))
            .expect("사본을 만들지 못했다");
        kept.push(
            file_names(&backups)
                .iter()
                .map(|name| name.replace("library-daily-", "").replace(".db", ""))
                .collect::<Vec<_>>()
                .join(" "),
        );
    }

    assert_eq!(
        kept[2..],
        [
            "2026-01-02 2030-01-01 2030-01-02",
            "2026-01-02 2026-01-03 2030-01-02",
            "2026-01-02 2026-01-03 2026-01-04",
            "2026-01-03 2026-01-04 2026-01-05",
        ]
    );
}

// 하루 사본

#[test]
fn daily_copy_is_made_once_a_day_and_three_are_kept() {
    let dir = temp_dir();
    let mut made = Vec::new();
    for today in [
        "2025-12-30",
        "2025-12-31",
        "2025-12-31",
        "2026-01-01",
        "2026-01-02",
    ] {
        let store = open(dir.path(), today);
        made.push(
            store
                .daily_backup()
                .run(&day(today))
                .expect("사본을 만들지 못했다"),
        );
    }

    assert_eq!(made, [true, true, false, true, true]);
    assert_eq!(
        file_names(&dir.path().join("backups")),
        [
            "library-daily-2025-12-31.db",
            "library-daily-2026-01-01.db",
            "library-daily-2026-01-02.db",
        ]
    );
}

#[test]
fn daily_copy_has_changes_still_in_the_wal() {
    let dir = temp_dir();
    let store = open(dir.path(), "2026-01-01");
    add_book(&store.conn, "달빛 서재");
    let backups = dir.path().join("backups");
    fs::create_dir(&backups).expect("폴더를 만들지 못했다");
    // 지난번에 쓰다 만 파일이 있어도 만든다.
    fs::write(backups.join("library-daily-2026-01-01.tmp"), "쓰다 만 것").expect("쓰지 못했다");

    store
        .daily_backup()
        .run(&day("2026-01-01"))
        .expect("사본을 만들지 못했다");

    assert_eq!(file_names(&backups), ["library-daily-2026-01-01.db"]);
    let copy = connect(&backups.join("library-daily-2026-01-01.db"));
    assert_eq!(books(&copy), [("달빛 서재".to_owned(), 4096)]);
}

#[test]
fn leftovers_of_unfinished_copies_are_removed() {
    let dir = temp_dir();
    let store = open(dir.path(), "2026-01-01");
    let backups = dir.path().join("backups");
    fs::create_dir(&backups).expect("폴더를 만들지 못했다");
    for name in [
        "library-daily-2025-01-01.tmp",
        "library-daily-2025-01-01.tmp-journal",
        "library-before-v1-2025-01-01.tmp",
        "library-before-v1-2025-01-01-2.tmp-wal",
        "library-daily-내 메모.tmp",
        "메모.tmp",
    ] {
        fs::write(backups.join(name), "쓰다 만 것").expect("쓰지 못했다");
    }

    store
        .daily_backup()
        .run(&day("2026-01-01"))
        .expect("사본을 만들지 못했다");

    assert_eq!(
        file_names(&backups),
        [
            "library-daily-2026-01-01.db",
            "library-daily-내 메모.tmp",
            "메모.tmp"
        ]
    );
}

#[test]
fn failed_copy_leaves_no_unfinished_file() {
    let dir = temp_dir();
    drop(open(dir.path(), "2026-01-01"));
    // 사본 이름을 폴더가 차지해 마지막 이름 바꾸기가 실패한다.
    let first = format!("library-before-v{}-2026-01-02.db", MIGRATIONS.len() + 1);
    let second = first.replace(".db", "-2.db");
    let backups = dir.path().join("backups");
    for name in [&first, &second] {
        fs::create_dir_all(backups.join(name).join("폴더")).expect("폴더를 만들지 못했다");
    }

    let result = upgrade(dir.path(), "2026-01-02", &[ADD_COLUMN]);

    assert!(matches!(result, Err(StoreError::Io(_))), "{result:?}");
    assert_eq!(
        file_names(&backups),
        [
            second.as_str(),
            first.as_str(),
            "library-daily-2026-01-02.db"
        ]
    );
}

#[test]
fn today_is_a_valid_day() {
    let today = Day::today().expect("오늘 날짜를 구하지 못했다");
    assert_eq!(Day::parse(&today.0), Some(today));
}

// 설정

fn patch(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        other => panic!("객체가 아니다: {other}"),
    }
}

fn setting_rows(store: &Store) -> Vec<(String, String)> {
    let mut statement = store
        .conn
        .prepare("SELECT key, value FROM setting ORDER BY key")
        .expect("질의를 준비하지 못했다");
    statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .expect("질의가 실패했다")
        .collect::<Result<_, _>>()
        .expect("줄을 읽지 못했다")
}

#[test]
fn settings_store_only_changed_keys() {
    let dir = temp_dir();
    let mut store = open(dir.path(), "2026-01-01");
    let loaded = store.settings().expect("설정을 읽지 못했다");
    assert_eq!(loaded.settings, Settings::default());

    let custom = json!({ "background": "#102030", "text": "#fafafa" });
    let changed = store
        .update_settings(&patch(json!({
            "typo.size": 22,
            "typo.max_line": 38,
            "library.sort": "title",
            "theme.custom": custom,
        })))
        .expect("설정을 바꾸지 못했다");

    let expected = Settings {
        typo_size: 22,
        library_sort: LibrarySort::Title,
        theme_custom: Some(CustomTheme {
            background: "#102030".to_owned(),
            text: "#fafafa".to_owned(),
        }),
        ..Settings::default()
    };
    assert_eq!(changed, expected);
    let keys: Vec<String> = setting_rows(&store)
        .into_iter()
        .map(|(key, _)| key)
        .collect();
    assert_eq!(
        keys,
        ["library.sort", "theme.custom", "typo.size"],
        "기본값과 같은 키는 저장하지 않는다"
    );
    drop(store);
    let loaded = open(dir.path(), "2026-01-01")
        .settings()
        .expect("설정을 읽지 못했다");
    assert_eq!(loaded.settings, expected, "다시 열면 값이 다르다");
}

#[test]
fn page_turn_animation_is_off_until_turned_on() {
    let dir = temp_dir();
    let mut store = open(dir.path(), "2026-01-01");
    let as_json = |settings: &Settings| serde_json::to_value(settings).expect("JSON이 아니다");
    let loaded = store.settings().expect("설정을 읽지 못했다").settings;
    assert_eq!(as_json(&loaded)["reader.turn_animation"], json!(false));

    let changed = store.update_settings(&patch(json!({ "reader.turn_animation": true })));
    assert_eq!(
        changed
            .map(|settings| as_json(&settings)["reader.turn_animation"].clone())
            .ok(),
        Some(json!(true))
    );
    let wrong = store.update_settings(&patch(json!({ "reader.turn_animation": "true" })));
    assert!(wrong.is_err(), "참·거짓만 받는다: {wrong:?}");
}

#[test]
fn library_details_are_shown_until_closed() {
    let dir = temp_dir();
    let details = |store: &Store| {
        let settings = store.settings().expect("설정을 읽지 못했다").settings;
        serde_json::to_value(settings).expect("JSON이 아니다")["library.details"].clone()
    };
    let mut store = open(dir.path(), "2026-01-01");
    assert_eq!(details(&store), json!(true), "저장한 적 없는 설정");

    store
        .update_settings(&patch(json!({ "library.details": false })))
        .expect("설정을 바꾸지 못했다");
    drop(store);
    let mut store = open(dir.path(), "2026-01-01");
    assert_eq!(details(&store), json!(false), "닫고 다시 연 설정");
    let wrong = store.update_settings(&patch(json!({ "library.details": 0 })));
    assert!(wrong.is_err(), "참·거짓만 받는다: {wrong:?}");
}

#[test]
fn text_is_left_aligned_until_justify_is_chosen() {
    let dir = temp_dir();
    let align = |store: &Store| {
        let settings = store.settings().expect("설정을 읽지 못했다").settings;
        serde_json::to_value(settings).expect("JSON이 아니다")["typo.align"].clone()
    };
    let mut store = open(dir.path(), "2026-01-01");
    assert_eq!(align(&store), json!("left"), "저장한 적 없는 설정");

    store
        .update_settings(&patch(json!({ "typo.align": "justify" })))
        .expect("설정을 바꾸지 못했다");
    drop(store);
    let mut store = open(dir.path(), "2026-01-01");
    assert_eq!(align(&store), json!("justify"), "고르고 다시 연 설정");
    assert_eq!(
        setting_rows(&store),
        [("typo.align".to_owned(), "\"justify\"".to_owned())]
    );

    store
        .update_settings(&patch(json!({ "typo.align": null })))
        .expect("설정을 되돌리지 못했다");
    assert_eq!(align(&store), json!("left"), "기본값으로 되돌린 설정");
    assert_eq!(setting_rows(&store), []);
}

#[test]
fn stored_alignment_is_kept_whatever_the_default_is() {
    for chosen in ["left", "justify"] {
        let dir = temp_dir();
        let store = open(dir.path(), "2026-01-01");
        run_sql(
            &store.conn,
            &format!("INSERT INTO setting (key, value) VALUES ('typo.align', '\"{chosen}\"');"),
        );
        let loaded = store.settings().expect("설정을 읽지 못했다");
        let settings = serde_json::to_value(loaded.settings).expect("JSON이 아니다");
        assert_eq!(settings["typo.align"], json!(chosen));
        assert!(loaded.invalid_keys.is_empty(), "{:?}", loaded.invalid_keys);
    }
}

#[test]
fn null_resets_a_setting_to_default() {
    let dir = temp_dir();
    let mut store = open(dir.path(), "2026-01-01");
    store
        .update_settings(&patch(json!({ "typo.size": 22, "reader.columns": "2" })))
        .expect("설정을 바꾸지 못했다");

    let settings = store
        .update_settings(&patch(json!({ "typo.size": null })))
        .expect("설정을 되돌리지 못했다");

    assert_eq!(settings.typo_size, 19);
    assert_eq!(
        setting_rows(&store),
        [("reader.columns".to_owned(), "\"2\"".to_owned())]
    );
}

#[test]
fn invalid_patch_changes_nothing() {
    let dir = temp_dir();
    let mut store = open(dir.path(), "2026-01-01");
    for bad in [
        json!({ "no.such.key": 1 }),
        json!({ "typo.size": 13 }),
        json!({ "typo.size": 33 }),
        json!({ "typo.line_height": 1.3 }),
        json!({ "typo.line_height": 2.5 }),
        json!({ "typo.paragraph_spacing": -0.25 }),
        json!({ "typo.paragraph_spacing": 1.75 }),
        json!({ "typo.max_line": 29 }),
        json!({ "typo.max_line": 51 }),
        json!({ "theme.name": "neon" }),
        json!({ "theme.custom": { "background": "red", "text": "#000000" } }),
    ] {
        let mut map = patch(bad.clone());
        map.insert("library.sort".to_owned(), json!("title"));
        let result = store.update_settings(&map);
        assert!(
            matches!(result, Err(StoreError::InvalidSetting)),
            "{bad}: {result:?}"
        );
    }
    assert_eq!(setting_rows(&store), []);
}

#[test]
fn unknown_and_broken_rows_fall_back_to_defaults() {
    let dir = temp_dir();
    let store = open(dir.path(), "2026-01-01");
    run_sql(
        &store.conn,
        "INSERT INTO setting (key, value) VALUES
             ('future.key', '1'),
             ('typo.indent', 'false'),
             ('typo.line_height', '9.0'),
             ('typo.size', '{');",
    );

    let loaded = store.settings().expect("설정을 읽지 못했다");

    let expected = Settings {
        typo_indent: false,
        ..Settings::default()
    };
    assert_eq!(loaded.settings, expected);
    assert_eq!(loaded.invalid_keys, ["typo.line_height", "typo.size"]);
}

// 바꾼 단축키

fn custom_keys(store: &Store) -> Value {
    let settings = store.settings().expect("설정을 읽지 못했다").settings;
    serde_json::to_value(settings).expect("JSON이 아니다")["keys.custom"].clone()
}

#[test]
fn custom_keys_survive_reopen_until_every_action_is_reset() {
    let dir = temp_dir();
    let mut store = open(dir.path(), "2026-01-01");
    assert_eq!(custom_keys(&store), json!({}), "저장한 적 없는 설정");

    // 모르는 동작은 더 새 버전에서 고른 것일 수 있어 그대로 둔다.
    let custom = json!({ "bookmark": ["Ctrl+D"], "mode": [], "from_the_future": ["F8"] });
    store
        .update_settings(&patch(json!({ "keys.custom": custom })))
        .expect("키를 바꾸지 못했다");
    drop(store);
    let mut store = open(dir.path(), "2026-01-01");
    assert_eq!(custom_keys(&store), custom);

    store
        .update_settings(&patch(json!({ "typo.size": 22 })))
        .expect("설정을 바꾸지 못했다");
    assert_eq!(custom_keys(&store), custom, "다른 설정을 바꾼 뒤");

    for reset in [json!({}), json!(null)] {
        store
            .update_settings(&patch(json!({ "keys.custom": custom })))
            .expect("키를 바꾸지 못했다");
        store
            .update_settings(&patch(json!({ "keys.custom": reset })))
            .expect("키를 되돌리지 못했다");
        assert_eq!(custom_keys(&store), json!({}), "{reset}");
        assert_eq!(
            setting_rows(&store),
            [("typo.size".to_owned(), "22".to_owned())],
            "{reset}: 줄이 남았다"
        );
    }
}

/// 상한을 하나씩 넘긴 값.
fn oversized_keys() -> [Value; 4] {
    let actions = |count: usize| -> Map<String, Value> {
        (0..count)
            .map(|i| (format!("action{i}"), json!(["F8"])))
            .collect()
    };
    [
        Value::Object(actions(101)),
        json!({ "next": vec!["F8"; 9] }),
        json!({ "next": ["F".repeat(41)] }),
        json!({ "n".repeat(41): ["F8"] }),
    ]
}

#[test]
fn custom_keys_are_refused_when_the_shape_or_size_is_wrong() {
    let dir = temp_dir();
    let mut store = open(dir.path(), "2026-01-01");
    let shapes = [
        json!([]),
        json!("Ctrl+D"),
        json!({ "next": "F8" }),
        json!({ "next": [8] }),
        json!({ "next": null }),
    ];
    for bad in shapes.into_iter().chain(oversized_keys()) {
        let result = store.update_settings(&patch(json!({ "keys.custom": bad })));
        assert!(
            matches!(result, Err(StoreError::InvalidSetting)),
            "{bad}: {result:?}"
        );
    }
    assert_eq!(setting_rows(&store), []);

    let actions: Map<String, Value> = (0..100)
        .map(|i| (format!("{i:가>40}"), json!(vec!["→".repeat(40); 8])))
        .collect();
    let largest = Value::Object(actions);
    store
        .update_settings(&patch(json!({ "keys.custom": largest })))
        .expect("상한까지는 받는다");
    assert_eq!(custom_keys(&store), largest);
}

#[test]
fn broken_custom_keys_fall_back_alone() {
    let broken = [
        "{".to_owned(),
        "[]".to_owned(),
        r#"{"next":"F8"}"#.to_owned(),
    ];
    for text in broken
        .into_iter()
        .chain(oversized_keys().map(|value| value.to_string()))
    {
        let dir = temp_dir();
        let store = open(dir.path(), "2026-01-01");
        store
            .conn
            .execute(
                "INSERT INTO setting (key, value) VALUES ('keys.custom', ?1), ('typo.size', '22')",
                [&text],
            )
            .expect("줄을 넣지 못했다");

        let loaded = store.settings().expect("설정을 읽지 못했다");
        let expected = Settings {
            typo_size: 22,
            ..Settings::default()
        };
        assert_eq!(loaded.settings, expected, "{text}");
        assert_eq!(loaded.invalid_keys, ["keys.custom"], "{text}");
    }
}

// 업데이트 확인

fn update_check(store: &Store) -> UpdateCheck {
    store
        .update_check()
        .expect("업데이트 확인 여부를 읽지 못했다")
}

#[test]
fn choosing_update_enabled_is_the_answer_and_survives_reopen() {
    for (enabled, expected) in [
        (true, UpdateCheck::On { last: None }),
        (false, UpdateCheck::Off),
    ] {
        let dir = temp_dir();
        let mut store = open(dir.path(), "2026-01-01");
        assert_eq!(update_check(&store), UpdateCheck::Unanswered, "첫 실행이다");

        store
            .update_settings(&patch(json!({ "update.enabled": enabled })))
            .expect("저장하지 못했다");
        drop(store);

        let store = open(dir.path(), "2026-01-01");
        assert_eq!(update_check(&store), expected, "update.enabled = {enabled}");
    }
}

#[test]
fn other_changes_do_not_answer_for_the_user() {
    let dir = temp_dir();
    let mut store = open(dir.path(), "2026-01-01");

    for change in [
        json!({ "typo.size": 22 }),
        // 전체 되돌리기
        json!({ "typo.size": null, "update.enabled": null }),
    ] {
        store
            .update_settings(&patch(change.clone()))
            .expect("저장하지 못했다");
        assert_eq!(update_check(&store), UpdateCheck::Unanswered, "{change}");
    }
    store
        .update_settings(&patch(json!({ "update.enabled": false, "typo.size": 0 })))
        .expect_err("글자 크기가 범위 밖이다");
    assert_eq!(
        update_check(&store),
        UpdateCheck::Unanswered,
        "거절된 변경이다"
    );
}

#[test]
fn last_update_check_is_replaced_and_survives_reopen() {
    let dir = temp_dir();
    let mut store = open(dir.path(), "2026-01-01");
    store
        .update_settings(&patch(json!({ "update.enabled": true })))
        .expect("저장하지 못했다");
    for now in [1_000, 2_000] {
        store.record_update_check(now).expect("적지 못했다");
    }
    drop(store);

    let store = open(dir.path(), "2026-01-01");
    assert_eq!(update_check(&store), UpdateCheck::On { last: Some(2_000) });
}

// 창 상태

#[test]
fn window_state_survives_reopen_and_stays_out_of_the_settings() {
    let dir = temp_dir();
    let first = WindowState {
        x: -1200,
        y: 40,
        width: 1000.5,
        height: 700.0,
        maximized: false,
    };
    let second = WindowState {
        maximized: true,
        ..first
    };
    let mut store = open(dir.path(), "2026-01-02");
    assert_eq!(store.window_state().unwrap(), None, "저장한 적이 없다");

    store.save_window_state(&first).unwrap();
    store.save_window_state(&second).unwrap();
    drop(store);

    let mut store = open(dir.path(), "2026-01-02");
    assert_eq!(store.window_state().unwrap(), Some(second));
    let loaded = store.settings().unwrap();
    assert_eq!(loaded.settings, Settings::default());
    assert_eq!(loaded.invalid_keys, [""; 0], "깨진 설정으로 보지 않는다");
    // 화면은 이 값을 바꿀 수 없다.
    let refused = store.update_settings(&patch(json!({ "window.state": null })));
    assert!(matches!(refused, Err(StoreError::InvalidSetting)));
    assert_eq!(store.window_state().unwrap(), Some(second));
}

#[test]
fn broken_window_state_is_refused_and_can_be_saved_over() {
    let dir = temp_dir();
    let mut store = open(dir.path(), "2026-01-02");
    let state = |x: &str, width: &str, height: &str| {
        format!(r#"{{"x":{x},"y":0,"width":{width},"height":{height},"maximized":false}}"#)
    };
    for broken in [
        String::new(),
        "{".to_owned(),
        "null".to_owned(),
        r#"{"x":1,"y":2}"#.to_owned(),
        state("0", "0", "720"),
        state("0", "960", "-720"),
        state("0", "1e300", "720"),
        state("0", "null", "720"),
        state("99999999999", "960", "720"),
        state("0.5", "960", "720"),
    ] {
        store
            .conn
            .execute(
                "INSERT OR REPLACE INTO setting (key, value) VALUES ('window.state', ?1)",
                [&broken],
            )
            .unwrap();
        let loaded = store.window_state();
        assert!(
            matches!(loaded, Err(StoreError::InvalidSetting)),
            "{broken}: {loaded:?}"
        );
    }

    let good = WindowState {
        x: 0,
        y: 0,
        width: 960.0,
        height: 720.0,
        maximized: false,
    };
    store.save_window_state(&good).unwrap();
    assert_eq!(store.window_state().unwrap(), Some(good));
}

// cache.db

fn cache_with_index(dir: &Path) -> Cache {
    let cache = Cache::open(dir, 1).expect("캐시를 열지 못했다");
    run_sql(
        &cache.conn,
        "INSERT INTO chapter_index VALUES
             (x'01', 1, 'utf-8', 0, 'chapters', x'', 0),
             (x'02', 1, 'utf-8', 0, 'parts', x'', 0);",
    );
    cache
}

fn index_count(cache: &Cache) -> i64 {
    query_int(&cache.conn, "SELECT count(*) FROM chapter_index")
}

#[test]
fn cache_keeps_indexes_of_the_same_rules() {
    let dir = temp_dir();
    drop(cache_with_index(dir.path()));

    let cache = Cache::open(dir.path(), 1).expect("캐시를 열지 못했다");

    assert_eq!(query_text(&cache.conn, "PRAGMA journal_mode"), "wal");
    assert_eq!(index_count(&cache), 2);
}

#[test]
fn cache_drops_indexes_of_other_rules() {
    let dir = temp_dir();
    let cache = cache_with_index(dir.path());
    run_sql(
        &cache.conn,
        "UPDATE chapter_index SET rules_version = 2 WHERE file_id = x'02';",
    );
    drop(cache);

    let cache = Cache::open(dir.path(), 2).expect("캐시를 열지 못했다");

    assert_eq!(
        query_text(
            &cache.conn,
            "SELECT group_concat(hex(file_id)) FROM chapter_index"
        ),
        "02"
    );
}

#[test]
fn cache_with_another_schema_version_is_rebuilt() {
    let dir = temp_dir();
    let cache = cache_with_index(dir.path());
    run_sql(
        &cache.conn,
        "UPDATE meta SET value = '0'; ALTER TABLE chapter_index ADD COLUMN extra TEXT;",
    );
    drop(cache);

    let cache = Cache::open(dir.path(), 1).expect("캐시를 열지 못했다");

    assert_eq!(index_count(&cache), 0);
    assert_eq!(
        query_int(
            &cache.conn,
            "SELECT count(*) FROM pragma_table_info('chapter_index')"
        ),
        7,
        "옛 표가 남았다"
    );
}

#[test]
fn broken_cache_file_is_rebuilt() {
    let dir = temp_dir();
    fs::write(dir.path().join("cache.db"), "달이 떴다. ".repeat(500)).expect("쓰지 못했다");

    let cache = Cache::open(dir.path(), 1).expect("캐시를 새로 만들지 못했다");

    assert_eq!(index_count(&cache), 0);
}

const PAGE: usize = 4096;

/// 책 `books`권의 색인을 저장한 `cache.db`. 닫은 뒤의 파일 내용을 돌려준다.
fn saved_cache(dir: &Path, books: u8, chapters: u64) -> Vec<u8> {
    let cache = Cache::open(dir, 1).expect("캐시를 열지 못했다");
    for book in 0..books {
        cache
            .save_index(index_key(&[book; 32]), &index_of(chapters))
            .expect("저장하지 못했다");
    }
    drop(cache);
    let bytes = fs::read(dir.join("cache.db")).expect("읽지 못했다");
    assert_eq!(bytes.len() % PAGE, 0, "쪽 크기가 다르다");
    bytes
}

fn index_key(file_id: &[u8]) -> IndexKey<'_> {
    IndexKey {
        file_id,
        encoding: "UTF-8",
        unwrap: true,
    }
}

fn index_of(chapters: u64) -> Toc {
    let entries = (1..=chapters).map(|number| Entry {
        offset: number * 1_000,
        title: format!("제{number}화 등대"),
    });
    Toc {
        kind: TocKind::Chapters,
        entries: entries.collect(),
    }
}

/// 쪽을 하나씩 깨뜨린 `cache.db`에서 색인을 한 번 찾고 한 번 저장하면 다시 읽히는지 본다.
#[track_caller]
fn assert_every_broken_page_heals(books: u8, chapters: u64, other_connection: bool) {
    let dir = temp_dir();
    let good = saved_cache(dir.path(), books, chapters);
    let path = dir.path().join("cache.db");
    let toc = index_of(chapters);
    let pages = good.len() / PAGE;
    assert!(pages > 30, "쪽이 {pages}개뿐이다");
    let patterns: [&dyn Fn(usize) -> u8; 3] = [&|_| 0, &|_| 0xff, &|at| (at * 31 % 251) as u8];
    let mut failed = Vec::new();
    for page in 0..pages {
        for (pattern, byte) in patterns.iter().enumerate() {
            let mut broken = good.clone();
            for (at, slot) in broken[page * PAGE..][..PAGE].iter_mut().enumerate() {
                *slot = byte(at);
            }
            fs::write(&path, broken).expect("쓰지 못했다");
            // 다른 연결이 파일을 쥐고 있으면 Windows에서는 지울 수 없다.
            let other = other_connection.then(|| {
                let other = Connection::open(&path).expect("다른 연결을 열지 못했다");
                // 첫 쪽이 깨졌으면 읽지 못한다. 파일을 쥐고 있기만 하면 된다.
                let _ = other.query_row("SELECT count(*) FROM meta", [], |_| Ok(()));
                other
            });
            let healed = Cache::open(dir.path(), 1).is_ok_and(|cache| {
                (0..books).all(|book| {
                    let file_id = [book; 32];
                    let key = index_key(&file_id);
                    // 남아 있으면 맞는 색인이어야 하고, 없으면 새로 만든 것을 저장한다.
                    let ready = match cache.index(key) {
                        Ok(Some(_)) => true,
                        Ok(None) => cache.save_index(key, &toc).is_ok(),
                        Err(_) => false,
                    };
                    ready && matches!(cache.index(key), Ok(Some(found)) if found == toc)
                })
            });
            drop(other);
            if !healed {
                failed.push((page + 1, pattern));
            }
        }
    }
    assert!(failed.is_empty(), "낫지 않은 (쪽, 무늬): {failed:?}");
}

#[test]
fn cache_with_a_broken_page_heals_at_once() {
    assert_every_broken_page_heals(1, 5_000, false);
}

#[test]
fn cache_of_many_books_with_a_broken_page_heals_at_once() {
    assert_every_broken_page_heals(40, 200, false);
}

#[test]
fn broken_cache_heals_while_another_connection_is_open() {
    assert_every_broken_page_heals(1, 5_000, true);
}

#[test]
fn saving_over_a_broken_page_heals_at_once() {
    // 색인을 먼저 찾지 않고 저장부터 한다.
    let dir = temp_dir();
    let good = saved_cache(dir.path(), 1, 5_000);
    let (key, toc) = (index_key(&[0; 32]), index_of(5_000));
    let mut failed = Vec::new();
    for page in 0..good.len() / PAGE {
        let mut broken = good.clone();
        broken[page * PAGE..][..PAGE].fill(0xff);
        fs::write(dir.path().join("cache.db"), broken).expect("쓰지 못했다");
        let cache = Cache::open(dir.path(), 1).expect("캐시를 열지 못했다");
        if cache.save_index(key, &toc).is_err()
            || !matches!(cache.index(key), Ok(Some(found)) if found == toc)
        {
            failed.push(page + 1);
        }
    }
    assert!(failed.is_empty(), "낫지 않은 쪽: {failed:?}");
}

#[test]
fn healed_cache_keeps_wal_and_the_schema() {
    let dir = temp_dir();
    let mut broken = saved_cache(dir.path(), 1, 5_000);
    let middle = broken.len() / 2 / PAGE * PAGE;
    broken[middle..][..PAGE].fill(0xff);
    fs::write(dir.path().join("cache.db"), broken).expect("쓰지 못했다");
    let cache = Cache::open(dir.path(), 1).expect("캐시를 열지 못했다");

    let found = cache.index(index_key(&[0; 32]));

    assert!(matches!(found, Ok(None)), "{found:?}");
    assert_eq!(index_count(&cache), 0, "깨진 표가 남았다");
    assert_eq!(query_text(&cache.conn, "PRAGMA journal_mode"), "wal");
    assert_eq!(query_text(&cache.conn, "PRAGMA integrity_check"), "ok");
    assert_eq!(
        query_text(
            &cache.conn,
            "SELECT value FROM meta WHERE key = 'schema_version'"
        ),
        "1"
    );
}

#[test]
fn locked_or_full_cache_is_not_cleared() {
    let dir = temp_dir();
    let (key, toc) = (index_key(&[1; 32]), index_of(5_000));
    let cache = cache_with_index(dir.path());
    cache
        .conn
        .busy_timeout(Duration::ZERO)
        .expect("기다리는 시간을 바꾸지 못했다");
    let other = Connection::open(dir.path().join("cache.db")).expect("다른 연결을 열지 못했다");

    run_sql(&other, "BEGIN IMMEDIATE;");
    let locked = cache.save_index(key, &toc);
    run_sql(&other, "ROLLBACK;");
    assert!(
        matches!(&locked, Err(StoreError::Sqlite(cause))
            if cause.sqlite_error_code() == Some(ErrorCode::DatabaseBusy)),
        "{locked:?}"
    );
    assert_eq!(index_count(&cache), 2, "잠겼을 뿐인데 비웠다");

    let pages = query_int(&cache.conn, "PRAGMA page_count");
    query_int(&cache.conn, &format!("PRAGMA max_page_count = {pages}"));
    let full = cache.save_index(key, &toc);
    assert!(
        matches!(&full, Err(StoreError::Sqlite(cause))
            if cause.sqlite_error_code() == Some(ErrorCode::DiskFull)),
        "{full:?}"
    );
    assert_eq!(index_count(&cache), 2, "가득 찼을 뿐인데 비웠다");
}

#[test]
fn opening_a_locked_cache_does_not_clear_it() {
    let dir = temp_dir();
    let cache = cache_with_index(dir.path());
    run_sql(&cache.conn, "BEGIN IMMEDIATE;");

    let opened = Cache::open(dir.path(), 1);

    assert!(
        matches!(&opened, Err(StoreError::Sqlite(cause))
            if cause.sqlite_error_code() == Some(ErrorCode::DatabaseBusy)),
        "{opened:?}"
    );
    run_sql(&cache.conn, "ROLLBACK;");
    drop(cache);
    let cache = Cache::open(dir.path(), 1).expect("캐시를 열지 못했다");
    assert_eq!(index_count(&cache), 2, "잠겼을 뿐인데 비웠다");
}

/// 비우기까지만 끝나고 스키마를 만들지 못한 캐시.
fn emptied_cache(dir: &Path) -> Cache {
    let cache = cache_with_index(dir);
    run_sql(&cache.conn, "DROP TABLE chapter_index; DROP TABLE meta;");
    cache
}

#[test]
fn cache_emptied_without_a_schema_is_made_again() {
    let (key, toc) = (index_key(&[1; 32]), index_of(3));

    let dir = temp_dir();
    let cache = emptied_cache(dir.path());
    let found = cache.index(key);
    assert!(matches!(found, Ok(None)), "읽기: {found:?}");
    cache.save_index(key, &toc).expect("저장하지 못했다");
    assert_eq!(cache.index(key).unwrap().as_ref(), Some(&toc));

    let dir = temp_dir();
    let cache = emptied_cache(dir.path());
    cache.save_index(key, &toc).expect("바로 저장하지 못했다");
    assert_eq!(cache.index(key).unwrap().as_ref(), Some(&toc));

    let dir = temp_dir();
    let cache = emptied_cache(dir.path());
    let chapter = cache.chapter_at(key.file_id, 0, None, key.unwrap);
    assert!(matches!(chapter, Ok(None)), "장 이름: {chapter:?}");
    assert_eq!(index_count(&cache), 0, "표가 없다");
}

/// 표가 멀쩡하면 다른 까닭의 오류로 비우지 않는다.
#[test]
fn cache_with_its_schema_is_not_cleared_by_other_errors() {
    let dir = temp_dir();
    let cache = cache_with_index(dir.path());
    run_sql(
        &cache.conn,
        "CREATE TRIGGER broken BEFORE INSERT ON chapter_index
         BEGIN INSERT INTO nowhere VALUES (1); END;",
    );

    let saved = cache.save_index(index_key(&[1; 32]), &index_of(3));

    assert!(matches!(saved, Err(StoreError::Sqlite(_))), "{saved:?}");
    assert_eq!(index_count(&cache), 2);
}

/// 가장 큰 번호를 쓴 AUTOINCREMENT 표에 넣으면 디스크가 가득 찬 것과 같은 오류(`SQLITE_FULL`)가 난다.
/// <https://sqlite.org/autoinc.html>
#[test]
fn opening_with_a_full_disk_does_not_clear_the_cache() {
    let dir = temp_dir();
    let cache = cache_with_index(dir.path());
    run_sql(
        &cache.conn,
        "CREATE TABLE full_disk (id INTEGER PRIMARY KEY AUTOINCREMENT);
         INSERT INTO full_disk VALUES (9223372036854775807);
         CREATE TRIGGER fills BEFORE DELETE ON chapter_index
         BEGIN INSERT INTO full_disk VALUES (NULL); END;",
    );
    drop(cache);

    // 장 규칙이 바뀌어 옛 색인을 지우다가 실패한다.
    let opened = Cache::open(dir.path(), 2);

    assert!(
        matches!(&opened, Err(StoreError::Sqlite(cause))
            if cause.sqlite_error_code() == Some(ErrorCode::DiskFull)),
        "{opened:?}"
    );
    let cache = Cache::open(dir.path(), 1).expect("캐시를 열지 못했다");
    assert_eq!(index_count(&cache), 2, "가득 찼을 뿐인데 비웠다");
}

/// 화면이 지운 묶음의 번호를 들고 있을 수 있다.
#[test]
fn deleted_group_numbers_are_not_used_again() {
    let dir = temp_dir();
    let mut store = open(dir.path(), "2026-01-01");
    add_book(&store.conn, "달빛 서재");
    let book = BookId(query_int(&store.conn, "SELECT id FROM book"));
    let deleted = store.create_group("밤", &[book]).expect("만들지 못했다");
    store.dissolve_group(deleted).expect("풀지 못했다");

    let next = store.create_group("밤", &[book]).expect("만들지 못했다");

    assert!(next.0 > deleted.0, "지운 번호 {deleted:?}를 다시 썼다");
}

#[test]
fn library_shows_groups_until_all_books_are_chosen() {
    let dir = temp_dir();
    let view = |store: &Store| store.settings().expect("읽지 못했다").settings.library_view;
    let mut store = open(dir.path(), "2026-01-01");
    assert_eq!(view(&store), LibraryShelves::Groups);

    store
        .update_settings(&patch(json!({ "library.view": "all" })))
        .expect("저장하지 못했다");
    drop(store);

    assert_eq!(view(&open(dir.path(), "2026-01-01")), LibraryShelves::All);
}

/// 화면이나 열린 책이 지운 줄의 번호를 들고 있을 수 있다.
#[test]
fn deleted_numbers_are_not_used_again() {
    let dir = temp_dir();
    let store = open(dir.path(), "2026-01-01");
    for (table, insert) in [
        (
            "book",
            "INSERT INTO book (title, title_source, added_at) VALUES ('달', 'user', 1)",
        ),
        (
            "work",
            "INSERT INTO work (title, created_at) VALUES ('연작', 1)",
        ),
        (
            "book_path",
            "INSERT INTO book_path (book_id, path, path_key, is_primary)
             VALUES ((SELECT max(id) FROM book), 'a', 'a', 1)",
        ),
    ] {
        run_sql(
            &store.conn,
            "INSERT INTO book (title, title_source, added_at) VALUES ('별', 'user', 1)",
        );
        run_sql(&store.conn, insert);
        let deleted = store.conn.last_insert_rowid();
        run_sql(
            &store.conn,
            &format!("DELETE FROM {table} WHERE id = {deleted}"),
        );
        run_sql(&store.conn, insert);

        assert!(
            store.conn.last_insert_rowid() > deleted,
            "{table}가 지운 번호 {deleted}을 다시 썼다"
        );
    }
}

/// 뒤에서 북마크의 글을 고치는 동안이나 설정에 지운 번호가 남아 있어도 다른 줄을 가리키지 않는다.
#[test]
fn deleted_bookmark_and_font_numbers_are_not_used_again() {
    let dir = temp_dir();
    let store = open(dir.path(), "2026-01-01");
    add_book(&store.conn, "달");
    for (table, insert) in [
        (
            "bookmark",
            "INSERT INTO bookmark (book_id, byte, snippet, created_at) VALUES (1, 1, '', 1)",
        ),
        (
            "font",
            "INSERT INTO font (family, file_name, added_at) VALUES ('마루', 'a.otf', 1)",
        ),
    ] {
        run_sql(&store.conn, insert);
        let deleted = store.conn.last_insert_rowid();
        run_sql(&store.conn, &format!("DELETE FROM {table}"));
        run_sql(&store.conn, insert);

        assert!(
            store.conn.last_insert_rowid() > deleted,
            "{table}가 지운 번호 {deleted}을 다시 썼다"
        );
    }
}

// 첫 실행 안내

#[test]
fn reader_guide_is_taken_once_and_survives_reopen() {
    let dir = temp_dir();
    let mut store = open(dir.path(), "2026-01-01");
    assert!(store.take_reader_guide().unwrap(), "첫 실행이다");
    assert!(!store.take_reader_guide().unwrap());
    drop(store);

    let mut store = open(dir.path(), "2026-01-02");
    assert!(!store.take_reader_guide().unwrap(), "다시 켰다");
}

// 새로워진 점(#289)

const LAST_VERSION_SQL: &str =
    "SELECT coalesce((SELECT value FROM app_state WHERE key = 'app.last_version'), '없음')";

/// 앱을 `version`으로 켠다.
fn open_app(dir: &Path, version: &str) -> Store {
    Store::open_in_app(dir, &day("2026-01-01"), version).expect("저장소를 열지 못했다")
}

/// `last`를 마지막으로 확인한 서재. `None`이면 값을 적지 않던 버전의 서재다.
fn store_seen_at(dir: &Path, last: Option<&str>) -> Store {
    let store = open(dir, "2026-01-01");
    if let Some(last) = last {
        store
            .conn
            .execute(
                "INSERT INTO app_state (key, value) VALUES ('app.last_version', ?1)",
                [last],
            )
            .expect("버전을 적지 못했다");
    }
    store
}

/// 보일 구간. `since`를 모르면 `?`다.
fn unseen(store: &Store, current: &str) -> Option<String> {
    let update = store.unseen_update(current).expect("읽지 못했다")?;
    let since = update.since.as_deref().unwrap_or("?");
    Some(format!("{since} → {}", update.version))
}

#[test]
fn first_install_shows_no_release_notes_and_remembers_the_version() {
    let dir = temp_dir();
    let data = dir.path().join("처음 만드는 폴더");

    for start in ["첫 설치", "다시 켬"] {
        let store = open_app(&data, "0.2.0");
        assert_eq!(unseen(&store, "0.2.0"), None, "{start}");
        assert_eq!(
            query_text(&store.conn, LAST_VERSION_SQL),
            "0.2.0",
            "{start}"
        );
    }

    let store = open_app(&data, "0.3.0");
    assert_eq!(unseen(&store, "0.3.0").as_deref(), Some("0.2.0 → 0.3.0"));
}

/// 파일만 만들고 꺼진 첫 실행도 다음에 켤 때 첫 설치다.
#[test]
fn first_install_that_was_cut_short_is_not_an_update() {
    let dir = temp_dir();
    fs::write(dir.path().join(LIBRARY_FILE), "").expect("쓰지 못했다");

    let store = open_app(dir.path(), "0.2.0");

    assert_eq!(unseen(&store, "0.2.0"), None);
    assert_eq!(query_text(&store.conn, LAST_VERSION_SQL), "0.2.0");
}

#[test]
fn release_notes_follow_semver_from_the_last_seen_version() {
    for (last, current, expected) in [
        (Some("0.1.0"), "0.2.0", Some("0.1.0 → 0.2.0")),
        (Some("0.2.0"), "0.2.0", None),
        (Some("0.3.0"), "0.2.0", None),
        // 글자 순서로는 거꾸로다.
        (Some("0.9.0"), "0.10.0", Some("0.9.0 → 0.10.0")),
        (Some("0.10.0"), "0.9.0", None),
        // 시험판은 같은 번호의 정식 버전보다 앞이다.
        (Some("0.2.0-rc.1"), "0.2.0", Some("0.2.0-rc.1 → 0.2.0")),
        (Some("0.2.0"), "0.2.0-rc.1", None),
        // 적힌 값이 없거나 읽을 수 없으면 지금 버전만 보인다.
        (None, "0.2.0", Some("? → 0.2.0")),
        (Some(""), "0.2.0", Some("? → 0.2.0")),
        (Some("0.2"), "0.2.0", Some("? → 0.2.0")),
        (Some("v0.1.0"), "0.2.0", Some("? → 0.2.0")),
        (Some("달빛'; --"), "0.2.0", Some("? → 0.2.0")),
    ] {
        let case = format!("{last:?}에서 {current}");
        let dir = temp_dir();
        let written = last.unwrap_or("없음");
        drop(store_seen_at(dir.path(), last));

        let mut store = open_app(dir.path(), current);
        assert_eq!(unseen(&store, current).as_deref(), expected, "{case}");
        assert_eq!(
            query_text(&store.conn, LAST_VERSION_SQL),
            written,
            "{case}: 닫기 전에 바꿨다"
        );

        store.record_update_seen(current).expect("적지 못했다");
        let seen = if expected.is_some() { current } else { written };
        assert_eq!(
            query_text(&store.conn, LAST_VERSION_SQL),
            seen,
            "{case}: 닫은 뒤"
        );
        assert_eq!(unseen(&store, current), None, "{case}: 닫은 뒤");
    }
}

#[test]
fn release_notes_come_back_until_they_are_closed() {
    let dir = temp_dir();
    drop(store_seen_at(dir.path(), Some("0.1.0")));
    for start in ["업데이트한 뒤", "닫지 않고 다시 켬"] {
        let store = open_app(dir.path(), "0.2.0");
        assert_eq!(
            unseen(&store, "0.2.0").as_deref(),
            Some("0.1.0 → 0.2.0"),
            "{start}"
        );
    }

    let mut store = open_app(dir.path(), "0.2.0");
    store.record_update_seen("0.2.0").expect("적지 못했다");
    drop(store);

    let store = open_app(dir.path(), "0.2.0");
    assert_eq!(unseen(&store, "0.2.0"), None, "닫은 뒤 다시 켬");
}
