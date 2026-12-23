//! 작품 묶기, 순서 바꾸기, 풀기, 다음 파일(LIB-11).

use std::fs;

use icu_normalizer::DecomposingNormalizerBorrowed;
use moon_text::segment::{Place, Segment};

use super::{World, byte_of, dump, story};
use crate::open::{HiddenWork, Identity, LibraryItem, NextFile, OpenError, SessionId, WorkItem};
use crate::redact::Redacted;
use crate::store::{BookId, LibrarySort, StoreError, WorkId};

fn name(text: &str) -> Redacted<String> {
    Redacted::new(text.to_owned())
}

/// 작품에 든 책의 번호. 차례대로다.
fn books_of(work: &WorkItem) -> Vec<BookId> {
    work.volumes.iter().map(|volume| volume.item.book).collect()
}

impl World {
    fn group(&self, title: &str, books: &[BookId]) -> Result<WorkId, StoreError> {
        self.reader
            .dbs
            .store
            .lock()
            .unwrap()
            .create_work(title, books)
    }

    fn reorder(&self, work: WorkId, books: &[BookId]) -> Result<(), StoreError> {
        self.reader
            .dbs
            .store
            .lock()
            .unwrap()
            .reorder_work(work, books)
    }

    fn add_volumes(&self, work: WorkId, books: &[BookId]) -> Result<(), StoreError> {
        self.reader
            .dbs
            .store
            .lock()
            .unwrap()
            .add_to_work(work, books)
    }

    fn dissolve(&self, work: WorkId) -> Result<(), StoreError> {
        self.reader.dbs.store.lock().unwrap().dissolve_work(work)
    }

    fn drop_from_library(&self, book: BookId, delete_history: bool) {
        let mut store = self.reader.dbs.store.lock().unwrap();
        store.remove(book, delete_history).unwrap();
    }

    fn entries(&self, sort: LibrarySort) -> Vec<LibraryItem> {
        self.reader.library(sort).unwrap().items
    }

    /// 서재에 한 칸으로 보이는 작품.
    fn shown_work(&self) -> WorkItem {
        let works = self.entries(LibrarySort::Recent);
        let mut works = works.into_iter().filter_map(|item| item.work);
        let work = works.next().unwrap();
        assert_eq!(works.next(), None, "작품이 둘 이상 보인다");
        work
    }

    /// 칸에 보이는 제목. 작품이면 권수를 붙인다.
    fn shown_titles(&self, sort: LibrarySort) -> Vec<String> {
        let items = self.entries(sort);
        items
            .iter()
            .map(|item| match &item.work {
                Some(work) => format!("{} {}권", work.title.expose(), work.volumes.len()),
                None => item.title.expose().clone(),
            })
            .collect()
    }

    /// 작품에 관한 것을 뺀 모든 값.
    fn without_works(&self) -> Vec<String> {
        self.sql(|conn| {
            let mut statement = conn
                .prepare(
                    "SELECT book.id || title || title_source || coalesce(author, '-')
                         || coalesce(last_opened_at, '-') || coalesce(removed_at, '-')
                         || coalesce(byte, '-')
                         || (SELECT group_concat(path || is_primary) FROM book_path
                             WHERE book_id = book.id)
                         || coalesce((SELECT group_concat(byte) FROM bookmark
                                      WHERE book_id = book.id), '-')
                     FROM book LEFT JOIN reading_position ON book_id = book.id ORDER BY book.id",
                )
                .unwrap();
            let rows = statement.query_map([], |row| row.get(0)).unwrap();
            rows.collect::<Result<_, _>>().unwrap()
        })
    }

    fn work_count(&self) -> i64 {
        self.sql(|conn| {
            let sql = "SELECT count(*) FROM work";
            conn.query_row(sql, [], |row| row.get(0)).unwrap()
        })
    }
}

#[test]
fn first_order_is_the_natural_order_of_file_names() {
    let split = DecomposingNormalizerBorrowed::new_nfd()
        .normalize("등대 3권.txt")
        .into_owned();
    let huge = format!("등대 {}권.txt", "9".repeat(30));
    let names = ["등대 10권.txt", &huge, &split, "등대 2권.txt"];
    let world = World::new();
    let books = names.map(|name| world.add(name, "등대가 섰다."));
    // 제목은 순서에 쓰지 않는다.
    world.run("UPDATE book SET title = '가' WHERE id = 1");

    let work = world.group("등대", &books).unwrap();

    let shown = world.shown_work();
    assert_eq!((shown.work, shown.title.expose().as_str()), (work, "등대"));
    assert_eq!(books_of(&shown), [books[3], books[2], books[0], books[1]]);
    assert_eq!(shown.volumes[0].file_name, name("등대 2권"));
    assert_eq!(shown.volumes[0].size, Some("등대가 섰다.".len() as u64));
}

