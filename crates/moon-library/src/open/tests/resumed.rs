//! 읽던 책을 열 때 알릴, 앞서 읽은 때(#225).

use super::{World, byte_of, story};
use crate::store::{BookId, LastVisit};

impl World {
    /// 앞서 `opened_at`에 열어 `left_at`에 떠난 것으로 적는다.
    fn visited(&self, book: BookId, opened_at: i64, left_at: i64) {
        self.sql(|conn| {
            let (book, opened) = (book.0, "UPDATE book SET last_opened_at = ?2 WHERE id = ?1");
            conn.execute(opened, [book, opened_at]).unwrap();
            let left = "UPDATE reading_position SET updated_at = ?2 WHERE book_id = ?1";
            conn.execute(left, [book, left_at]).unwrap();
        });
    }

    fn left_at(&self, book: BookId) -> i64 {
        self.sql(|conn| {
            let sql = "SELECT updated_at FROM reading_position WHERE book_id = ?1";
            conn.query_row(sql, [book.0], |row| row.get(0)).unwrap()
        })
    }
}

#[test]
fn opening_tells_when_the_book_was_read_before() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.known("달.txt", &text, byte_of(&text, "달 200번째"));
    world.visited(book, 1_000, 2_000);

    let (ready, _events) = world.open(book);

    assert_eq!(ready.last_opened_at, Some(1_000), "이번에 연 때가 아니다");
    let last = LastVisit {
        left_at: 2_000,
        finished: false,
    };
    assert_eq!(ready.resumed, Some(last));

    world.reader.close(ready.session);
    let (again, _events) = world.open(book);
    assert!(
        again.last_opened_at.is_some_and(|at| at > 1_000),
        "앞에서 연 때다: {:?}",
        again.last_opened_at
    );
}

#[test]
fn finished_book_says_so_when_opened_again() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.known("달.txt", &text, byte_of(&text, "달 200번째"));
    world.visited(book, 1_000, 2_000);
    world.run("UPDATE book SET finished_at = 1500");

    let (ready, _events) = world.open(book);

    assert_eq!(ready.resumed.map(|last| last.finished), Some(true));
}

#[test]
fn new_book_or_a_book_at_its_start_is_not_resumed() {
    let world = World::new();
    let new = world.add("새 책.txt", &story("별", "둘"));
    let (ready, _events) = world.open(new);
    assert_eq!((ready.last_opened_at, ready.resumed), (None, None));

    // 빈 줄로 시작하면 첫 글자는 0이 아니다.
    let text = format!("\n\n{}", story("달", "하나"));
    let at_start = world.known("달.txt", &text, 2);
    world.visited(at_start, 1_000, 2_000);
    let (ready, _events) = world.open(at_start);
    assert_eq!((ready.last_opened_at, ready.resumed), (Some(1_000), None));
}

#[test]
fn leaving_is_written_even_when_no_page_was_turned() {
    let world = World::new();
    let text = story("달", "하나");
    let byte = byte_of(&text, "달 200번째");
    let book = world.known("달.txt", &text, byte);
    let saved = |world: &World| {
        world.sql(|conn| {
            let sql = "SELECT byte FROM reading_position WHERE book_id = ?1";
            conn.query_row(sql, [book.0], |row| row.get::<_, u64>(0))
                .unwrap()
        })
    };

    let (ready, _events) = world.open(book);
    world.visited(book, 1_000, 2_000);
    world.reader.close(ready.session);
    assert!(world.left_at(book) > 2_000, "닫을 때");

    let (_ready, _events) = world.open(book);
    world.visited(book, 1_000, 2_000);
    world.reader.leave_all();
    assert!(world.left_at(book) > 2_000, "앱을 끝낼 때");
    assert_eq!(saved(&world), byte, "읽던 곳은 그대로다");
}

#[test]
fn leaving_an_unconfirmed_book_writes_nothing() {
    let world = World::new();
    let book = world.add("달.txt", &story("달", "하나"));
    let held = world.hold_jobs();
    let (ready, _events) = world.open(book);
    world.visited(book, 1_000, 2_000);

    world.reader.leave_all();
    world.reader.close(ready.session);

    assert_eq!(world.left_at(book), 2_000);
    drop(held);
}
