//! 읽던 위치 저장과 옮겨 가기(`docs/architecture.md` 4.4절).

use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use moon_text::chapter::{RULES_VERSION, TocKind};
use moon_text::segment::{Place, Segment};

use super::{
    Databases, Direction, Event, Events, Identity, OpenError, Opened, Pick, Reader, Ready, STUCK,
    SessionId, TestDbs, World, byte_of, fresh_with_two_candidates, shown, story,
};
use crate::open::Target;
use crate::store::{BookId, Cache, Day, Store, StoreError};

/// `needle`이 있는 자리.
fn place_in(segment: &Segment, needle: &str) -> Place {
    segment
        .paragraphs
        .iter()
        .enumerate()
        .find_map(|(paragraph, one)| {
            let at = one.text.find(needle)?;
            let unit = one.text[..at].encode_utf16().count();
            Some(Place { paragraph, unit })
        })
        .expect("조각에 없는 글이다")
}

impl World {
    /// 화면이 `needle`까지 넘긴 것처럼 알린다.
    fn turn_to(&self, ready: &Ready, needle: &str) {
        let place = place_in(&ready.segment, needle);
        self.reader
            .save_position(ready.session, ready.segment.range.start, place)
            .unwrap();
    }

    fn saved(&self, book: BookId) -> (u64, String) {
        self.sql(|conn| {
            let sql = "SELECT byte, anchor FROM reading_position WHERE book_id = ?1";
            conn.query_row(sql, [book.0], |row| Ok((row.get(0)?, row.get(1)?)))
                .unwrap()
        })
    }

    /// 닫거나 끝내지 않고 기다리기만 한다.
    fn wait_until_saved(&self, book: BookId, byte: u64) {
        let started = Instant::now();
        while self.saved(book).0 != byte {
            assert!(started.elapsed() < STUCK, "위치를 쓰지 않았다");
            thread::sleep(Duration::from_millis(10));
        }
    }
}

/// 한 번 끝까지 확인한 책.
fn known_book(world: &World) -> (BookId, String) {
    let text = story("달", "하나");
    (world.known("달.txt", &text, 0), text)
}

/// 지금 강제로 끝났을 때 디스크에 남는 파일을 복사해 새로 켠다.
fn restart_after_a_kill(data_dir: &Path, copy: &Path) -> Arc<Reader<TestDbs>> {
    for name in ["library.db", "library.db-wal"] {
        fs::copy(data_dir.join(name), copy.join(name)).unwrap();
    }
    let today = Day::parse("2026-12-23").unwrap();
    Arc::new(Reader::new(TestDbs {
        store: Mutex::new(Store::open(copy, &today).unwrap()),
        cache: Mutex::new(Cache::open(copy, RULES_VERSION).unwrap()),
        gap: Mutex::new(None),
    }))
}

#[test]
fn killed_app_opens_at_the_last_saved_position() {
    let world = World::new();
    let (book, text) = known_book(&world);
    let (ready, _events) = world.open(book);
    world.turn_to(&ready, "달 100번째");
    world.turn_to(&ready, "200번째 등불이");
    let byte = byte_of(&text, "200번째 등불이");
    world.wait_until_saved(book, byte);

    let copy = tempfile::tempdir().unwrap();
    let reader = restart_after_a_kill(&world.dir.path().join("data"), copy.path());
    let Opened::Ready(ready) = reader.open(&world.jobs, book, |_| {}).unwrap() else {
        panic!("후보를 물었다");
    };

    assert_eq!((ready.book, shown(&ready)), (book, byte));
    assert_eq!(
        world.saved(book).1.chars().take(11).collect::<String>(),
        "200번째 등불이 천",
        "앵커 글은 그 자리부터다"
    );
}

#[test]
fn closing_or_quitting_writes_without_waiting() {
    let world = World::new();
    let (book, text) = known_book(&world);
    let (ready, _events) = world.open(book);

    world.turn_to(&ready, "달 100번째");
    world.reader.flush().unwrap();
    assert_eq!(world.saved(book).0, byte_of(&text, "달 100번째"), "끝낼 때");

    world.turn_to(&ready, "달 200번째");
    world.reader.close(ready.session);
    assert_eq!(world.saved(book).0, byte_of(&text, "달 200번째"), "닫을 때");
}