#[test]
fn files_with_the_same_name_are_ordered_by_folder() {
    let world = World::new();
    for folder in ["1부", "2부"] {
        fs::create_dir(world.path(folder)).unwrap();
    }
    let second = world.add("2부/1.txt", "둘째");
    let first = world.add("1부/1.txt", "첫째");

    world.group("연작", &[second, first]).unwrap();

    assert_eq!(books_of(&world.shown_work()), [first, second]);
}

#[test]
fn grouping_ordering_and_dissolving_keep_the_books_as_they_were() {
    let world = World::new();
    let text = story("달", "하나");
    let first = world.known("1.txt", &text, byte_of(&text, "달 900번째"));
    let second = world.known("2.txt", &story("별", "둘"), 10);
    let third = world.add("3.txt", "해가 떴다.");
    world.mark(first, 7);
    world.run("UPDATE book SET title = '고친 제목', title_source = 'user' WHERE id = 1");
    let before = world.without_works();
    let files = || ["1.txt", "2.txt", "3.txt"].map(|name| fs::read(world.path(name)).unwrap());
    let contents = files();

    let work = world.group("  연작 ", &[third, first, second]).unwrap();
    assert_eq!(world.without_works(), before, "묶기");
    assert_eq!(world.shown_work().title, name("연작"));
    world.reorder(work, &[third, first, second]).unwrap();
    assert_eq!(books_of(&world.shown_work()), [third, first, second]);
    assert_eq!(world.without_works(), before, "순서 바꾸기");
    world.dissolve(work).unwrap();

    assert_eq!(world.without_works(), before, "풀기");
    assert_eq!(world.work_count(), 0);
    assert_eq!(world.entries(LibrarySort::Recent).len(), 3);
    assert_eq!(files(), contents, "원본이 바뀌었다");
}

#[test]
fn unusable_requests_change_nothing() {
    let world = World::new();
    let [one, two, other, hidden] =
        ["1", "2", "3", "4"].map(|name| world.add(&format!("{name}.txt"), "바람이 불었다."));
    world.drop_from_library(hidden, false);
    let work = world.group("연작", &[one, two]).unwrap();
    let before = world.sql(dump);

    for books in [vec![], vec![other], vec![one, one]] {
        let error = world.group("새 작품", &books);
        assert!(
            matches!(error, Err(StoreError::InvalidVolumes)),
            "{books:?}"
        );
    }
    for book in [hidden, BookId(99)] {
        let error = world.group("새 작품", &[other, book]);
        assert!(matches!(error, Err(StoreError::NoSuchBook)), "{book:?}");
        let error = world.add_volumes(work, &[book]);
        assert!(matches!(error, Err(StoreError::NoSuchBook)), "{book:?}");
    }
    let empty = world.group(" ", &[one, two]);
    assert!(matches!(empty, Err(StoreError::EmptyTitle)));
    let long = world.group(&"가".repeat(501), &[one, two]);
    assert!(matches!(long, Err(StoreError::InputTooLong)));
    for books in [
        vec![],
        vec![one],
        vec![one, one],
        vec![one, two, other],
        vec![one, other],
    ] {
        let error = world.reorder(work, &books);
        assert!(
            matches!(error, Err(StoreError::InvalidVolumes)),
            "{books:?}"
        );
    }
    for books in [vec![], vec![one], vec![other, other]] {
        let error = world.add_volumes(work, &books);
        assert!(
            matches!(error, Err(StoreError::InvalidVolumes)),
            "{books:?}"
        );
    }
    for error in [
        world.reorder(WorkId(99), &[one, two]),
        world.add_volumes(WorkId(99), &[other]),
        world.dissolve(WorkId(99)),
    ] {
        assert!(matches!(error, Err(StoreError::NoSuchWork)), "{error:?}");
    }

    assert_eq!(world.sql(dump), before);
}

