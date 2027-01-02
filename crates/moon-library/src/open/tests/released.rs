//! v0.1.0이 만든 서재(판 2)를 지금 앱으로 연다(#228). 판 1은 `finished.rs`의 `released_library_*`가 본다.
//!
//! 판 2가 최신인 동안은 그대로 열리는지를 보고, 마이그레이션이 더해지면 같은 시험이 올리기를 본다.

use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};

use moon_text::chapter::RULES_VERSION;
use rusqlite::Connection;
use rusqlite::types::Value;
use serde_json::json;

use super::{Cache, Day, Reader, Store, TestDbs, World, byte_of, shown, story};
use crate::store::{BookId, FontId, LibrarySort, UnseenUpdate, UpdateCheck, UserFont, WindowState};

/// `library-v2.db`를 만든 앱의 스키마 판.
const RELEASED: i64 = 2;

/// 시험 DB를 `folder`에 복사한다. 원본을 바로 열면 옆에 `-wal`과 `-shm`이 생긴다.
fn copy_released(folder: &Path) {
    let released =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/db/library-v2.db");
    fs::create_dir(folder).unwrap();
    fs::copy(released, folder.join("library.db")).unwrap();
}

fn open_store(folder: &Path) -> Store {
    Store::open(folder, &Day::parse("2026-12-30").unwrap()).unwrap()
}

/// v0.1.0의 서재를 지금 앱으로 켠 것. 소설 폴더에 같은 글의 파일이 있다.
fn upgraded() -> World {
    let mut world = World::new();
    let data = world.dir.path().join("released");
    copy_released(&data);
    world.reader = Arc::new(Reader::new(TestDbs {
        store: Mutex::new(open_store(&data)),
        cache: Mutex::new(Cache::open(&data, RULES_VERSION).unwrap()),
        gap: Mutex::new(None),
    }));
    // 넣을 때와 같은 차례로 써서 크기와 수정 시각이 같다.
    for name in ["달", "별", "해", "강", "산", "들"] {
        let file = format!("{name}.txt");
        world.write(&file, &story(name, name));
        let path = world.path(&file);
        world.sql(|conn| {
            let changed = conn
                .execute(
                    "UPDATE book_path SET path = ?1, path_key = ?1 WHERE path = 'C:\\novels\\' || ?2",
                    [path.to_str().unwrap(), &file],
                )
                .unwrap();
            assert_eq!(changed, 1, "{file}");
        });
    }
    world
}

fn version(conn: &Connection) -> i64 {
    conn.query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap()
}

fn texts(conn: &Connection, sql: &str) -> Vec<String> {
    let mut statement = conn.prepare(sql).unwrap();
    let rows = statement.query_map([], |row| row.get(0)).unwrap();
    rows.collect::<Result<_, _>>().unwrap()
}

/// `table`의 줄을 `columns`만 읽는다.
fn values(conn: &Connection, table: &str, columns: &[String]) -> Vec<Vec<Value>> {
    let sql = format!("SELECT {} FROM {table}", columns.join(", "));
    let mut statement = conn.prepare(&sql).unwrap();
    let rows = statement
        .query_map([], |row| (0..columns.len()).map(|at| row.get(at)).collect())
        .unwrap();
    rows.collect::<Result<_, _>>().unwrap()
}

