//! 끝까지 읽은 책(#221). 이름 뒤의 `row_`는 이슈의 "입력 → 기대 결과" 표의 줄이다.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use moon_text::chapter::RULES_VERSION;
use serde_json::json;

use super::{
    Cache, Day, Direction, Events, Identity, OpenError, Opened, Reader, Ready, STUCK, Store,
    TestDbs, World, byte_of, fresh_with_two_candidates, shown, story,
};
use crate::open::{LibraryItem, Target};
use crate::store::{BookId, LibrarySort, WorkId};

impl World {
    fn shelf_item(&self, book: BookId) -> LibraryItem {
        let items = self.reader.library(LibrarySort::Recent).unwrap().items;
        items
            .into_iter()
            .flat_map(|item| match item.work {
                Some(work) => work.volumes.into_iter().map(|each| each.item).collect(),
                None => vec![item],
            })
            .find(|item| item.book == book)
            .unwrap()
    }

    fn shown_progress(&self, book: BookId) -> Option<f64> {
        self.shelf_item(book).progress
    }

    /// 서재에 "다 읽음"으로 보인다. 아니면 진행률이 0.99를 넘지 않는지도 본다.
    fn shown_finished(&self, book: BookId) -> bool {
        done(self.shown_progress(book))
    }

    fn work_progress(&self) -> (usize, Option<f64>) {
        let items = self.reader.library(LibrarySort::Recent).unwrap().items;
        let work = items.into_iter().find_map(|item| item.work).unwrap();
        (work.position, work.progress)
    }

    /// 책의 마지막 조각이 끝나는 바이트.
    fn end_of(&self, ready: &Ready) -> u64 {
        let (last, _) = self.reader.seek(ready.session, Target::End).unwrap();
        last.range.end
    }

    /// 화면에 마지막 글이 보인 것처럼 알린다. `finish`가 거짓이면 건너뛰어 온 화면이다.
    fn see_the_end(&self, ready: &Ready, finish: bool) -> bool {
        let end = self.end_of(ready);
        self.reader.seen_end(ready.session, end, finish).unwrap()
    }

    /// 열어서 끝까지 읽고 닫는다.
    fn read_through(&self, book: BookId) {
        let (ready, events) = self.open(book);
        events.finish();
        assert!(self.see_the_end(&ready, true));
        self.reader.close(ready.session);
    }

    fn known_story(&self, name: &str) -> (BookId, String) {
        let text = story(name, name);
        (self.known(&format!("{name}.txt"), &text, 0), text)
    }

    fn leave_library(&self, book: BookId, delete_history: bool) {
        let mut store = self.reader.dbs.store.lock().unwrap();
        store.remove(book, delete_history).unwrap();
    }

    fn bind(&self, books: &[BookId]) -> WorkId {
        let mut store = self.reader.dbs.store.lock().unwrap();
        store.create_work("연작", books).unwrap()
    }
}

/// 서재의 값이 1이면 다 읽은 것이고, 아니면 0.99를 넘지 않는다.
fn done(progress: Option<f64>) -> bool {
    let Some(progress) = progress else {
        return false;
    };
    let done = progress >= 1.0;
    assert!(done || progress <= 0.99, "반올림하면 100%다: {progress}");
    done
}

#[test]
fn position_near_the_end_is_not_finished_row_5() {
    let world = World::new();
    let (book, text) = world.known_story("달");
    let last = byte_of(&text, "달 뒤로 39번째");
    assert!(
        last as f64 / text.len() as f64 > 0.995,
        "99.5%를 넘어야 한다"
    );
    world.save_position(book, last);

    let progress = world.shown_progress(book).unwrap();

    assert!((0.98..=0.99).contains(&progress), "{progress}");
}

#[test]
fn seeing_the_last_text_finishes_the_book_and_keeps_the_place_rows_1_and_9() {
    let world = World::new();
    let (book, text) = world.known_story("달");
    let byte = byte_of(&text, "달 뒤로 30번째");
    world.save_position(book, byte);
    let (ready, _events) = world.open(book);
    assert!(!world.shown_finished(book), "읽기 전");

    assert!(world.see_the_end(&ready, true));
    world.reader.close(ready.session);

    assert_eq!(world.shown_progress(book), Some(1.0));
    let (ready, _events) = world.open(book);
    assert_eq!((ready.book, shown(&ready)), (book, byte), "여는 자리");
}

