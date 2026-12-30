//! 서재 목록, 고치기, 빼기, 다시 찾기.

use std::fs;
use std::path::Path;
use std::time::SystemTime;

use icu_normalizer::DecomposingNormalizerBorrowed;
use rusqlite::params;

use super::{World, byte_of, dump, shown, story};
use crate::open::{Identity, LibraryItem, LibraryView, OpenError};
use crate::store::path_key::path_key;
use crate::store::{BookId, LibrarySort, StoreError};

impl World {
    fn library(&self, sort: LibrarySort) -> LibraryView {
        self.reader.library(sort).unwrap()
    }

    fn titles(&self, sort: LibrarySort) -> Vec<String> {
        let items = self.library(sort).items;
        items
            .iter()
            .map(|item| item.title.expose().clone())
            .collect()
    }

    fn item(&self, book: BookId) -> LibraryItem {
        let items = self.library(LibrarySort::Recent).items;
        items.into_iter().find(|item| item.book == book).unwrap()
    }

    fn update_meta(
        &self,
        book: BookId,
        title: &str,
        author: Option<&str>,
    ) -> Result<(), StoreError> {
        let mut store = self.reader.dbs.store.lock().unwrap();
        store.update_meta(book, title, author)
    }

    fn remove(&self, book: BookId, delete_history: bool) {
        let mut store = self.reader.dbs.store.lock().unwrap();
        store.remove(book, delete_history).unwrap();
    }

    /// 책의 주 경로의 파일 이름.
    fn primary(&self, book: BookId) -> String {
        let path: String = self.sql(|conn| {
            let sql = "SELECT path FROM book_path WHERE book_id = ?1 AND is_primary = 1";
            conn.query_row(sql, [book.0], |row| row.get(0)).unwrap()
        });
        let name = Path::new(&path).file_name().unwrap();
        name.to_str().unwrap().to_owned()
    }

    /// 앱이 넣은 것처럼 `path_key`를 정규화한다.
    fn normalize_keys(&self) {
        self.sql(|conn| {
            let mut statement = conn.prepare("SELECT id, path FROM book_path").unwrap();
            let rows: Vec<(i64, String)> = statement
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            for (id, path) in rows {
                conn.execute(
                    "UPDATE book_path SET path_key = ?2 WHERE id = ?1",
                    params![id, path_key(&path)],
                )
                .unwrap();
            }
        });
    }

    /// 책의 파일을 옮긴다.
    fn rename(&self, from: &str, to: &str) {
        fs::rename(self.path(from), self.path(to)).unwrap();
    }

    fn dump(&self) -> Vec<Vec<rusqlite::types::Value>> {
        self.sql(dump)
    }

    fn file_state(&self, name: &str) -> (Vec<u8>, SystemTime) {
        let path = self.path(name);
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        (fs::read(path).unwrap(), modified)
    }
}

#[test]
fn library_is_listed_in_three_orders() {
    let world = World::new();
    for (name, added, opened) in [
        ("나무", 10, "20"),
        ("가을", 30, "NULL"),
        ("다리", 20, "40"),
        ("라디오", 40, "NULL"),
        ("숨김", 50, "50"),
    ] {
        let book = world.add(&format!("{name}.txt"), "바람이 불었다.");
        world.run(&format!(
            "UPDATE book SET added_at = {added}, last_opened_at = {opened} WHERE id = {}",
            book.0
        ));
    }
    world.run("UPDATE book SET removed_at = 60 WHERE title = '숨김'");

    assert_eq!(
        world.titles(LibrarySort::Recent),
        ["다리", "나무", "라디오", "가을"],
        "읽은 적 없는 책은 뒤에 온다"
    );
    assert_eq!(
        world.titles(LibrarySort::Title),
        ["가을", "나무", "다리", "라디오"]
    );
    assert_eq!(
        world.titles(LibrarySort::Added),
        ["라디오", "가을", "다리", "나무"]
    );
    for sort in [LibrarySort::Recent, LibrarySort::Title, LibrarySort::Added] {
        let last_read = world.library(sort).last_read.unwrap();
        assert_eq!(last_read.item.title.expose(), "다리", "{sort:?}");
    }
}