#[test]
fn added_files_go_to_the_end_in_natural_order() {
    let world = World::new();
    let [one, two, nine, ten] =
        ["1", "2", "9", "10"].map(|name| world.add(&format!("{name}.txt"), "바람이 불었다."));
    let work = world.group("연작", &[two, ten]).unwrap();

    world.add_volumes(work, &[nine, one]).unwrap();

    assert_eq!(books_of(&world.shown_work()), [two, ten, one, nine]);
}

#[test]
fn moving_a_volume_dissolves_a_work_left_with_one() {
    let world = World::new();
    let [one, two, three, other] =
        ["1", "2", "3", "4"].map(|name| world.add(&format!("{name}.txt"), "바람이 불었다."));
    let old = world.group("옛 작품", &[one, two, three]).unwrap();
    world.run(&format!("UPDATE work SET last_book_id = {}", three.0));

    let new = world.group("새 작품", &[three, other]).unwrap();
    assert_eq!(world.volumes(old), (vec!["1".into(), "2".into()], None));
    assert_eq!(world.volumes(new).0, ["3", "4"]);

    world.add_volumes(new, &[two]).unwrap();
    let work = world.shown_work();
    assert_eq!((work.work, books_of(&work)), (new, vec![three, other, two]));
    assert_eq!(world.work_count(), 1, "한 권만 남은 작품");
    assert_eq!(world.shown_titles(LibrarySort::Title), ["1", "새 작품 3권"]);

    // 작품을 통째로 옮겨도 된다.
    let all = world.group("모두", &[one, two, three, other]).unwrap();
    assert_eq!(world.shown_work().work, all);
    assert_eq!(world.work_count(), 1, "빈 작품");
}

#[test]
fn deleting_the_history_of_a_volume_can_dissolve_the_work() {
    let world = World::new();
    let [one, two, three] =
        ["1", "2", "3"].map(|name| world.add(&format!("{name}.txt"), "바람이 불었다."));
    let work = world.group("연작", &[one, two, three]).unwrap();

    world.drop_from_library(two, true);
    assert_eq!(books_of(&world.shown_work()), [one, three]);
    assert_eq!(world.shown_work().work, work);

    world.drop_from_library(one, true);
    assert_eq!(world.work_count(), 0);
    assert_eq!(world.shown_titles(LibrarySort::Recent), ["3"]);
}

#[test]
fn removed_volume_with_history_returns_to_its_seat() {
    let world = World::new();
    let [one, two, three] =
        ["1", "2", "3"].map(|name| world.add(&format!("{name}.txt"), "바람이 불었다."));
    let work = world.group("연작", &[one, two, three]).unwrap();
    world.drop_from_library(two, false);
    assert_eq!(books_of(&world.shown_work()), [one, three]);

    // 보이는 책만 옮기고, 뺀 책은 두 번째 자리를 지킨다.
    world.reorder(work, &[three, one]).unwrap();
    world.drop_from_library(three, false);
    let left = world.entries(LibrarySort::Recent);
    assert_eq!(
        (left.len(), &left[0].work),
        (1, &None),
        "한 권이면 보통 책이다"
    );

    world.run("UPDATE book SET removed_at = NULL");
    assert_eq!(books_of(&world.shown_work()), [three, two, one]);
}

#[test]
fn library_tells_which_works_have_removed_volumes() {
    let world = World::new();
    let [one, two, three] =
        ["1", "2", "3"].map(|name| world.add(&format!("{name}.txt"), "바람이 불었다."));
    let alone = world.add("혼자.txt", "별이 졌다.");
    world.group("연작", &[one, two, three]).unwrap();
    assert_eq!(world.shown_work().removed, 0);
    world.drop_from_library(two, false);
    assert_eq!(world.shown_work().removed, 1);

    world.drop_from_library(three, false);
    let hidden = |book: BookId| {
        let items = world.entries(LibrarySort::Recent);
        let item = items.into_iter().find(|item| item.book == book).unwrap();
        assert_eq!(item.work, None);
        item.hidden_work
    };
    let expected = |removed| {
        let title = name("연작");
        Some(HiddenWork { title, removed })
    };
    assert_eq!(hidden(one), expected(2));
    assert_eq!(hidden(alone), None, "작품에 들지 않은 책");
    world.drop_from_library(three, true);
    assert_eq!(hidden(one), expected(1));
    world.drop_from_library(two, true);
    assert_eq!(hidden(one), None, "풀린 작품");
}