#[test]
fn going_back_after_finishing_keeps_it_finished_row_8() {
    let world = World::new();
    let (book, text) = world.known_story("달");
    world.read_through(book);

    let (ready, _events) = world.open(book);
    let byte = byte_of(&text, "달 100번째");
    let (segment, place) = world
        .reader
        .seek(ready.session, Target::Byte(byte))
        .unwrap();
    let start = segment.range.start;
    world
        .reader
        .save_position(ready.session, start, place)
        .unwrap();
    world.reader.close(ready.session);

    assert_eq!(world.shown_progress(book), Some(1.0));
    let (ready, _events) = world.open(book);
    assert_eq!(shown(&ready), byte, "여는 자리는 돌아간 곳이다");
}

#[test]
fn asking_without_finishing_does_not_mark_the_book_row_7a() {
    let world = World::new();
    let (book, _) = world.known_story("달");
    let (ready, _events) = world.open(book);

    assert!(world.see_the_end(&ready, false), "마지막 글인지는 답한다");
    world.reader.flush().unwrap();
    assert!(!world.shown_finished(book));
    world.reader.close(ready.session);

    assert!(!world.shown_finished(book), "닫은 뒤");
}

#[test]
fn asking_without_finishing_does_not_undo_a_finish() {
    let world = World::new();
    let (book, _) = world.known_story("달");
    world.read_through(book);
    let (ready, _events) = world.open(book);
    assert!(world.see_the_end(&ready, false));
    world.reader.close(ready.session);
    assert!(world.shown_finished(book));
}