#[test]
fn items_carry_progress_and_whether_the_file_is_there() {
    let world = World::new();
    let text = story("달", "하나");
    let half = u64::try_from(text.len()).unwrap() / 2;
    let read = world.known("달.txt", &text, half);
    let fresh = world.add("별.txt", "별이 떴다.");
    let lost = world.known("해.txt", &story("해", "둘"), 10);
    world.write("사본.txt", &text);
    world.add_path(read, "사본.txt", false);
    fs::remove_file(world.path("해.txt")).unwrap();

    assert_eq!(world.library(LibrarySort::Recent).items.len(), 3);
    let item = world.item(read);
    assert!((item.progress.unwrap() - 0.5).abs() < 0.001, "{item:?}");
    assert_eq!((item.last_opened_at, item.missing), (Some(5), false));
    let item = world.item(fresh);
    assert_eq!(
        (item.progress, item.last_opened_at, item.missing),
        (None, None, false)
    );
    assert!(world.item(lost).missing);

    // 주 경로가 없어도 대체 경로가 있으면 열 수 있다.
    fs::remove_file(world.path("달.txt")).unwrap();
    assert!(!world.item(read).missing);
    // 확인하지 않은 경로는 크기가 비어 있다. 지금 파일의 크기를 쓴다.
    world.write("달.txt", &text);
    world.run("UPDATE book_path SET size = NULL, mtime_ns = NULL");
    assert!((world.item(read).progress.unwrap() - 0.5).abs() < 0.001);
}

#[test]
fn continue_card_names_the_chapter_being_read() {
    let world = World::new();
    assert!(world.library(LibrarySort::Recent).last_read.is_none());
    let mut text = String::new();
    for chapter in 1..=12 {
        text.push_str(&format!("제{chapter}화 등대 {chapter}\n\n"));
        for line in 0..200 {
            text.push_str(&format!("{chapter}번째 밤의 {line}번째 파도가 쳤다.\n\n"));
        }
    }
    let book = world.add("달.txt", &text);
    let (_, events) = world.open(book);
    let card = |world: &World| world.library(LibrarySort::Title).last_read.unwrap();
    events.finish();

    world.save_position(book, byte_of(&text, "7번째 밤의 30번째"));
    let chapter = card(&world).chapter.unwrap();
    assert_eq!(chapter.expose(), "제7화 등대 7");

    let mut cache = world.reader.dbs.cache.lock().unwrap();
    *cache = crate::store::Cache::open(&world.dir.path().join("data"), 9999).unwrap();
    drop(cache);
    assert!(card(&world).chapter.is_none(), "색인이 없으면 비운다");
}

/// 고른 책은 마지막으로 읽은 책이 아닐 수 있다. 이어 읽기 카드와 따로 묻는다.
#[test]
fn the_chapter_of_any_book_on_the_shelf_can_be_asked() {
    let world = World::new();
    let novel = |name: &str| -> String {
        (1..=5)
            .map(|chapter| {
                let lines: String = (0..100)
                    .map(|line| format!("{name}의 {chapter}번째 밤, {line}번째 파도가 쳤다.\n\n"))
                    .collect();
                format!("제{chapter}화 {name} {chapter}\n\n{lines}")
            })
            .collect()
    };
    let (moon, star) = (novel("달"), novel("별"));
    let read = [("달.txt", &moon), ("별.txt", &star)].map(|(name, text)| {
        let book = world.add(name, text);
        let (_, events) = world.open(book);
        events.finish();
        book
    });
    world.save_position(read[0], byte_of(&moon, "달의 4번째 밤, 10번째"));
    world.save_position(read[1], byte_of(&star, "별의 2번째 밤, 99번째"));
    let chapter = |book| {
        let chapter = world.reader.book_chapter(book).unwrap();
        chapter.map(|chapter| chapter.expose().clone())
    };
    assert_eq!(chapter(read[0]).as_deref(), Some("제4화 달 4"));
    assert_eq!(chapter(read[1]).as_deref(), Some("제2화 별 2"));

    let fresh = world.add("새 책.txt", &novel("해"));
    assert_eq!(chapter(fresh), None, "읽은 적이 없는 책");
    let unindexed = world.known("색인 없음.txt", &novel("비"), 900);
    assert_eq!(chapter(unindexed), None, "읽었지만 색인이 없는 책");

    world.remove(read[0], false);
    for gone in [read[0], BookId(99)] {
        let error = world.reader.book_chapter(gone);
        assert!(
            matches!(error, Err(OpenError::Store(StoreError::NoSuchBook))),
            "{error:?}"
        );
    }
}