#[test]
fn failed_write_is_tried_again() {
    let world = World::new();
    let (book, text) = known_book(&world);
    let (ready, _events) = world.open(book);
    world.run(
        "CREATE TRIGGER fail BEFORE UPDATE ON reading_position
         BEGIN SELECT RAISE(ABORT, '시험용'); END;",
    );
    world.turn_to(&ready, "달 100번째");
    assert!(matches!(world.reader.flush(), Err(OpenError::Store(_))));
    world.run("DROP TRIGGER fail;");

    world.reader.flush().unwrap();

    assert_eq!(world.saved(book).0, byte_of(&text, "달 100번째"));
}

#[test]
fn position_waits_until_the_book_is_confirmed() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.add("달.txt", &text);
    let held = world.hold_jobs();
    let (ready, events) = world.open(book);
    world.turn_to(&ready, "달 100번째");
    world.reader.flush().unwrap();
    assert_eq!(world.saved(book).0, 0, "확인하기 전에 썼다");

    drop(held);
    assert_eq!(events.identity(), Identity::Same { book });

    assert_eq!(world.saved(book).0, byte_of(&text, "달 100번째"));
}

/// 앞이 같은 책 `별`(위치 9)을 `새것`의 책으로 잘못 고르고 넘긴다.
fn read_on_with_a_wrong_choice(world: &World, star: BookId, fresh: BookId) -> (Ready, Events) {
    let (session, _, events) = world.open_choosing(fresh);
    let ready = world.choose(session, Pick::Book(star));
    world.turn_to(&ready, "달 100번째");
    (ready, events)
}

#[test]
fn wrong_choice_closed_before_the_hash_keeps_the_position() {
    let (world, [_, star, fresh]) = fresh_with_two_candidates();
    let held = world.hold_jobs();
    let (ready, _events) = read_on_with_a_wrong_choice(&world, star, fresh);
    world.reader.flush().unwrap();
    world.reader.close(ready.session);
    drop(held);

    assert_eq!(world.saved(star).0, 9);
    let (ready, _events) = world.open_insisting_on(star);
    assert_eq!((ready.book, shown(&ready)), (star, 8), "9는 글자 중간이다");
}

impl World {
    /// 후보를 물으면 `book`을 고른다.
    fn open_insisting_on(&self, book: BookId) -> (Ready, Events) {
        let (opened, events) = self.try_open(book);
        match opened.unwrap() {
            Opened::Ready(ready) => (*ready, events),
            Opened::Choose { session, .. } => (self.choose(session, Pick::Book(book)), events),
        }
    }
}

#[test]
fn merging_keeps_the_position_of_the_real_book() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    let held = world.hold_jobs();
    let (ready, events) = read_on_with_a_wrong_choice(&world, star, fresh);
    drop(held);
    let merged = Identity::Merged {
        book: moon,
        saved_byte: 5,
    };
    assert_eq!(events.identity(), merged);
    world.reader.flush().unwrap();
    assert_eq!((world.saved(star).0, world.saved(moon).0), (9, 5));

    // 알린 뒤에 넘긴 것은 진짜 책의 위치다.
    world.turn_to(&ready, "달 200번째");
    world.reader.flush().unwrap();

    let byte = byte_of(&story("달", "하나"), "달 200번째");
    assert_eq!((world.saved(star).0, world.saved(moon).0), (9, byte));
}

#[test]
fn merging_into_a_book_without_a_position_writes_where_the_reader_is() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    world.run(&format!(
        "DELETE FROM reading_position WHERE book_id = {}",
        moon.0
    ));
    let held = world.hold_jobs();
    let (_ready, events) = read_on_with_a_wrong_choice(&world, star, fresh);
    drop(held);

    let byte = byte_of(&story("달", "하나"), "달 100번째");
    let merged = Identity::Merged {
        book: moon,
        saved_byte: byte,
    };
    assert_eq!(events.identity(), merged);
    assert_eq!((world.saved(star).0, world.saved(moon).0), (9, byte));
}

/// 같은 파일을 A는 `별`로, B는 `달`로 골랐다.
#[test]
fn two_sessions_with_different_choices_do_not_mix_positions() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    let held = world.hold_jobs();
    let (a, a_events) = read_on_with_a_wrong_choice(&world, star, fresh);
    let (session, _, b_events) = world.open_choosing(star);
    let b = world.choose(session, Pick::Book(moon));
    world.turn_to(&a, "달 150번째");
    drop(held);

    assert_eq!(a_events.identity(), Identity::Same { book: moon });
    assert_eq!(b_events.identity(), Identity::Same { book: moon });
    world.reader.close(a.session);
    assert_eq!(
        (world.saved(star).0, world.saved(moon).0),
        (9, 5),
        "A가 다른 책으로 알고 읽은 위치는 버린다"
    );
    world.turn_to(&b, "달 200번째");
    world.reader.close(b.session);

    let byte = byte_of(&story("달", "하나"), "달 200번째");
    assert_eq!((world.saved(star).0, world.saved(moon).0), (9, byte));
}