#[test]
fn finish_is_written_when_quitting_and_after_a_while_row_10() {
    let world = World::new();
    let (moon, _) = world.known_story("달");
    let (star, _) = world.known_story("별");

    let (ready, _events) = world.open(moon);
    assert!(world.see_the_end(&ready, true));
    world.reader.flush().unwrap();
    assert!(world.shown_finished(moon), "앱을 닫을 때");

    // 아무것도 닫지 않아도 곧 쓴다. 강제로 끝나도 남는다.
    let (ready, _events) = world.open(star);
    assert!(world.see_the_end(&ready, true));
    let started = Instant::now();
    while !world.shown_finished(star) {
        assert!(started.elapsed() < STUCK, "다 읽은 것을 쓰지 않았다");
        thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn finish_waits_until_the_book_is_confirmed_row_10() {
    let world = World::new();
    let book = world.add("달.txt", &story("달", "하나"));
    let held = world.hold_jobs();
    let (ready, events) = world.open(book);
    assert!(world.see_the_end(&ready, true));
    world.reader.flush().unwrap();
    assert!(!world.shown_finished(book), "확인하기 전에 썼다");

    drop(held);
    assert_eq!(events.identity(), Identity::Same { book });
    world.reader.flush().unwrap();

    assert!(world.shown_finished(book));
}

/// 확인하기 전에 끝까지 읽고 닫은 책을 그 세션에 이어 다시 연다. 다시 연 뒤에는 끝을 알리지 않는다.
#[test]
fn finish_continues_when_the_unconfirmed_session_is_reopened_row_10() {
    let world = World::new();
    let book = world.add("달.txt", &story("달", "하나"));
    let held = world.hold_jobs();
    let (first, _events) = world.open(book);
    assert!(world.see_the_end(&first, true));
    world.reader.close(first.session);

    let reopen = |last: &Ready| {
        let (sender, received) = mpsc::channel();
        let opened = world
            .reader
            .reopen(&world.jobs, book, last.session, move |event| {
                let _ = sender.send(event);
            });
        match opened.unwrap() {
            Opened::Ready(ready) => (*ready, Events(received)),
            Opened::Choose { .. } => panic!("후보를 물었다"),
        }
    };
    let (second, _events) = reopen(&first);
    world.reader.close(second.session);
    let (third, events) = reopen(&second);
    assert!(!world.shown_finished(book), "확인하기 전에 썼다");

    drop(held);
    assert_eq!(events.identity(), Identity::Same { book });
    world.reader.close(third.session);
    assert!(world.shown_finished(book));
}

#[test]
fn reading_to_the_end_again_keeps_the_first_time() {
    let world = World::new();
    let (book, _) = world.known_story("달");
    let finished_at = || -> Option<i64> {
        world.sql(|conn| {
            let sql = "SELECT finished_at FROM book WHERE id = ?1";
            conn.query_row(sql, [book.0], |row| row.get(0)).unwrap()
        })
    };
    world.read_through(book);
    assert!(finished_at().is_some());
    world.run("UPDATE book SET finished_at = 6");

    world.read_through(book);

    assert_eq!(finished_at(), Some(6));
}

#[test]
fn finish_of_an_unconfirmed_book_is_dropped_like_its_position_row_10() {
    let world = World::new();
    let book = world.add("달.txt", &story("달", "하나"));
    let held = world.hold_jobs();
    let (ready, _events) = world.open(book);
    assert!(world.see_the_end(&ready, true));
    world.reader.close(ready.session);
    drop(held);
    super::finish_jobs(&world.jobs);

    assert!(!world.shown_finished(book));
}

/// 후보에서 잘못 고른 책에는 적지 않는다.
#[test]
fn finish_goes_to_the_real_book_not_the_wrong_choice() {
    let (world, [_, star, fresh]) = fresh_with_two_candidates();
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    let ready = world.choose(session, super::Pick::Book(star));
    assert!(world.see_the_end(&ready, true));
    world.reader.flush().unwrap();
    drop(held);
    events.finish();
    world.reader.close(ready.session);

    assert!(!world.shown_finished(star));
}

#[test]
fn failed_write_of_a_finish_is_tried_again() {
    let world = World::new();
    let (book, _) = world.known_story("달");
    let (ready, _events) = world.open(book);
    world.run(
        "CREATE TRIGGER fail BEFORE UPDATE ON book
         BEGIN SELECT RAISE(ABORT, '시험용'); END;",
    );
    assert!(world.see_the_end(&ready, true));
    assert!(matches!(world.reader.flush(), Err(OpenError::Store(_))));
    world.run("DROP TRIGGER fail;");
    assert!(!world.shown_finished(book));

    world.reader.flush().unwrap();

    assert!(world.shown_finished(book));
}

#[test]
fn blank_lines_after_the_last_text_do_not_count_row_13() {
    for blank in ["\n", "\r\n", " \n\t\n", "　\n"] {
        let world = World::new();
        let text = format!(
            "제1화 달\n\n달이 떴다.\n\n마지막 글이다.\n{}",
            blank.repeat(60_000)
        );
        let book = world.known("달.txt", &text, 0);
        let (ready, events) = world.open(book);
        events.finish();
        // 뒤의 빈 줄이 길면 마지막 문단이 다음 조각에 온다.
        let mut segment = ready.segment.clone();
        while !segment
            .paragraphs
            .iter()
            .any(|one| one.text == "마지막 글이다.")
        {
            let end = segment.range.end;
            let next = world.reader.segment(ready.session, end, Direction::Next);
            segment = next.unwrap().expect("마지막 글이 없다");
        }
        let end = segment.range.end;

        let seen = world.reader.seen_end(ready.session, end, true).unwrap();
        world.reader.close(ready.session);

        assert!(seen, "{blank:?}");
        assert!(world.shown_finished(book), "{blank:?}");
    }
}

#[test]
fn text_left_after_the_segment_means_not_finished_row_14() {
    let world = World::new();
    let blank = "\n".repeat(60_000);
    let text = format!("제1화 달\n\n달이 떴다.\n\n제2화 별\n\n별이 떴다.\n{blank}끝.\n");
    let book = world.known("달.txt", &text, 0);
    let (ready, events) = world.open(book);
    events.finish();
    let mut segment = ready.segment.clone();
    let mut answers = Vec::new();
    loop {
        let end = segment.range.end;
        answers.push(world.reader.seen_end(ready.session, end, true).unwrap());
        let next = world.reader.segment(ready.session, end, Direction::Next);
        let Some(next) = next.unwrap() else { break };
        if !answers.contains(&true) {
            world.reader.flush().unwrap();
            assert!(!world.shown_finished(book), "{end}까지 읽었다");
        }
        segment = next;
    }

    assert!(answers.len() >= 2, "조각이 하나뿐이면 볼 것이 없다");
    let (last, before) = answers.split_last().unwrap();
    assert!(*last, "{answers:?}");
    assert!(!before.contains(&true), "{answers:?}");
    world.reader.close(ready.session);
    assert!(world.shown_finished(book));
}

/// 처음 열어 장을 모를 때 받은 조각의 끝으로도 답이 맞다.
#[test]
fn end_is_known_before_the_index_is_built() {
    let world = World::new();
    let long = world.known("달.txt", &story("달", "하나").repeat(3), 0);
    let short = world.known(
        "별.txt",
        "제1화 별\n\n별이 떴다.\n\n제2화 해\n\n해가 떴다.\n",
        0,
    );
    let _held = world.hold_jobs();

    let (ready, _events) = world.open(long);
    let end = ready.segment.range.end;
    assert!(!world.reader.seen_end(ready.session, end, true).unwrap());
    let (ready, _events) = world.open(short);
    let end = ready.segment.range.end;
    assert!(world.reader.seen_end(ready.session, end, true).unwrap());
}

#[test]
fn work_is_finished_with_its_last_file_rows_16_to_18() {
    let world = World::new();
    let books = ["가", "나", "다"].map(|name| world.known_story(name).0);
    let [one, two, three] = books;
    let work = world.bind(&books);

    world.read_through(one);
    assert!(world.shown_finished(one));
    let (position, progress) = world.work_progress();
    assert_eq!(position, 1);
    assert!(!done(progress), "마지막이 아닌 파일만 읽었다");
    assert!(!world.shown_finished(two));

    world.read_through(three);
    assert_eq!(world.work_progress(), (3, Some(1.0)));
    let (_ready, _events) = world.open(one);
    assert_eq!(world.work_progress(), (1, Some(1.0)), "첫 파일로 돌아갔다");

    let four = world.known_story("라").0;
    let mut store = world.reader.dbs.store.lock().unwrap();
    store.add_to_work(work, &[four]).unwrap();
    drop(store);
    assert!(!done(world.work_progress().1), "뒤에 새 파일이 붙었다");
    assert!(world.shown_finished(one) && world.shown_finished(three));
}

#[test]
fn changing_how_the_text_is_read_keeps_it_finished_row_21() {
    let world = World::new();
    let (book, _) = world.known_story("달");
    world.read_through(book);

    let (ready, events) = world.open(book);
    events.finish();
    let session = ready.session;
    world
        .reader
        .set_unwrap(&world.jobs, session, false)
        .unwrap();
    world
        .reader
        .set_encoding(&world.jobs, session, "EUC-KR")
        .unwrap();
    world.reader.close(session);

    assert!(world.shown_finished(book));
}

#[test]
fn end_of_a_file_changed_while_reading_is_not_recorded_row_22() {
    let world = World::new();
    let (book, text) = world.known_story("달");
    let (ready, events) = world.open(book);
    events.finish();
    let end = world.end_of(&ready);
    world.write("달.txt", &format!("{text}이어진 글이 붙었다.\n"));

    let seen = world.reader.seen_end(ready.session, end, true);
    let _ = world.reader.flush();
    world.reader.close(ready.session);

    assert!(matches!(seen, Err(OpenError::FileChanged)), "{seen:?}");
    assert!(!world.shown_finished(book));
}

#[test]
fn new_edition_starts_unfinished_row_23() {
    let world = World::new();
    let (book, text) = world.known_story("달");
    world.read_through(book);
    world.write("달.txt", &format!("{text}이어진 글이 붙었다.\n"));

    let (ready, events) = world.open(book);
    assert_eq!(events.identity(), Identity::NewEdition { book });
    assert!(!world.shown_finished(book), "새 판에는 읽지 않은 글이 있다");

    assert!(world.see_the_end(&ready, true));
    world.reader.close(ready.session);
    assert!(world.shown_finished(book), "새 판도 끝까지 읽었다");
}

/// 새 판인지 확인되기 전에 새 판의 끝을 봤으면, 앞 판의 것만 지운다.
#[test]
fn end_of_a_new_edition_seen_before_it_is_confirmed_counts_row_23() {
    let world = World::new();
    let (book, text) = world.known_story("달");
    world.read_through(book);
    world.write("달.txt", &format!("{text}이어진 글이 붙었다.\n"));
    let held = world.hold_jobs();
    let (ready, events) = world.open(book);
    assert!(world.see_the_end(&ready, true));
    drop(held);
    assert_eq!(events.identity(), Identity::NewEdition { book });
    world.reader.close(ready.session);

    assert!(world.shown_finished(book));
}

#[test]
fn file_saved_again_with_the_same_text_stays_finished() {
    let world = World::new();
    let (book, text) = world.known_story("달");
    world.read_through(book);
    world.write("달.txt", &text);

    let (_ready, events) = world.open(book);

    assert_eq!(events.identity(), Identity::Same { book });
    assert!(world.shown_finished(book));
}

/// 읽기 기록을 지웠으면 같은 파일이 새 책이고, 남겼으면 다 읽은 책이다.
#[test]
fn removed_book_comes_back_with_or_without_its_finish_rows_24_and_25() {
    for (delete_history, finished) in [(true, false), (false, true)] {
        let world = World::new();
        let (book, text) = world.known_story("달");
        world.read_through(book);
        world.leave_library(book, delete_history);

        let again = world.add("사본.txt", &text);
        if delete_history {
            let item = world.shelf_item(again);
            assert_eq!((item.progress, item.last_opened_at), (None, None), "새 책");
        }
        let (ready, events) = world.open(again);
        events.finish();

        assert_eq!(world.shown_finished(ready.book), finished);
    }
}

#[test]
fn copy_of_a_finished_book_joins_it_as_finished() {
    let world = World::new();
    let (book, text) = world.known_story("달");
    world.read_through(book);
    let copy = world.add("사본.txt", &text);

    let (ready, events) = world.open(copy);
    events.finish();

    assert_eq!(ready.book, book);
    assert!(world.shown_finished(book));
}

#[test]
fn candidates_tell_which_books_are_finished_row_20() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    world.read_through(star);
    let (opened, _events) = world.try_open(fresh);
    let Ok(Opened::Choose { candidates, .. }) = opened else {
        panic!("묻지 않았다");
    };

    let finished = |book| {
        candidates
            .iter()
            .find(|one| one.book == book)
            .unwrap()
            .finished
    };
    assert_eq!((finished(moon), finished(star)), (false, true));
}

/// 0.1.0의 첫 스키마(0001)로 앱이 만든 지어낸 서재. 책의 글은 `story`가 다시 짓고, 경로는 시험이 바꾼다.
fn released_db() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/db/library-v1.db")
}