#[test]
fn title_and_author_are_edited_within_the_limit() {
    let world = World::new();
    let book = world.add("달.txt", "달이 떴다.");

    world.update_meta(book, " 달빛 ", Some(" 한여울 ")).unwrap();
    let item = world.item(book);
    assert_eq!(item.title.expose(), "달빛");
    assert_eq!(item.author.unwrap().expose(), "한여울");

    // 문자 수로 센다. 이모지는 UTF-8로 4바이트, UTF-16으로 두 단위다.
    let longest = "🌙".repeat(500);
    world.update_meta(book, &longest, Some("  ")).unwrap();
    let item = world.item(book);
    assert_eq!((item.title.expose(), item.author), (&longest, None));

    let before = world.dump();
    for (book, title, author) in [
        (book, "가".repeat(501), None),
        (book, "가".to_owned(), Some("나".repeat(501))),
    ] {
        let error = world.update_meta(book, &title, author.as_deref());
        assert!(matches!(error, Err(StoreError::InputTooLong)), "{error:?}");
    }
    let empty = world.update_meta(book, " \t", None);
    assert!(matches!(empty, Err(StoreError::EmptyTitle)), "{empty:?}");
    let unknown = world.update_meta(BookId(99), "가", None);
    assert!(
        matches!(unknown, Err(StoreError::NoSuchBook)),
        "{unknown:?}"
    );
    assert_eq!(world.dump(), before, "거절했는데 줄이 바뀌었다");
}

#[test]
fn removing_keeps_or_deletes_the_history_and_never_touches_the_file() {
    let world = World::new();
    let text = story("달", "하나");
    let byte = byte_of(&text, "달 900번째");
    let kept = world.known("달.txt", &text, byte);
    let deleted = world.known("별.txt", &story("별", "둘"), 10);
    let work = world.work("연작", &[kept, deleted]);
    world.run("UPDATE work SET last_book_id = 2");
    for book in [kept, deleted] {
        world.mark(book, 7);
    }
    let files = || [world.file_state("달.txt"), world.file_state("별.txt")];
    let before = files();

    world.remove(kept, false);
    world.remove(deleted, true);

    assert!(world.library(LibrarySort::Recent).items.is_empty());
    assert!(files() == before, "원본이 바뀌었다");
    let count = |table: &str, book: BookId| -> i64 {
        let column = if table == "book" { "id" } else { "book_id" };
        let sql = format!("SELECT count(*) FROM {table} WHERE {column} = ?1");
        world.sql(|conn| conn.query_row(&sql, [book.0], |row| row.get(0)).unwrap())
    };
    for table in ["book", "book_path", "reading_position", "bookmark"] {
        assert_eq!(count(table, kept), 1, "{table}의 기록이 사라졌다");
        assert_eq!(count(table, deleted), 0, "{table}에 기록이 남았다");
    }
    assert_eq!(world.volumes(work).1, None, "지운 책을 가리킨다");

    // 남긴 기록으로 다시 이어 읽는다.
    let copy = world.add("사본.txt", &text);
    let (ready, _events) = world.open(copy);
    assert_eq!((ready.book, shown(&ready)), (kept, byte));
    assert_eq!(world.titles(LibrarySort::Recent), ["달"]);

    let mut store = world.reader.dbs.store.lock().unwrap();
    let again = store.remove(deleted, false);
    assert!(matches!(again, Err(StoreError::NoSuchBook)), "{again:?}");
}