#[test]
fn position_in_a_segment_sent_long_ago_is_still_saved() {
    let world = World::new();
    let text = story("달", "하나").repeat(3);
    let book = world.known("달.txt", &text, 0);
    let (ready, events) = world.open(book);
    events.finish();
    for _ in 0..20 {
        let from = ready.segment.range.end;
        let next = world.reader.segment(ready.session, from, Direction::Next);
        assert!(next.unwrap().is_some());
    }

    world.turn_to(&ready, "달 10번째");
    world.reader.close(ready.session);

    assert_eq!(world.saved(book).0, byte_of(&text, "달 10번째"));
}

/// 상한보다 긴 문단 하나를 나눈 조각들. 띄어쓰기로만 나뉜다.
fn split_paragraph() -> String {
    let words: String = (0..12_000).map(|at| format!("{at}번째등불 ")).collect();
    format!("제1화 긴 밤\n\n{words}\n\n제2화 끝\n\n아침이 왔다.\n")
}

#[test]
fn position_in_a_split_paragraph_sent_long_ago_is_still_saved() {
    let world = World::new();
    let text = split_paragraph();
    let book = world.known("달.txt", &text, 0);
    let (ready, events) = world.open(book);
    events.finish();
    let next = |from| {
        let segment = world.reader.segment(ready.session, from, Direction::Next);
        segment.unwrap().unwrap()
    };
    let mut back = next(ready.segment.range.end);
    while !back.continued {
        back = next(back.range.end);
    }
    for _ in 0..20 {
        next(0);
    }

    let place = Place {
        paragraph: 0,
        unit: 30,
    };
    let byte = back.byte_at(place).unwrap();
    let saved = world
        .reader
        .save_position(ready.session, back.range.start, place);

    assert!(saved.is_ok(), "{saved:?}");
    world.reader.close(ready.session);
    assert_eq!(world.saved(book).0, byte);
}

/// 색인 전에 받은 조각은 여러 장에 걸친다. 색인이 끝난 뒤 다시 읽으면 장 하나라 뒤쪽 자리가 없다.
#[test]
fn segment_on_the_screen_is_remembered_while_others_are_sent() {
    let world = World::new();
    let text = "제1화 짧은 밤\n\n바람이 불었다.\n\n제2화 긴 밤\n\n비가 왔다.\n";
    let book = world.add("달.txt", text);
    let held = world.hold_jobs();
    let (ready, events) = world.open(book);
    drop(held);
    events.finish();

    for _ in 0..20 {
        world.turn_to(&ready, "비가");
        let sent = world.reader.segment(ready.session, 0, Direction::Next);
        assert_eq!(sent.unwrap().unwrap().chapter, Some(0));
    }
    world.reader.close(ready.session);

    assert_eq!(world.saved(book).0, byte_of(text, "비가"));
}

impl Events {
    /// 뒤 작업이 실패할 때까지 온 알림 가운데 위치를 저장하지 않는다는 것의 수.
    fn not_saved_until_failure(&self) -> usize {
        let mut count = 0;
        loop {
            match self.0.recv_timeout(STUCK).expect("뒤 작업이 끝나지 않았다") {
                Event::PositionNotSaved => count += 1,
                Event::JobFailed(_) => return count,
                _ => {}
            }
        }
    }
}

#[test]
fn failed_hash_tells_that_the_position_is_not_saved() {
    let world = World::new();
    let book = world.add("달.txt", &story("달", "하나"));
    world.run(
        "CREATE TRIGGER fail BEFORE UPDATE OF file_id ON book
         BEGIN SELECT RAISE(ABORT, '시험용'); END;",
    );
    let (ready, events) = world.open(book);

    assert_eq!(events.not_saved_until_failure(), 1);

    world.turn_to(&ready, "달 100번째");
    world.reader.close(ready.session);
    assert_eq!(world.saved(book).0, 0);
}

impl World {
    /// 닫은 세션을 이어 다시 연다.
    fn reopen(&self, book: BookId, last: SessionId) -> (Opened, Events) {
        let (sender, received) = mpsc::channel();
        let opened = self.reader.reopen(&self.jobs, book, last, move |event| {
            let _ = sender.send(event);
        });
        (opened.unwrap(), Events(received))
    }

    fn reopen_ready(&self, book: BookId, last: SessionId) -> (Ready, Events) {
        match self.reopen(book, last) {
            (Opened::Ready(ready), events) => (*ready, events),
            (Opened::Choose { .. }, _) => panic!("후보를 물었다"),
        }
    }
}