#[test]
fn merging_a_volume_dissolves_a_work_left_with_one() {
    for same_work in [false, true] {
        let world = World::new();
        let text = story("달", "하나");
        let known = world.known("달.txt", &text, 5);
        let copy = world.add("사본.txt", &text);
        let other = world.add("별.txt", "별이 졌다.");
        if same_work {
            world.group("연작", &[known, copy]).unwrap();
        } else {
            world.group("있던 작품", &[known, other]).unwrap();
            let rest = world.add("해.txt", "해가 떴다.");
            world.group("빠질 작품", &[copy, rest]).unwrap();
        }

        let (ready, events) = world.open(copy);

        assert_eq!(ready.book, known);
        let left = events.finish().left_work;
        if same_work {
            assert_eq!(left, None);
            assert_eq!(world.work_count(), 0);
        } else {
            assert_eq!(left.unwrap().work_title, name("빠질 작품"));
            assert_eq!(world.shown_work().title, name("있던 작품"));
            assert_eq!(world.work_count(), 1);
        }
    }
}

#[test]
fn copy_that_takes_the_seat_keeps_the_work() {
    let world = World::new();
    let text = story("달", "하나");
    let known = world.known("달.txt", &text, 5);
    let copy = world.add("1.txt", &text);
    let second = world.add("2.txt", "별이 졌다.");
    let work = world.group("연작", &[copy, second]).unwrap();

    let (_ready, events) = world.open(copy);

    assert_eq!(events.finish().left_work, None);
    let shown = world.shown_work();
    assert_eq!((shown.work, books_of(&shown)), (work, vec![known, second]));
}

#[test]
fn library_continues_the_last_read_volume() {
    let world = World::new();
    let texts = ["하나", "둘", "셋"].map(|tail| story(tail, tail));
    let [one, two, three] = [0, 1, 2].map(|at| world.add(&format!("{}.txt", at + 1), &texts[at]));
    let other = world.known("달.txt", &story("달", "넷"), 9);
    world.group("연작", &[one, two, three]).unwrap();
    let unread = world.shown_work();
    assert_eq!((unread.position, unread.progress), (1, None));

    let (_ready, events) = world.open(two);
    events.identity();
    let byte = byte_of(&texts[1], "둘 900번째");
    world.save_position(two, byte);

    let view = world.reader.library(LibrarySort::Recent).unwrap();
    let card = view.last_read.unwrap();
    assert_eq!(card.chapter, Some(name("제1화 둘")));
    assert_eq!(card.item, view.items[0]);
    assert_eq!(card.item.book, two);
    let work = card.item.work.unwrap();
    assert_eq!(work.position, 2);
    let sizes = texts.each_ref().map(|text| text.len() as f64);
    let expected = (sizes[0] + byte as f64) / sizes.iter().sum::<f64>();
    assert!((work.progress.unwrap() - expected).abs() < 1e-9);
    assert_eq!(view.items[1].book, other);

    // 마지막으로 읽은 책을 지우면 남은 책의 처음으로 돌아간다.
    world.drop_from_library(two, true);
    let work = world.shown_work();
    assert_eq!((books_of(&work), work.position), (vec![one, three], 1));
}

#[test]
fn grouping_read_books_continues_the_latest_one() {
    let world = World::new();
    let one = world.known("1.txt", &story("달", "하나"), 5);
    let two = world.known("2.txt", &story("별", "둘"), 5);
    let three = world.add("3.txt", "해가 떴다.");
    world.run("UPDATE book SET last_opened_at = 9 WHERE id = 2");

    world.group("연작", &[one, two, three]).unwrap();

    let item = &world.entries(LibrarySort::Recent)[0];
    assert_eq!((item.book, item.work.as_ref().unwrap().position), (two, 2));
}

/// 시계를 뒤로 돌렸으면 전에 읽은 책의 시각이 더 늦다.
#[test]
fn last_opened_volume_wins_over_a_later_clock() {
    let world = World::new();
    let one = world.known("1.txt", &story("달", "하나"), 5);
    let two = world.known("2.txt", &story("별", "둘"), 5);
    world.group("연작", &[one, two]).unwrap();
    world.run("UPDATE book SET last_opened_at = 99999999999999 WHERE id = 1");

    let (_ready, _events) = world.open(two);

    assert_eq!(world.shown_work().position, 2);
}

