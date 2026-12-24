//! 잘못 고른 책 되돌리기(F-2)와 "새 책"을 확인 전에 닫은 경우. 주 경로와 작품의 자리까지 본다.

use super::{Identity, Pick, World, byte_of, fresh_with_two_candidates, story};
use crate::store::{BookId, Store, StoreError, WorkId};

impl World {
    fn store<T>(&self, work: impl FnOnce(&mut Store) -> Result<T, StoreError>) -> T {
        work(&mut self.reader.dbs.store.lock().unwrap()).unwrap()
    }

    /// 다른 파일 하나와 묶은 작품. `book`은 가운데 자리다.
    fn work_around(&self, title: &str, book: BookId) -> (WorkId, [BookId; 2]) {
        let sides = ["앞", "뒤"].map(|side| {
            let name = format!("{title} {side}.txt");
            self.add(&name, &format!("{title}의 {side} 권이다."))
        });
        (self.work(title, &[sides[0], book, sides[1]]), sides)
    }
}

#[test]
fn undone_choice_gets_its_primary_path_back() {
    let (world, [_, star, fresh]) = fresh_with_two_candidates();
    world.write("별2.txt", &story("달", "둘"));
    world.add_path(star, "별2.txt", false);
    let before = world.books();
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    drop(held);

    events.identity();

    assert_eq!(before[1], "별: 달2/달 @9 [별.txt*= 별2.txt=]");
    assert_eq!(world.books()[1], before[1]);
}

/// 확인하는 동안 다시 찾은 파일은 사용자가 고른 것이다.
#[test]
fn undone_choice_keeps_a_path_relocated_meanwhile() {
    let (world, [_, star, fresh]) = fresh_with_two_candidates();
    world.write("별2.txt", &story("달", "둘"));
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    world.reader.relocate(star, &world.path("별2.txt")).unwrap();
    drop(held);

    events.identity();

    assert_eq!(world.books()[1], "별: 달2/달 @9 [별.txt= 별2.txt*?]");
}

/// 작품 A의 새 파일을 열고 작품 B의 책을 잘못 골랐다.
#[test]
fn seat_lost_to_a_wrong_choice_goes_to_the_real_book() {
    for volumes in [2, 3] {
        let (world, [moon, star, fresh]) = fresh_with_two_candidates();
        let (wrong_work, _) = world.work_around("나", star);
        let (work, sides) = world.work_around("가", fresh);
        if volumes == 2 {
            world.store(|store| store.remove(sides[1], true));
        }
        let wrong_before = world.volumes(wrong_work);
        let held = world.hold_jobs();
        let (session, _, events) = world.open_choosing(fresh);
        world.choose(session, Pick::Book(star));
        drop(held);

        let done = events.finish();

        let case = format!("{volumes}권");
        assert!(matches!(done.identity, Some(Identity::Merged { book, .. }) if book == moon));
        let mut expected = vec!["가 앞".to_owned(), "달".to_owned(), "가 뒤".to_owned()];
        expected.truncate(volumes);
        assert_eq!(
            world.volumes(work),
            (expected, Some("달".to_owned())),
            "{case}"
        );
        assert_eq!(world.volumes(wrong_work), wrong_before, "{case}");
        assert_eq!(done.left_work, None, "{case}: 빠진 권이 없다");
    }
}

#[test]
fn left_work_names_the_real_book_after_a_wrong_choice() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    let (real_work, _) = world.work_around("다", moon);
    let (wrong_work, _) = world.work_around("나", star);
    let (work, _) = world.work_around("가", fresh);
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    drop(held);

    let left = events.finish().left_work.expect("알리지 않았다");

    assert_eq!(
        (left.work, left.book, left.kept_in),
        (work, moon, real_work)
    );
    assert_eq!(left.title.expose(), "새것", "빠진 책의 제목");
    assert_eq!(world.volumes(work).0, ["가 앞", "가 뒤"]);
    assert_eq!(world.volumes(wrong_work).0, ["나 앞", "별", "나 뒤"]);
}