#[test]
fn released_library_v2_shows_the_same_shelf_and_settings() {
    let world = upgraded();

    let shelf: Vec<String> = world
        .reader
        .library(LibrarySort::Title)
        .unwrap()
        .items
        .into_iter()
        .map(|item| {
            let percent = |progress: Option<f64>| {
                progress.map_or("새 책".to_owned(), |one| format!("{:.1}%", one * 100.0))
            };
            assert!(!item.missing, "{:?}", item.book);
            match item.work {
                Some(work) => {
                    let volumes: Vec<String> = work
                        .volumes
                        .iter()
                        .map(|one| {
                            format!("{} {}", one.item.title.expose(), percent(one.item.progress))
                        })
                        .collect();
                    format!(
                        "{} [{}] {}번째",
                        work.title.expose(),
                        volumes.join(", "),
                        work.position
                    )
                }
                None => format!(
                    "{} / {} / {}",
                    item.title.expose(),
                    item.author.as_ref().map_or("-", |author| author.expose()),
                    percent(item.progress)
                ),
            }
        })
        .collect();
    assert_eq!(
        shelf,
        [
            "달빛 정류장 / 한여울 / 49.4%",
            "별 / - / 100.0%",
            "연작 [강 16.4%, 산 새 책] 1번째",
            "해 / - / 새 책",
        ],
        "서재에서 뺀 들과 지운 숲은 없다"
    );

    let mut store = world.reader.dbs.store.lock().unwrap();
    let loaded = store.settings().unwrap();
    assert_eq!(loaded.invalid_keys, Vec::<String>::new());
    let settings = serde_json::to_value(loaded.settings).unwrap();
    assert_eq!(settings["reader.mode"], json!("scroll"));
    assert_eq!(settings["typo.size"], json!(22));
    assert_eq!(settings["library.sort"], json!("title"));
    assert_eq!(settings["typo.font"], json!({ "user": 1 }));
    let last = Some(1_700_000_000);
    assert_eq!(store.update_check().unwrap(), UpdateCheck::On { last });
    assert!(!store.take_reader_guide().unwrap(), "안내를 다시 띄운다");
    assert_eq!(
        store.window_state().unwrap(),
        Some(WindowState {
            x: 40,
            y: 30,
            width: 1200.0,
            height: 800.0,
            maximized: false,
        })
    );
}

#[test]
fn released_library_v2_opens_books_where_they_were_left() {
    let world = upgraded();
    let place = |name: &str, needle: &str| byte_of(&story(name, name), needle);

    // 앱은 바이트가 조금 어긋나도 앵커로 자리를 찾으므로, 저장된 값부터 본다.
    let positions = [
        (1, "달", "달 900번째"),
        (2, "별", "별 200번째"),
        (4, "강", "강 300번째"),
        (6, "들", "들 50번째"),
    ]
    .map(|(book, name, needle)| {
        format!(
            "{book} {} {needle} 등불이 천천히 꺼졌다.",
            place(name, needle)
        )
    });
    let sql =
        "SELECT book_id || ' ' || byte || ' ' || anchor FROM reading_position ORDER BY book_id";
    assert_eq!(world.sql(|conn| texts(conn, sql)), positions);

    // 별은 다 읽고 앞으로 돌아간 책, 강은 읽는 방법을 고른 책이다.
    for (book, byte) in [
        (BookId(1), place("달", "달 900번째")),
        (BookId(2), place("별", "별 200번째")),
        (BookId(4), place("강", "강 300번째")),
    ] {
        let (ready, events) = world.open(book);
        assert_eq!((ready.book, shown(&ready)), (book, byte));
        events.finish();
        world.reader.close(ready.session);
    }

    assert_eq!(
        world.marks(BookId(1)),
        [place("달", "달 100번째"), place("달", "달 뒤로 7번째")]
            .map(|byte| i64::try_from(byte).unwrap())
    );
    // 서재에서 뺀 책의 기록도 남는다. 다시 넣으면 잇는다.
    assert_eq!(
        world.marks(BookId(6)),
        [i64::try_from(place("들", "들 40번째")).unwrap()]
    );
}

/// 글꼴 둘을 불러와 하나를 지운 서재다. 고른 글꼴은 위의 시험이 본다.
#[test]
fn released_library_v2_keeps_fonts_and_does_not_reuse_a_removed_number() {
    let world = upgraded();
    let mut store = world.reader.dbs.store.lock().unwrap();

    assert_eq!(
        store.fonts().unwrap(),
        [UserFont {
            id: FontId(1),
            family: "지어낸 바탕".to_owned(),
            file_name: format!("{}.otf", "0123456789abcdef".repeat(4)),
        }]
    );
    let added = store.add_font("지어낸 돋움", "새 글꼴.otf").unwrap();
    assert_eq!(added.id, FontId(3), "지운 2번을 다시 썼다");
}