#[test]
fn found_file_opens_at_the_saved_position() {
    let world = World::new();
    let text = story("달", "하나");
    let byte = byte_of(&text, "달 900번째");
    let book = world.known("달.txt", &text, byte);
    world.rename("달.txt", "옮긴 달.txt");
    let before = world.file_state("옮긴 달.txt");
    assert!(world.item(book).missing);

    world
        .reader
        .relocate(book, &world.path("옮긴 달.txt"))
        .unwrap();

    let item = world.item(book);
    assert!(!item.missing);
    assert!(item.progress.is_some());
    let (ready, events) = world.open(book);
    assert_eq!((ready.book, shown(&ready)), (book, byte));
    assert_eq!(events.identity(), Identity::Same { book });
    assert!(world.file_state("옮긴 달.txt") == before, "원본이 바뀌었다");
}

#[test]
fn found_file_with_other_content_is_still_the_chosen_book() {
    let world = World::new();
    let text = story("달", "하나");
    let byte = byte_of(&text, "달 900번째");
    let book = world.known("달.txt", &text, byte);
    fs::remove_file(world.path("달.txt")).unwrap();
    world.write("고친 달.txt", &format!("머리말\n\n{text}"));

    world
        .reader
        .relocate(book, &world.path("고친 달.txt"))
        .unwrap();

    let (ready, events) = world.open(book);
    assert_eq!(ready.book, book, "새 책으로 열었다");
    assert_eq!(events.identity(), Identity::NewEdition { book });
}

#[test]
fn found_file_that_was_only_added_joins_the_chosen_book() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.known("달.txt", &text, 0);
    world.rename("달.txt", "옮긴 달.txt");
    let added = world.add("옮긴 달.txt", &text);
    world.normalize_keys();

    world
        .reader
        .relocate(book, &world.path("옮긴 달.txt"))
        .unwrap();

    assert_eq!(world.titles(LibrarySort::Recent), ["달"]);
    // 화면이 아직 지운 번호를 들고 있어도 열린다.
    let (ready, _events) = world.open(added);
    assert_eq!(ready.book, book);
}

#[test]
fn file_of_a_removed_book_can_be_found() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.known("달.txt", &text, 0);
    let hidden = world.known("별.txt", &story("별", "둘"), 10);
    fs::remove_file(world.path("달.txt")).unwrap();
    world.normalize_keys();
    world.remove(hidden, false);

    world.reader.relocate(book, &world.path("별.txt")).unwrap();

    assert!(!world.item(book).missing);
    let position: i64 = world.sql(|conn| {
        let sql = "SELECT byte FROM reading_position WHERE book_id = ?1";
        conn.query_row(sql, [hidden.0], |row| row.get(0)).unwrap()
    });
    assert_eq!(position, 10, "뺀 책의 남긴 기록이 사라졌다");
}

/// 넣어 두기만 한 책은 파일을 내주면 줄이 없어진다. 작품에 한 권만 남으면 작품도 풀린다.
#[test]
fn file_of_a_removed_volume_can_leave_its_work() {
    for count in [2, 3] {
        let world = World::new();
        let books: Vec<BookId> = (1..=count)
            .map(|at| world.add(&format!("{at}.txt"), &format!("{at}권이다.")))
            .collect();
        let other = world.known("달.txt", &story("달", "하나"), 5);
        world.normalize_keys();
        let created = world
            .reader
            .dbs
            .store
            .lock()
            .unwrap()
            .create_work("연작", &books);
        created.unwrap();
        world.remove(books[1], false);

        world.reader.relocate(other, &world.path("2.txt")).unwrap();

        let works: i64 = world.sql(|conn| {
            let sql = "SELECT count(*) FROM work";
            conn.query_row(sql, [], |row| row.get(0)).unwrap()
        });
        assert_eq!(works, i64::from(count > 2), "{count}권에서 한 권이 빠졌다");
        let first = world.item(books[0]);
        let left = first.work.map(|work| (work.volumes.len(), work.removed));
        assert_eq!(left, (count > 2).then_some((2, 0)));
        assert_eq!(first.hidden_work, None);
    }
}