/// 잘못 고른 책이 자리를 이었다가 진짜 책이 다른 작품에 있는 것이 밝혀졌다.
#[test]
fn left_work_after_an_inherited_seat_names_the_opened_file() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    let (real_work, _) = world.work_around("다", moon);
    let (work, _) = world.work_around("가", fresh);
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    drop(held);

    let left = events.finish().left_work.expect("알리지 않았다");

    assert_eq!((left.work, left.kept_in), (work, real_work));
    assert_eq!(left.title.expose(), "새것");
    assert_eq!(world.volumes(work).0, ["가 앞", "가 뒤"]);
}

/// 자리를 이은 책은 작품에서 마지막으로 읽은 책도 됐다. 자리를 내놓으면 앞에 읽던 책으로 돌아간다.
#[test]
fn work_gets_its_last_read_book_back_after_a_wrong_choice() {
    for removed_meanwhile in [false, true] {
        let (world, [moon, star, fresh]) = fresh_with_two_candidates();
        world.work_around("다", moon);
        let (work, sides) = world.work_around("가", fresh);
        let (_, reading) = world.open(sides[0]);
        reading.identity();
        let held = world.hold_jobs();
        let (session, _, events) = world.open_choosing(fresh);
        world.choose(session, Pick::Book(star));
        if removed_meanwhile {
            world.store(|store| store.remove(sides[0], true));
        }
        drop(held);

        events.finish();

        let expected = (!removed_meanwhile).then(|| "가 앞".to_owned());
        assert_eq!(
            world.volumes(work).1,
            expected,
            "그사이 지움: {removed_meanwhile}"
        );
    }
}

#[test]
fn seat_in_the_same_work_as_the_wrong_choice_goes_to_the_real_book() {
    let (world, [_, star, fresh]) = fresh_with_two_candidates();
    let work = world.work("가", &[fresh, star]);
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    drop(held);

    assert_eq!(events.finish().left_work, None);
    assert_eq!(
        world.volumes(work),
        (
            vec!["달".to_owned(), "별".to_owned()],
            Some("달".to_owned())
        )
    );
}

/// 진짜 책이 연 책과 같은 작품에 있었으면 권이 줄 뿐이다. 한 권만 남아 풀린 것도 그대로 둔다.
#[test]
fn seat_is_dropped_when_the_real_book_was_in_the_same_work() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    world.work_around("나", star);
    let work = world.work("가", &[moon, fresh]);
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    drop(held);

    assert_eq!(events.finish().left_work, None);
    assert_eq!(world.volumes(work), (vec![], None));
}

/// 해시를 기다리는 동안 사용자가 작품을 고친 것이 이긴다.
#[test]
fn works_changed_while_waiting_are_kept() {
    // 남은 한 권을 다른 책과 다시 묶었다.
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    world.work_around("나", star);
    let rest = world.add("남은 권.txt", "남은 권이다.");
    let other = world.add("다른 권.txt", "다른 권이다.");
    let work = world.work("가", &[rest, fresh]);
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    let regrouped = world.store(|store| store.create_work("새로 묶음", &[rest, other]));
    drop(held);
    events.finish();
    assert_eq!(world.volumes(regrouped).0, ["남은 권", "다른 권"]);
    assert_eq!(world.volumes(work).0, [""; 0]);

    // 자리를 이은 책을 다른 작품으로 옮겼다.
    let (world, [_, star, fresh]) = fresh_with_two_candidates();
    let other = world.add("다른 권.txt", "다른 권이다.");
    let (work, _) = world.work_around("가", fresh);
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    let regrouped = world.store(|store| store.create_work("새로 묶음", &[star, other]));
    drop(held);
    events.finish();
    assert_eq!(world.volumes(regrouped).0, ["다른 권", "별"]);
    assert_eq!(world.volumes(work).0, ["가 앞", "가 뒤"]);

    // 자리를 잃은 작품의 순서를 바꿨다.
    let (world, [moon_again, star, fresh]) = fresh_with_two_candidates();
    world.work_around("나", star);
    let (work, sides) = world.work_around("가", fresh);
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    world.store(|store| store.reorder_work(work, &[sides[1], sides[0]]));
    drop(held);
    events.finish();
    assert_eq!(world.volumes(work).0, ["가 뒤", "달", "가 앞"]);
    assert_eq!(moon, moon_again);
}