/// 0.1.0의 서재를 지금 앱으로 켠 것. 소설 폴더에 같은 글의 파일이 있다.
fn upgraded() -> (World, [BookId; 4]) {
    let mut world = World::new();
    let data = world.dir.path().join("released");
    fs::create_dir(&data).unwrap();
    fs::copy(released_db(), data.join("library.db")).unwrap();
    let dbs = TestDbs {
        store: Mutex::new(Store::open(&data, &Day::parse("2026-12-28").unwrap()).unwrap()),
        cache: Mutex::new(Cache::open(&data, RULES_VERSION).unwrap()),
        gap: Mutex::new(None),
    };
    world.reader = Arc::new(Reader::new(dbs));
    // 넣을 때와 같은 차례로 써서 크기와 수정 시각이 같다.
    for name in ["달", "별", "해", "강"] {
        let file = format!("{name}.txt");
        world.write(&file, &story(name, name));
        let path = world.path(&file);
        world.sql(|conn| {
            conn.execute(
                "UPDATE book_path SET path = ?1, path_key = ?1 WHERE path_key LIKE '%' || ?2",
                [path.to_str().unwrap(), &file],
            )
            .unwrap();
        });
    }
    (world, [1, 2, 3, 4].map(BookId))
}

fn rows(world: &World, sql: &str) -> Vec<String> {
    world.sql(|conn| {
        let mut statement = conn.prepare(sql).unwrap();
        let rows = statement.query_map([], |row| row.get(0)).unwrap();
        rows.collect::<Result<_, _>>().unwrap()
    })
}