/// 앱이 화면에 내지 않는 값(해시, 시각, 지운 번호)까지 본다. 새로 생긴 표, 열, 줄은 보지 않는다.
#[test]
fn released_library_v2_loses_no_value() {
    let dir = tempfile::tempdir().unwrap();
    let [before, after] = ["before", "after"].map(|name| dir.path().join(name));
    copy_released(&before);
    copy_released(&after);
    let before = Connection::open(before.join("library.db")).unwrap();
    assert_eq!(version(&before), RELEASED, "시험 DB를 다른 판으로 바꿨다");
    let store = open_store(&after);

    let mut kept = Vec::new();
    for table in texts(
        &before,
        "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
    ) {
        let columns = texts(
            &before,
            &format!("SELECT name FROM pragma_table_info('{table}')"),
        );
        let old = values(&before, &table, &columns);
        let new = values(store.conn(), &table, &columns);
        let lost: Vec<_> = old.iter().filter(|row| !new.contains(row)).collect();
        assert!(lost.is_empty(), "{table} {columns:?}: {lost:?}");
        kept.push(format!("{table} {}", old.len()));
    }

    assert_eq!(
        kept,
        [
            "app_state 3",
            "book 6",
            "book_path 6",
            "bookmark 3",
            "font 1",
            "reading_position 4",
            "setting 5",
            "sqlite_sequence 5",
            "work 1",
        ]
    );
}

/// 올리기 전의 사본이 있어야 v0.1.0으로 되돌릴 수 있다. 올릴 것이 없으면 사본도 만들지 않는다.
#[test]
fn released_library_v2_leaves_a_copy_only_when_upgraded() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("released");
    copy_released(&data);
    let latest = version(open_store(&data).conn());

    let mut copies: Vec<(String, i64, usize)> = fs::read_dir(data.join("backups"))
        .into_iter()
        .flatten()
        .map(|entry| {
            let entry = entry.unwrap();
            let copy = Connection::open(entry.path()).unwrap();
            let positions = texts(&copy, "SELECT anchor FROM reading_position");
            let name = entry.file_name().into_string().unwrap();
            (name, version(&copy), positions.len())
        })
        .collect();
    copies.sort();

    let expected = if latest == RELEASED {
        Vec::new()
    } else {
        vec![
            (
                format!("library-before-v{latest}-2026-12-30.db"),
                RELEASED,
                4,
            ),
            ("library-daily-2026-12-30.db".to_owned(), RELEASED, 4),
        ]
    };
    assert_eq!(copies, expected);
}

/// 새로워진 점을 본 버전을 적지 않던 앱의 서재다. 지금 버전만 보이고, 켜고 닫아도 사용자의 기록은 그대로다(#289).
#[test]
fn released_libraries_show_only_the_current_release_notes_and_keep_every_value() {
    for name in ["library-v1.db", "library-v2.db"] {
        let dir = tempfile::tempdir().unwrap();
        let [before, after] = ["before", "after"].map(|folder| dir.path().join(folder));
        for folder in [&before, &after] {
            let released = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../tests/fixtures/db")
                .join(name);
            fs::create_dir(folder).unwrap();
            fs::copy(released, folder.join("library.db")).unwrap();
        }
        let today = Day::parse("2027-01-03").unwrap();
        let open = || Store::open_in_app(&after, &today, "0.2.0").unwrap();
        let only_current = Some(UnseenUpdate {
            version: "0.2.0".to_owned(),
            since: None,
        });

        assert_eq!(
            open().unseen_update("0.2.0").unwrap(),
            only_current,
            "{name}"
        );
        let mut store = open();
        assert_eq!(
            store.unseen_update("0.2.0").unwrap(),
            only_current,
            "{name}: 닫지 않고 다시 켰다"
        );
        store.record_update_seen("0.2.0").unwrap();
        drop(store);
        let store = open();
        assert_eq!(
            store.unseen_update("0.2.0").unwrap(),
            None,
            "{name}: 닫았다"
        );

        let before = Connection::open(before.join("library.db")).unwrap();
        let mut rows = 0;
        for table in texts(
            &before,
            "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
        ) {
            let columns = texts(
                &before,
                &format!("SELECT name FROM pragma_table_info('{table}')"),
            );
            let old = values(&before, &table, &columns);
            let new = values(store.conn(), &table, &columns);
            let lost: Vec<_> = old.iter().filter(|row| !new.contains(row)).collect();
            assert!(lost.is_empty(), "{name} {table} {columns:?}: {lost:?}");
            if ["book", "setting"].contains(&table.as_str()) {
                assert_eq!(new.len(), old.len(), "{name} {table}");
                assert!(!old.is_empty(), "{name} {table}에 볼 것이 없다");
            }
            rows += old.len();
        }
        assert!(rows > 0, "{name}");
    }
}