/// 고른 책이 맞았으면 확인이 끝난 뒤에 알린다. 확인하지 못해도 알린다.
#[test]
fn left_work_of_a_choice_is_told_once_the_file_is_known() {
    for breaks in [false, true] {
        let (world, [moon, _, fresh]) = fresh_with_two_candidates();
        let (kept_in, _) = world.work_around("나", moon);
        let (work, _) = world.work_around("가", fresh);
        let held = world.hold_jobs();
        let (session, _, events) = world.open_choosing(fresh);
        world.choose(session, Pick::Book(moon));
        assert!(events.0.try_recv().is_err(), "아직 모른다");
        if breaks {
            world.write("새것.txt", "바뀐 글이다.");
        }
        drop(held);

        let done = events.finish();

        assert_eq!(done.file_changed, breaks);
        let left = done.left_work.expect("알리지 않았다");
        assert_eq!((left.work, left.book, left.kept_in), (work, moon, kept_in));
    }
}

/// "새 책"을 고르고 해시 전에 닫은 뒤 다시 연다. 이 파일로 생긴 기록이라 다시 묻지 않는다.
#[test]
fn new_book_closed_before_the_hash_leaves_no_empty_card() {
    for (case, stale_stamp) in [("1-7", false), ("2-4", true)] {
        let (world, [moon, star, fresh]) = fresh_with_two_candidates();
        let opened = if case == "1-7" {
            // 읽던 책의 자리에 `달`과 내용이 같은 파일이 왔다.
            world.save_position(fresh, 3);
            world.run(&format!(
                "UPDATE book SET file_id = x'00', aux_hash = x'00' WHERE id = {}",
                fresh.0
            ));
            world.write("새것.txt", &story("달", "하나"));
            fresh
        } else {
            fresh
        };
        if stale_stamp {
            // 넣은 뒤 처음 열기 전에 파일이 바뀌었다.
            world.write("새것.txt", &story("달", "하나"));
        }
        let held = world.hold_jobs();
        let (session, _, _events) = world.open_choosing(opened);
        let first = world.choose(session, Pick::New);
        assert!(![moon, star].contains(&first.book), "{case}");
        world.reader.close(first.session);

        let (again, events) = world.open(first.book);
        assert_eq!(again.book, first.book, "{case}");
        drop(held);

        assert!(
            matches!(events.identity(), Identity::Merged { book, .. } if book == moon),
            "{case}"
        );
        let books = world.books();
        assert_eq!(books[0], "달: 달1/달 @5 [달.txt= 새것.txt*=]", "{case}");
        let empty = books.iter().filter(|book| book.contains("[]")).count();
        assert_eq!(empty, usize::from(case == "1-7"), "{case}: {books:?}");
    }
}

/// 묻지 않고 찾은 책이라도 읽던 기록이 다른 파일의 것이면 합쳐서 지우지 않는다.
#[test]
fn case_f2_book_found_without_asking_is_not_merged_away() {
    let mut world = World::new();
    let (first, second) = (story("달", "하나"), story("달", "둘"));
    world.label("달1", &first);
    world.label("달2", &second);
    let real = world.known("달.txt", &first, 5);
    // `달`은 다른 파일로 다시 찾아 두고 아직 열지 않았다. 앞부분으로는 찾을 수 없다.
    world.write("다시 찾음.txt", &story("해", "하나"));
    world
        .reader
        .relocate(real, &world.path("다시 찾음.txt"))
        .unwrap();
    // 읽다가 전체 해시가 끝나기 전에 닫은 책이다.
    let byte = byte_of(&second, "달 100번째");
    let star = world.known("별.txt", &second, byte);
    world.run(&format!(
        "UPDATE book SET file_id = NULL WHERE id = {}",
        star.0
    ));
    world.mark(star, 40);
    let fresh = world.add("새것.txt", &first);
    let held = world.hold_jobs();
    let (ready, events) = world.open(fresh);
    assert_eq!(ready.book, star, "후보가 하나라 묻지 않는다");
    drop(held);

    assert_eq!(
        events.identity(),
        Identity::Merged {
            book: real,
            saved_byte: 5
        }
    );
    assert_eq!(
        world.books()[1],
        format!("별: -/달 @{byte} [별.txt*=]"),
        "고른 책은 열기 전과 같다"
    );
    assert_eq!(world.marks(star), [40]);
}