#[test]
fn released_library_keeps_every_record_row_26() {
    let (world, [moon, star, sun, river]) = upgraded();

    let last = byte_of(&story("달", "달"), "달 뒤로 39번째");
    let middle = byte_of(&story("별", "별"), "별 900번째");
    assert_eq!(
        rows(
            &world,
            "SELECT book_id || ' ' || byte || ' ' || anchor FROM reading_position ORDER BY book_id"
        ),
        [
            format!("1 {last} 달 뒤로 39번째"),
            format!("2 {middle} 별 900번째"),
            "4 10 강".to_owned(),
        ]
    );
    assert_eq!(
        rows(
            &world,
            "SELECT book_id || ' ' || byte || ' ' || snippet FROM bookmark ORDER BY id"
        ),
        ["1 7 달빛", "2 20 별빛", "4 30 강물"]
    );
    assert_eq!(
        rows(
            &world,
            "SELECT book.title || ' ' || coalesce(author, '-') || ' ' || title_source || ' '
                 || coalesce(work.title || work_order, '-') || ' ' || (removed_at IS NOT NULL)
             FROM book LEFT JOIN work ON work.id = work_id ORDER BY book.id"
        ),
        [
            "달빛 정류장 한여울 user - 0",
            "별 - file_name 연작1 0",
            "해 - file_name 연작2 0",
            "강 - file_name - 1",
        ]
    );
    let loaded = world.reader.dbs.store.lock().unwrap().settings().unwrap();
    let settings = serde_json::to_value(loaded.settings).unwrap();
    assert_eq!(settings["typo.size"], json!(22));
    assert_eq!(settings["reader.mode"], json!("scroll"));

    for book in [moon, star, sun] {
        assert!(!world.shown_finished(book), "{book:?}");
    }
    let progress = world.shown_progress(moon).unwrap();
    assert!((0.98..=0.99).contains(&progress), "{progress}");
    assert_eq!(world.shown_progress(sun), None);
    assert!(
        rows(&world, "SELECT title FROM book WHERE id = 4") == ["강"],
        "{river:?}"
    );

    // 읽던 자리에서 열린다.
    let (ready, events) = world.open(star);
    assert_eq!((ready.book, shown(&ready)), (star, middle));
    events.finish();
}