#[test]
fn work_takes_one_place_in_every_order() {
    let world = World::new();
    let [z, a, m, n] =
        ["하", "가", "마", "나"].map(|title| world.add(&format!("{title}.txt"), "바람이 불었다."));
    world.run("UPDATE book SET added_at = id");
    world.group("바람", &[z, a]).unwrap();
    assert_eq!(
        world.shown_titles(LibrarySort::Title),
        ["나", "마", "바람 2권"]
    );
    assert_eq!(
        world.shown_titles(LibrarySort::Added),
        ["나", "마", "바람 2권"]
    );

    world.run(&format!(
        "UPDATE book SET last_opened_at = 5 WHERE id = {}",
        m.0
    ));
    world.run(&format!(
        "UPDATE book SET last_opened_at = 6 WHERE id = {}",
        a.0
    ));
    assert_eq!(
        world.shown_titles(LibrarySort::Recent),
        ["바람 2권", "마", "나"]
    );
    let _ = n;
}

#[test]
fn next_file_follows_the_order_and_skips_removed_books() {
    let world = World::new();
    let [one, two, three] =
        ["1", "2", "3"].map(|name| world.add(&format!("{name}.txt"), &format!("{name}권이다.")));
    let alone = world.add("혼자.txt", "바람이 불었다.");
    let work = world.group("연작", &[one, two, three]).unwrap();
    let next = |book: BookId| {
        let (ready, _events) = world.open(book);
        world.reader.next_file(ready.session).unwrap()
    };
    let expected = |finished: &str, book: BookId, file_name: &str, missing: bool| {
        Some(NextFile {
            finished: name(finished),
            book,
            file_name: name(file_name),
            missing,
        })
    };

    assert_eq!(next(one), expected("1", two, "2", false));
    assert_eq!(next(three), None, "마지막 권");
    assert_eq!(next(alone), None, "작품에 없는 책");
    world.reorder(work, &[three, one, two]).unwrap();
    assert_eq!(next(three), expected("3", one, "1", false));
    fs::remove_file(world.path("1.txt")).unwrap();
    assert_eq!(next(three), expected("3", one, "1", true));
    world.drop_from_library(one, false);
    assert_eq!(next(three), expected("3", two, "2", false));

    let closed = world.reader.next_file(SessionId(999));
    assert!(matches!(closed, Err(OpenError::NoSuchSession)));
}

#[test]
fn bookmarks_stay_with_each_volume_through_grouping_reading_on_and_dissolving() {
    let world = World::new();
    let first = world.known("1.txt", &story("달", "하나"), 0);
    let second = world.known("2.txt", &story("별", "둘"), 0);
    let add = |session: SessionId, segment: &Segment, paragraph: usize| {
        let place = Place { paragraph, unit: 0 };
        let start = segment.range.start;
        world.reader.add_bookmark(session, start, place).unwrap()
    };
    let listed = |book: BookId| world.reader.bookmarks(book).unwrap();

    let (ready, _events) = world.open(first);
    let before = add(ready.session, &ready.segment, 0);
    let work = world.group("연작", &[first, second]).unwrap();
    assert_eq!(listed(first), std::slice::from_ref(&before), "묶기");

    // 묶은 뒤에도 열려 있던 책에 넣고, 다음 파일에 넣은 것은 그 책의 것이다.
    let after = add(ready.session, &ready.segment, 1);
    let next = world.reader.next_file(ready.session).unwrap().unwrap();
    assert_eq!(next.book, second);
    let (ready, _events) = world.open(next.book);
    assert_eq!(listed(second), []);
    let other = add(ready.session, &ready.segment, 1);
    world.reorder(work, &[second, first]).unwrap();
    world.dissolve(work).unwrap();

    assert_eq!(listed(first), [before, after], "풀기");
    assert_eq!(listed(second), [other], "풀기");
}

#[test]
fn next_file_uses_the_book_the_session_was_merged_into() {
    let world = World::new();
    let text = story("달", "하나");
    let known = world.known("달.txt", &text, 5);
    let copy = world.add("1.txt", &text);
    let second = world.add("2.txt", "별이 졌다.");
    world.group("연작", &[copy, second]).unwrap();

    let (ready, events) = world.open(copy);
    assert_eq!(events.identity(), Identity::Same { book: known });

    let next = world.reader.next_file(ready.session).unwrap().unwrap();
    assert_eq!(next.book, second);
}