#[test]
fn unusable_file_changes_nothing() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.known("달.txt", &text, 0);
    let _read = world.known("별.txt", &story("별", "둘"), 10);
    let volume = world.add("해.txt", "해가 떴다.");
    world.work("연작", &[volume]);
    fs::remove_file(world.path("달.txt")).unwrap();
    world.write("빈 파일.txt", "");
    world.write("그림.txt", "\u{1}\0\0\0\u{2}\0가");
    world.normalize_keys();
    let before = world.dump();

    let relocate = |name: &str| world.reader.relocate(book, &world.path(name)).unwrap_err();
    assert!(matches!(relocate("없음.txt"), OpenError::File(_)));
    assert!(matches!(relocate("빈 파일.txt"), OpenError::EmptyFile));
    assert!(matches!(relocate("그림.txt"), OpenError::NotText));
    for name in ["별.txt", "해.txt"] {
        let error = relocate(name);
        assert!(
            matches!(error, OpenError::Store(StoreError::FileInLibrary)),
            "{name}: {error:?}"
        );
    }

    assert_eq!(world.dump(), before);
}

#[test]
fn title_order_ignores_letter_case_and_unicode_form() {
    let world = World::new();
    let sky = DecomposingNormalizerBorrowed::new_nfd()
        .normalize("하늘")
        .into_owned();
    for (number, title) in ["나무", &sky, "banana", "가을", "Cherry", "Apple"]
        .iter()
        .enumerate()
    {
        let book = world.add(&format!("{number}.txt"), "바람이 불었다.");
        world.update_meta(book, title, None).unwrap();
    }

    assert_eq!(
        world.titles(LibrarySort::Title),
        ["Apple", "banana", "Cherry", "가을", "나무", &sky],
        "보이는 제목은 고친 그대로다"
    );
}

#[test]
fn edited_title_is_marked_as_the_users() {
    let world = World::new();
    let book = world.add("달.txt", "달이 떴다.");
    let source = || -> String {
        world.sql(|conn| {
            conn.query_row("SELECT title_source FROM book", [], |row| row.get(0))
                .unwrap()
        })
    };
    assert_eq!(source(), "file_name");

    world.update_meta(book, "달빛", None).unwrap();

    assert_eq!(source(), "user");
}

/// 권한이 없는 폴더처럼 있는지 알 수 없는 파일은 없다고 하지 않는다. 열 때 까닭을 알린다.
#[test]
fn file_that_cannot_be_checked_is_not_missing() {
    let world = World::new();
    let book = world.add("달.txt", "달이 떴다.");
    // 경로에 NUL이 있으면 어느 OS에서나 "없음"이 아닌 오류가 난다.
    let unknown = "달\0.txt";
    let error = fs::metadata(unknown).unwrap_err();
    assert_ne!(error.kind(), std::io::ErrorKind::NotFound);
    world.sql(|conn| {
        conn.execute("UPDATE book_path SET path = ?1", [unknown])
            .unwrap()
    });

    assert!(!world.item(book).missing);
}

#[test]
fn found_file_becomes_the_primary_path() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.known("달.txt", &text, 0);
    // 옛 파일이 남아 있어도 고른 파일로 연다.
    world.write("고른 달.txt", &text);

    world
        .reader
        .relocate(book, &world.path("고른 달.txt"))
        .unwrap();

    assert_eq!(world.primary(book), "고른 달.txt");
}

#[test]
fn removed_book_that_gives_up_its_file_keeps_another_as_primary() {
    let world = World::new();
    let book = world.known("달.txt", &story("달", "하나"), 0);
    let text = story("별", "둘");
    let hidden = world.known("별.txt", &text, 10);
    world.write("별 사본.txt", &text);
    world.add_path(hidden, "별 사본.txt", false);
    world.normalize_keys();
    world.remove(hidden, false);

    world.reader.relocate(book, &world.path("별.txt")).unwrap();

    assert_eq!(world.primary(book), "별.txt");
    assert_eq!(world.primary(hidden), "별 사본.txt");
}