/// 전체 해시의 결과를 쓰지 못하게 한다.
const FAIL_TO_IDENTIFY: &str = "CREATE TRIGGER fail BEFORE UPDATE OF file_id ON book
     BEGIN SELECT RAISE(ABORT, '시험용'); END;";

#[test]
fn reopening_an_unconfirmed_book_continues_and_writes_only_after_confirming() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.add("달.txt", &text);
    world.run(FAIL_TO_IDENTIFY);
    let (ready, events) = world.open(book);
    assert_eq!(events.not_saved_until_failure(), 1);
    world.turn_to(&ready, "달 100번째");
    world.reader.close(ready.session);

    // 두 번 이어서 실패해도, 넘기지 않아도 자리를 잃지 않는다.
    let byte = byte_of(&text, "달 100번째");
    let (again, events) = world.reopen_ready(book, ready.session);
    assert_eq!((again.book, shown(&again)), (book, byte));
    assert_eq!(events.not_saved_until_failure(), 1);
    world.reader.flush().unwrap();
    world.reader.close(again.session);
    assert_eq!(world.saved(book).0, 0, "확인하기 전에 썼다");

    world.run("DROP TRIGGER fail;");
    let (last, events) = world.reopen_ready(book, again.session);
    assert_eq!(shown(&last), byte);
    assert_eq!(events.identity(), Identity::Same { book });
    assert_eq!(world.saved(book).0, byte);
}

#[test]
fn reopening_a_changed_file_starts_at_the_saved_position() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.add("달.txt", &text);
    let held = world.hold_jobs();
    let (ready, _events) = world.open(book);
    world.turn_to(&ready, "달 100번째");
    world.reader.close(ready.session);
    // 앞 64KB와 크기가 같아도 다른 내용이다.
    world.write("달.txt", &story("달", "두울"));

    let (again, events) = world.reopen_ready(book, ready.session);
    assert_eq!(shown(&again), 0);
    drop(held);
    events.finish();
    assert_eq!(world.saved(again.book).0, 0);
}

#[test]
fn only_reopening_that_session_continues_where_it_was() {
    let world = World::new();
    let book = world.add("달.txt", &story("달", "하나"));
    let _held = world.hold_jobs();
    let (ready, _events) = world.open(book);
    world.turn_to(&ready, "달 100번째");
    world.reader.close(ready.session);

    let (other, _events) = world.open(book);
    assert_eq!(shown(&other), 0, "서재에서 다시 열었다");
    world.reader.close(other.session);
    let (other, _events) = world.reopen_ready(book, other.session);
    assert_eq!(shown(&other), 0, "그 세션에서는 넘기지 않았다");
}

#[test]
fn reopening_after_a_choice_continues_only_in_the_same_book() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    let _held = world.hold_jobs();
    let (ready, _events) = read_on_with_a_wrong_choice(&world, star, fresh);
    world.reader.close(ready.session);
    let byte = byte_of(&story("달", "하나"), "달 100번째");

    let reopen = || match world.reopen(star, ready.session) {
        (Opened::Choose { session, .. }, _) => session,
        (Opened::Ready(ready), _) => panic!("묻지 않고 {:?}를 열었다", ready.book),
    };
    let same = world.choose(reopen(), Pick::Book(star));
    assert_eq!((same.book, shown(&same)), (star, byte));
    let session = reopen();
    let other = world.choose(session, Pick::Book(moon));
    assert_eq!((other.book, shown(&other)), (moon, 4), "5는 글자 중간이다");
    assert_eq!((world.saved(star).0, world.saved(moon).0), (9, 5));
}

#[test]
fn place_that_was_never_shown_is_rejected() {
    let world = World::new();
    let (book, _) = known_book(&world);
    let (ready, events) = world.open(book);
    events.finish();
    let save = |segment, paragraph, unit| {
        world
            .reader
            .save_position(ready.session, segment, Place { paragraph, unit })
    };

    for (segment, paragraph, unit) in [(0, 99_999, 0), (0, 0, 9_999), (1, 0, 0)] {
        let result = save(segment, paragraph, unit);
        assert!(matches!(result, Err(OpenError::NoSuchPlace)), "{result:?}");
    }
    world.reader.close(ready.session);
    assert!(matches!(save(0, 0, 0), Err(OpenError::NoSuchSession)));
    assert_eq!(world.saved(book).0, 0);
}

