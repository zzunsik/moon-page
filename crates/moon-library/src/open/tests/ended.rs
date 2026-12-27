//! 다 읽은 책(`docs/architecture.md` 4.4절).

use super::{Identity, OpenError, Pick, Ready, World, byte_of, fresh_with_two_candidates, story};
use crate::open::Target;
use crate::store::{BookId, LibrarySort};

/// 다 읽지 않은 책의 진행률이 넘지 않는 값.
const ALMOST: f64 = 0.99;

impl World {
    /// 책의 마지막 화면이 보인 것처럼 알린다.
    fn see_end(&self, ready: &Ready, finish: bool) -> bool {
        let (last, _) = self.reader.seek(ready.session, Target::End).unwrap();
        self.reader
            .seen_end(ready.session, last.range.end, finish)
            .unwrap()
    }

    fn is_finished(&self, book: BookId) -> bool {
        self.sql(|conn| {
            let sql = "SELECT finished_at IS NOT NULL FROM book WHERE id = ?1";
            conn.query_row(sql, [book.0], |row| row.get(0)).unwrap()
        })
    }

    /// 전에 다 읽은 책. `byte`까지 돌아가 읽었다.
    fn finished(&self, name: &str, text: &str, byte: u64) -> BookId {
        let book = self.known(name, text, byte);
        self.run(&format!(
            "UPDATE book SET finished_at = 6 WHERE id = {}",
            book.0
        ));
        book
    }

    fn progress(&self, book: BookId) -> Option<f64> {
        let items = self.reader.library(LibrarySort::Recent).unwrap().items;
        items
            .into_iter()
            .find(|item| item.book == book)
            .unwrap()
            .progress
    }
}

fn is(progress: Option<f64>, expected: f64) -> bool {
    progress.is_some_and(|progress| (progress - expected).abs() < 1e-9)
}

#[test]
fn only_the_last_text_ends_the_book_and_blank_lines_do_not_count() {
    for blank in ["", "\n\n \n\u{3000}\n\n"] {
        let world = World::new();
        let last = "제2화 끝\n\n마지막 등불이 꺼졌다.\n";
        let text = story("달", "하나") + last + blank;
        let book = world.known("달.txt", &text, 0);
        let (ready, events) = world.open(book);
        events.finish();
        let (first, _) = world.reader.seek(ready.session, Target::Start).unwrap();

        let seen = world.reader.seen_end(ready.session, first.range.end, true);
        assert!(!seen.unwrap());
        world.reader.flush().unwrap();
        assert!(!world.is_finished(book), "뒤에 글이 더 있다");

        assert!(world.see_end(&ready, true));
        world.reader.close(ready.session);
        assert!(world.is_finished(book));
    }
}

#[test]
fn looking_at_the_end_without_finishing_writes_nothing() {
    let world = World::new();
    let book = world.known("달.txt", &story("달", "하나"), 0);
    let (ready, _events) = world.open(book);

    assert!(world.see_end(&ready, false));
    world.reader.close(ready.session);

    assert!(!world.is_finished(book));
}

#[test]
fn finished_book_stays_finished_and_keeps_its_place() {
    let world = World::new();
    let text = story("달", "하나");
    let byte = byte_of(&text, "달 100번째");
    let book = world.known("달.txt", &text, text.len() as u64 - 1);
    assert!(is(world.progress(book), ALMOST), "끝에 가까워도 아직이다");
    let (ready, _events) = world.open(book);
    world.see_end(&ready, true);
    world.reader.close(ready.session);

    world.save_position(book, byte);

    assert!(is(world.progress(book), 1.0));
    let (ready, _events) = world.open(book);
    assert_eq!(super::shown(&ready), byte, "읽던 자리는 그대로다");
}

#[test]
fn finishing_waits_until_the_book_is_confirmed() {
    let world = World::new();
    let book = world.add("달.txt", &story("달", "하나"));
    let held = world.hold_jobs();
    let (ready, events) = world.open(book);
    world.see_end(&ready, true);
    world.reader.flush().unwrap();
    assert!(!world.is_finished(book), "확인하기 전에 썼다");

    drop(held);
    assert_eq!(events.identity(), Identity::Same { book });
    world.reader.flush().unwrap();

    assert!(world.is_finished(book));
}

#[test]
fn finishing_goes_to_the_book_the_file_belongs_to() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    let ready = world.choose(session, Pick::Book(star));
    world.see_end(&ready, true);
    drop(held);
    events.identity();
    world.reader.flush().unwrap();

    assert!(world.is_finished(moon));
    assert!(!world.is_finished(star), "잘못 고른 책이다");
}

#[test]
fn new_edition_is_finished_only_after_its_own_end() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.finished("달.txt", &text, 0);
    world.write("달.txt", &format!("{text}이어진 글이 붙었다.\n"));

    let (ready, events) = world.open(book);
    assert_eq!(events.identity(), Identity::NewEdition { book });
    assert!(!world.is_finished(book));

    world.see_end(&ready, true);
    world.reader.close(ready.session);
    assert!(world.is_finished(book));
}

#[test]
fn changed_file_is_not_finished() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.known("달.txt", &text, 0);
    let (ready, events) = world.open(book);
    events.finish();
    let (last, _) = world.reader.seek(ready.session, Target::End).unwrap();
    world.write("달.txt", &format!("{text}이어진 글이 붙었다.\n"));

    let result = world.reader.seen_end(ready.session, last.range.end, true);

    assert!(matches!(result, Err(OpenError::FileChanged)), "{result:?}");
    world.reader.close(ready.session);
    assert!(!world.is_finished(book));
}

#[test]
fn work_is_finished_with_its_last_volume() {
    let world = World::new();
    let texts = ["하나", "둘", "셋"].map(|tail| story(tail, tail));
    let one = world.finished("1.txt", &texts[0], 0);
    let two = world.known("2.txt", &texts[1], 0);
    world.run("UPDATE book SET last_opened_at = NULL WHERE id = 2; DELETE FROM reading_position WHERE book_id = 2;");
    world.work("연작", &[one, two]);
    let work = || {
        let items = world.reader.library(LibrarySort::Recent).unwrap().items;
        items.into_iter().find_map(|item| item.work).unwrap()
    };
    let sizes = [0, 1].map(|at| texts[at].len() as f64);
    assert!(
        is(work().progress, sizes[0] / (sizes[0] + sizes[1])),
        "앞의 책만 다 읽었다"
    );

    world.run("UPDATE book SET finished_at = 7 WHERE id = 2");
    let shown = work();
    assert_eq!(shown.position, 1, "첫 책을 읽는 중이다");
    assert!(is(shown.progress, 1.0));

    let three = world.add("3.txt", &texts[2]);
    world.run(&format!(
        "UPDATE book SET work_id = 1, work_order = 3 WHERE id = {}",
        three.0
    ));
    assert!(work().progress.unwrap() <= ALMOST, "뒤에 책이 더 있다");
}