#[test]
fn released_library_leaves_a_copy_of_the_old_schema_row_26() {
    let (world, _) = upgraded();
    let backups = world.dir.path().join("released/backups");
    let mut versions: Vec<(String, i64, i64)> = fs::read_dir(backups)
        .into_iter()
        .flatten()
        .map(|entry| {
            let entry = entry.unwrap();
            let copy = rusqlite::Connection::open(entry.path()).unwrap();
            let number = |sql: &str| copy.query_row(sql, [], |row| row.get(0)).unwrap();
            let name = entry.file_name().into_string().unwrap();
            (
                name,
                number("PRAGMA user_version"),
                number("SELECT count(*) FROM reading_position"),
            )
        })
        .collect();
    versions.sort();

    let names: Vec<&str> = versions.iter().map(|(name, ..)| name.as_str()).collect();
    assert!(
        names
            .iter()
            .any(|name| name.starts_with("library-before-v")),
        "올리기 전 사본이 없다: {names:?}"
    );
    for (name, version, positions) in &versions {
        assert_eq!((*version, *positions), (1, 3), "{name}");
    }
}

/// 마지막 쪽에서 닫은 책은 한 번 열면 다 읽은 책이 된다.
#[test]
fn released_book_left_on_its_last_page_is_finished_once_opened_row_26() {
    let (world, [moon, ..]) = upgraded();
    let last = byte_of(&story("달", "달"), "달 뒤로 39번째");
    let (ready, events): (Ready, Events) = world.open(moon);
    assert_eq!((ready.book, shown(&ready)), (moon, last));
    events.finish();

    let end = ready.segment.range.end;
    assert!(world.reader.seen_end(ready.session, end, true).unwrap());
    world.reader.close(ready.session);

    assert!(world.shown_finished(moon));
    let (ready, _events) = world.open(moon);
    assert_eq!(shown(&ready), last, "여는 자리는 그대로다");
}