fn text_at((segment, place): &(Segment, Place)) -> String {
    let units = segment.paragraphs[place.paragraph].text.encode_utf16();
    let rest: Vec<u16> = units.skip(place.unit).collect();
    String::from_utf16(&rest).unwrap()
}

#[test]
fn seek_finds_chapters_bytes_and_both_ends() {
    let world = World::new();
    let text = [story("달", "하나"), story("별", "둘")].concat();
    let book = world.add("달.txt", &text);
    let held = world.hold_jobs();
    let (ready, events) = world.open(book);
    let seek = |to| world.reader.seek(ready.session, to);

    let early = seek(Target::Chapter(1));
    assert!(matches!(early, Err(OpenError::IndexPending)), "{early:?}");
    let byte = byte_of(&text, "별 300번째");
    assert!(text_at(&seek(Target::Byte(byte)).unwrap()).starts_with("별 300번째"));
    drop(held);
    events.finish();

    assert_eq!(text_at(&seek(Target::Chapter(1)).unwrap()), "제1화 별");
    assert_eq!(text_at(&seek(Target::Start).unwrap()), "제1화 달");
    let (last, place) = seek(Target::End).unwrap();
    assert_eq!(last.range.end, text.len() as u64);
    assert_eq!(place.paragraph, last.paragraphs.len() - 1);
    let none = seek(Target::Chapter(2));
    assert!(matches!(none, Err(OpenError::NoSuchPlace)), "{none:?}");

    // 옮겨 간 조각의 자리도 저장된다.
    let (segment, place) = seek(Target::Byte(byte)).unwrap();
    world
        .reader
        .save_position(ready.session, segment.range.start, place)
        .unwrap();
    world.reader.close(ready.session);
    assert_eq!(world.saved(book).0, byte);
}

#[test]
fn seek_reports_a_changed_file() {
    let world = World::new();
    let (book, text) = known_book(&world);
    let (ready, events) = world.open(book);
    events.finish();
    world.write("달.txt", &format!("{text}덧붙인 줄\n"));

    let result = world.reader.seek(ready.session, Target::Start);

    assert!(matches!(result, Err(OpenError::FileChanged)), "{result:?}");
    assert!(events.finish().file_changed);
}

/// 저장소를 쓰는 동안 세션의 책이 바뀌면 다른 책에 쓰게 된다.
#[test]
fn deleted_book_is_not_written() {
    let world = World::new();
    let (book, _) = known_book(&world);
    let (ready, _events) = world.open(book);
    world.turn_to(&ready, "달 100번째");
    world.run(&format!("DELETE FROM book WHERE id = {}", book.0));

    world.reader.flush().unwrap();

    let left: Result<i64, StoreError> = world.reader.dbs.with_store(|store| {
        let count = "SELECT count(*) FROM reading_position";
        Ok(store.conn().query_row(count, [], |row| row.get(0))?)
    });
    assert_eq!(left.unwrap(), 0);
}

#[test]
fn chapters_can_be_reached_only_after_the_index_is_ready() {
    let world = World::new();
    let text = format!("{}제2화 별\n\n별이 떴다.\n", story("달", "하나"));
    let book = world.add("달.txt", &text);
    let held = world.hold_jobs();
    let (ready, events) = world.open(book);
    let seek = |to| world.reader.seek(ready.session, to);

    assert!(matches!(
        seek(Target::Chapter(1)),
        Err(OpenError::IndexPending)
    ));
    assert_eq!(world.reader.toc(ready.session).unwrap(), None);
    assert!(seek(Target::End).is_ok(), "장이 아닌 곳은 색인 전에도 간다");

    drop(held);
    assert_eq!(events.finish().index, Some(TocKind::Chapters));

    let second = byte_of(&text, "제2화");
    let toc = world.reader.toc(ready.session).unwrap().unwrap();
    let starts: Vec<u64> = toc.entries.iter().map(|entry| entry.offset).collect();
    assert_eq!(starts, [0, second]);
    let (segment, place) = seek(Target::Chapter(1)).unwrap();
    assert_eq!(segment.byte_at(place), Some(second));
}

#[test]
fn opening_and_saving_tell_the_byte_of_the_place() {
    let world = World::new();
    let text = story("달", "하나");
    let byte = byte_of(&text, "달 900번째");
    let book = world.known("달.txt", &text, byte);

    let (ready, _events) = world.open(book);

    assert_eq!((ready.byte, ready.size), (byte, text.len() as u64));
    let needle = "901번째 등불";
    let place = place_in(&ready.segment, needle);
    let saved = world
        .reader
        .save_position(ready.session, ready.segment.range.start, place);
    assert_eq!(saved.unwrap(), byte_of(&text, needle));
}
