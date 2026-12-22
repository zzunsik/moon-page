use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use serde_json::{Map, Value, json};
use tempfile::TempDir;

use super::{
    Cache, CustomTheme, Day, LIBRARY_FILE, LibrarySort, Settings, Store, StoreError,
    migrate::MIGRATIONS,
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
        json!({ "typo.line_height": 2.5 }),
        json!({ "typo.paragraph_spacing": -0.25 }),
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
