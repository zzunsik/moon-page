//! 겹치는 열기. 한 세션이 책을 여는 도중 다른 세션이나 파일이 바뀐다.
//!
//! 여는 흐름은 저장소를 여러 번 잠갔다 놓는다. 순서를 고정한 시험은 그 틈마다 한 번씩 일을 끼워
//! 넣어 모든 틈을 본다. 되풀이하는 시험은 순서를 정하지 않고 스레드로 겹치게 연다.

use std::fs;
use std::sync::{Arc, Barrier, mpsc};
use std::thread;

use moon_text::ident::aux_hash;
use rusqlite::params;

use super::{
    Events, Gap, Identity, OpenError, Opened, Ready, STUCK, World, appended_with_two_candidates,
    byte_of, fresh_with_two_candidates, shown, story,
};
use crate::open::Slot;
use crate::store::{BookId, Pick};

impl World {
    /// 이 스레드가 저장소를 `skip`번 놓은 다음 번에 놓을 때 `work`를 한다.
    fn at_gap(&self, skip: usize, work: impl FnOnce() + Send + 'static) {
        *self.reader.dbs.gap.lock().unwrap() = Some(Gap {
            thread: thread::current().id(),
            skip,
            work: Box::new(work),
        });
    }

    /// 틈이 모자라 끼워 넣지 못했다.
    fn gap_is_left(&self) -> bool {
        self.reader.dbs.gap.lock().unwrap().take().is_some()
    }

    /// 읽는 세션마다 (세션의 책, 읽는 파일의 주인).
    fn sessions_and_owners(&self) -> Vec<(BookId, Option<BookId>)> {
        let sessions: Vec<_> = self
            .reader
            .sessions()
            .slots
            .values()
            .filter_map(|slot| match slot {
                Slot::Reading(session) => Some((session.book, session.file)),
                Slot::Choosing(..) => None,
            })
            .collect();
        self.sql(|conn| {
            sessions
                .into_iter()
                .map(|(book, file)| {
                    let owner = conn.query_row(
                        "SELECT book_id FROM book_path WHERE id = ?1",
                        [file.0],
                        |row| row.get(0),
                    );
                    (book, owner.ok().map(BookId))
                })
                .collect()
        })
    }

    fn assert_sessions_follow_their_files(&self, case: &str) {
        for (book, owner) in self.sessions_and_owners() {
            assert_eq!(Some(book), owner, "{case}: 세션의 책과 파일의 주인");
        }
    }

    /// `book`을 열고, 물으면 같은 책을 고른다. 그사이 파일이 다른 책으로 갔으면 다시 연다.
    fn open_insisting(&self, book: BookId) -> (Ready, Events) {
        loop {
            let (opened, events) = self.try_open(book);
            match opened.unwrap() {
                Opened::Ready(ready) => return (*ready, events),
                Opened::Choose { session, .. } => {
                    match self.reader.choose(&self.jobs, session, Pick::Book(book)) {
                        Ok(ready) => return (ready, events),
                        Err(OpenError::FileChanged) => self.reader.close(session),
                        Err(error) => panic!("고르지 못했다: {error:?}"),
                    }
                }
            }
        }
    }
}

/// `Identity`가 왔으면 그 책, 아니면 연 결과의 책. 화면이 아는 세션의 책이다.
fn shown_book(ready: &Ready, events: &Events) -> BookId {
    match events.finish().identity {
        Some(
            Identity::Same { book } | Identity::NewEdition { book } | Identity::Merged { book, .. },
        ) => book,
        None => ready.book,
    }
}

const MERGED: [&str; 2] = [
    "달: 달1/달 @5 [달.txt= 새것.txt*=]",
    "별: 달2/달 @9 [별.txt*=]",
];

#[test]
fn merge_in_any_gap_of_another_open_moves_that_session_too() {
    for gap in 0.. {
        let (world, [moon, _, fresh]) = fresh_with_two_candidates();
        let held = world.hold_jobs();
        let (session, _, events) = world.open_choosing(fresh);
        world.choose(session, Pick::New);
        world.at_gap(gap, move || {
            drop(held);
            assert!(matches!(events.identity(), Identity::Merged { .. }), "F-1");
        });

        let (second, second_events) = world.open(fresh);

        if world.gap_is_left() {
            assert!(gap > 1, "끼워 넣은 틈이 모자라다: {gap}");
            break;
        }
        let case = format!("틈 {gap}");
        assert_eq!(shown_book(&second, &second_events), moon, "{case}");
        assert_eq!(world.reader.book(second.session), Some(moon), "{case}");
        world.assert_sessions_follow_their_files(&case);
        assert_eq!(world.books(), MERGED, "{case}");
    }
}

#[test]
fn undone_choice_in_any_gap_of_another_open_moves_that_session_too() {
    for gap in 0.. {
        let (world, [_, star, fresh]) = fresh_with_two_candidates();
        let held = world.hold_jobs();
        let (session, _, events) = world.open_choosing(fresh);
        world.choose(session, Pick::Book(star));
        world.at_gap(gap, move || {
            drop(held);
            assert!(matches!(events.identity(), Identity::Merged { .. }), "F-2");
        });

        let (second, second_events) = world.open_insisting(star);

        if world.gap_is_left() {
            assert!(gap > 2, "끼워 넣은 틈이 모자라다: {gap}");
            break;
        }
        let case = format!("틈 {gap}");
        let shown = shown_book(&second, &second_events);
        assert_eq!(world.reader.book(second.session), Some(shown), "{case}");
        world.assert_sessions_follow_their_files(&case);
        assert_eq!(world.books(), MERGED, "{case}");
    }
}

/// 해시가 끝나면 세션의 책을 다시 맞추므로, 그 전에 다른 책을 가리킨 것은 끝난 뒤에 봐서는 모른다.
/// 그사이 저장한 위치가 다른 책으로 가지 않게 두 번째 세션의 해시를 막아 둔 채로 본다.
#[test]
fn session_follows_a_merge_in_any_gap_before_its_own_hash() {
    for gap in 0.. {
        let (world, [moon, _, fresh]) = fresh_with_two_candidates();
        let held = world.hold_jobs();
        let (session, _, events) = world.open_choosing(fresh);
        world.choose(session, Pick::New);
        let jobs = world.jobs.group();
        let (hold, held_again) = mpsc::channel();
        world.at_gap(gap, move || {
            drop(held);
            assert!(matches!(events.identity(), Identity::Merged { .. }), "F-1");
            for _ in 0..2 {
                let (release, held) = mpsc::channel::<()>();
                jobs.spawn(move |_| held.recv_timeout(STUCK).is_err());
                hold.send(release).unwrap();
            }
        });

        let (second, _events) = world.open(fresh);

        if world.gap_is_left() {
            assert!(gap > 1, "끼워 넣은 틈이 모자라다: {gap}");
            break;
        }
        let case = format!("틈 {gap}");
        assert_eq!(world.reader.book(second.session), Some(moon), "{case}");
        world.assert_sessions_follow_their_files(&case);
        drop(held_again);
    }
}

/// 세 스레드가 한꺼번에 여러 번 연다. 순서를 정하지 않으므로 회차를 거듭해 틈에 걸리게 한다.
/// 글이 짧아 다른 세션이 여는 사이에 해시가 끝난다.
fn open_in_rounds(prepare: impl Fn(&World, usize) -> (BookId, BookId)) {
    const THREADS: usize = 3;
    let world = World::new();
    for round in 0..150 {
        let (book, kept) = prepare(&world, round);
        let barrier = Barrier::new(THREADS);
        let opened: Vec<(Ready, Events)> = thread::scope(|scope| {
            let threads: Vec<_> = (0..THREADS)
                .map(|_| {
                    scope.spawn(|| {
                        barrier.wait();
                        [world.open(book), world.open(book)]
                    })
                })
                .collect();
            threads
                .into_iter()
                .flat_map(|thread| thread.join().unwrap())
                .collect()
        });
        let shown: Vec<BookId> = opened
            .iter()
            .map(|(ready, events)| shown_book(ready, events))
            .collect();
        let case = format!("{round}회차");
        assert!(shown.contains(&kept), "{case}: 합친 적이 없다");
        world.assert_sessions_follow_their_files(&case);
        for ((ready, _), shown) in opened.iter().zip(shown) {
            assert_eq!(world.reader.book(ready.session), Some(shown), "{case}");
            world.reader.close(ready.session);
        }
    }
}

/// 보조 해시가 빈 책. 그래서 후보로 나오지 않고 전체 해시로만 찾는다.
fn known_only_by_its_hash(world: &World, round: usize) -> (BookId, String) {
    let text = format!("{round}번째 밤에 달이 떴다.\n");
    let book = world.known(&format!("달 {round}.txt"), &text, 0);
    world.run(&format!(
        "UPDATE book SET aux_hash = NULL WHERE id = {}",
        book.0
    ));
    (book, text)
}

#[test]
fn opening_repeatedly_during_a_merge_leaves_no_stray_session() {
    open_in_rounds(|world, round| {
        let (kept, text) = known_only_by_its_hash(world, round);
        (world.add(&format!("새것 {round}.txt"), &text), kept)
    });
}

#[test]
fn opening_repeatedly_while_a_choice_is_undone_leaves_no_stray_session() {
    open_in_rounds(|world, round| {
        let (kept, text) = known_only_by_its_hash(world, round);
        let star = world.known(&format!("별 {round}.txt"), "별이 떴다.\n", 0);
        world.sql(|conn| {
            // 이 파일을 별의 것으로 잘못 고른 상태로 만든다. 후보는 별뿐이라 묻지 않는다.
            conn.execute(
                "UPDATE book SET file_id = ?2, aux_hash = ?3 WHERE id = ?1",
                params![
                    star.0,
                    format!("별 {round}").as_bytes(),
                    aux_hash(text.as_bytes()).as_bytes()
                ],
            )
            .unwrap();
        });
        let name = format!("새것 {round}.txt");
        world.write(&name, &text);
        world.add_path(star, &name, false);
        world.run(&format!(
            "UPDATE book_path SET is_primary = (path LIKE '%새것%') WHERE book_id = {book};
             UPDATE book_path SET size = NULL, mtime_ns = NULL
             WHERE book_id = {book} AND is_primary = 1",
            book = star.0
        ));
        (star, kept)
    });
}

#[test]
fn session_follows_the_file_that_another_session_gave_away() {
    for second_is_closed in [false, true] {
        let (mut world, opened, other) = appended_with_two_candidates();
        let text = fs::read_to_string(world.path("달.txt")).unwrap();
        world.label("달3", &text);
        let mut held = world.hold_jobs();
        let (session, _, events) = world.open_choosing(opened);
        let first = world.choose(session, Pick::Book(opened));
        let (session, _, second_events) = world.open_choosing(opened);
        let second = world.choose(session, Pick::Book(other));
        if second_is_closed {
            world.reader.close(second.session);
        }

        // 하나만 풀어 먼저 연 세션의 해시가 먼저 끝나게 한다.
        held.pop();

        let case = format!("나중 세션을 닫음: {second_is_closed}");
        assert_eq!(
            events.finish().identity,
            Some(Identity::NewEdition { book: other }),
            "{case}"
        );
        assert_eq!(world.reader.book(first.session), Some(other), "{case}");
        assert_eq!(
            world.books(),
            ["달: 달1/달 @5 []", "사본: 달3/달 @9 [달.txt*=]"],
            "{case}"
        );
        if !second_is_closed {
            assert_eq!(second_events.identity(), Identity::Same { book: other });
        }
    }
}

#[test]
fn book_that_took_the_file_is_not_merged_away_after_its_session_closed() {
    let (mut world, opened, other) = appended_with_two_candidates();
    let text = fs::read_to_string(world.path("달.txt")).unwrap();
    world.label("달3", &text);
    let real = world.known("진짜.txt", &text, 7);
    world.run(&format!(
        "UPDATE book SET file_id = NULL WHERE id = {}",
        other.0
    ));
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(opened);
    world.choose(session, Pick::Book(opened));
    let (session, _, _events) = world.open_choosing(opened);
    let second = world.choose(session, Pick::Book(other));
    world.reader.close(second.session);
    drop(held);

    assert_eq!(
        events.identity(),
        Identity::Merged {
            book: real,
            saved_byte: 7
        }
    );
    assert_eq!(
        world.books(),
        [
            "달: 달1/달 @5 []",
            "사본: -/달 @9 [사본.txt*=]",
            "진짜: 달3/달 @7 [달.txt*= 진짜.txt=]",
        ],
        "열기 전의 값을 아는 세션이 없어도 읽던 책을 지우지 않는다"
    );
}

#[test]
fn position_saved_while_opening_is_the_one_shown() {
    let world = World::new();
    let text = story("달", "하나");
    let (old, new) = (byte_of(&text, "달 100번째"), byte_of(&text, "달 900번째"));
    let book = world.known("달.txt", &text, old);
    let reader = Arc::clone(&world.reader);
    // 읽을 곳을 미리 본 다음이다.
    world.at_gap(1, move || {
        let store = reader.dbs.store.lock().unwrap();
        let sql = "UPDATE reading_position SET byte = ?1";
        store
            .conn()
            .execute(sql, [i64::try_from(new).unwrap()])
            .unwrap();
    });

    let (ready, _events) = world.open(book);

    assert!(!world.gap_is_left());
    assert_eq!(shown(&ready), new);
}

#[test]
fn session_whose_path_left_the_library_still_gets_an_answer() {
    let mut world = World::new();
    let (first, second) = (story("달", "하나"), story("달", "둘"));
    let appended = format!("{first}이어진 글이 붙었다.\n");
    world.label("달1", &first);
    world.label("달2", &appended);
    let book = world.known("달.txt", &first, 5);
    world.write("달.txt", &appended);
    let mut held = world.hold_jobs();
    let (_ready, events) = world.open(book);
    let other = world.add("새 판.txt", &second);
    let (ready, other_events) = world.open(other);

    held.pop();

    assert_eq!(events.identity(), Identity::NewEdition { book });
    assert_eq!(
        other_events.finish().identity,
        Some(Identity::NewEdition { book }),
        "먼저 끝난 새 판이 이 파일의 경로를 뺐다"
    );
    assert_eq!(world.reader.book(ready.session), Some(book));
    assert_eq!(world.books(), ["달: 달2/달 @5 [달.txt*=]"]);
}

#[test]
fn losing_the_file_in_any_gap_of_an_open_changes_nothing() {
    for gap in 0.. {
        let world = World::new();
        let text = story("달", "하나");
        let found = world.known("달.txt", &text, 5);
        let opened = world.add("옮김.txt", &text);
        let before = world.sql(super::dump);
        let _held = world.hold_jobs();
        let path = world.path("옮김.txt");
        world.at_gap(gap, move || fs::remove_file(path).unwrap());

        let result = world.try_open(opened).0;

        if world.gap_is_left() {
            assert!(gap > 1, "끼워 넣은 틈이 모자라다: {gap}");
            break;
        }
        match result {
            Ok(Opened::Ready(ready)) => assert_eq!(ready.book, found, "틈 {gap}"),
            Ok(Opened::Choose { .. }) => panic!("틈 {gap}: 후보를 물었다"),
            Err(_) => assert_eq!(world.sql(super::dump), before, "틈 {gap}"),
        }
    }
}

#[test]
fn losing_the_file_in_any_gap_of_a_choice_keeps_the_choice_open() {
    for gap in 0.. {
        let (world, [_, star, fresh]) = fresh_with_two_candidates();
        let before = world.sql(super::dump);
        let _held = world.hold_jobs();
        let (session, _, _events) = world.open_choosing(fresh);
        let (path, away) = (world.path("새것.txt"), world.path("치움.txt"));
        let (from, to) = (path.clone(), away.clone());
        world.at_gap(gap, move || fs::rename(from, to).unwrap());

        let chosen = world.reader.choose(&world.jobs, session, Pick::Book(star));

        if world.gap_is_left() {
            assert!(gap > 0, "끼워 넣은 틈이 없다");
            break;
        }
        if chosen.is_err() {
            assert_eq!(world.sql(super::dump), before, "틈 {gap}");
            fs::rename(away, path).unwrap();
            let again = world.reader.choose(&world.jobs, session, Pick::Book(star));
            assert_eq!(
                again.map(|ready| ready.book).ok(),
                Some(star),
                "틈 {gap}: 파일이 돌아오면 다시 고를 수 있다"
            );
        }
    }
}

/// 연 파일을 읽다가 실패하게 한다. Windows의 파일 잠금은 다른 핸들의 읽기를 막는다.
#[cfg(windows)]
#[test]
fn choice_that_cannot_read_the_file_changes_nothing() {
    use std::sync::Mutex;

    let (world, [_, star, fresh]) = fresh_with_two_candidates();
    let before = world.sql(super::dump);
    let _held = world.hold_jobs();
    let (session, _, _events) = world.open_choosing(fresh);
    let lock = Arc::new(Mutex::new(None));
    let (keep, path) = (Arc::clone(&lock), world.path("새것.txt"));
    world.at_gap(0, move || {
        let file = fs::File::open(path).unwrap();
        file.lock().unwrap();
        *keep.lock().unwrap() = Some(file);
    });

    let chosen = world.reader.choose(&world.jobs, session, Pick::Book(star));

    // ERROR_LOCK_VIOLATION
    assert!(
        matches!(&chosen, Err(OpenError::File(error)) if error.raw_os_error() == Some(33)),
        "{chosen:?}"
    );
    assert_eq!(world.sql(super::dump), before);
    lock.lock().unwrap().take();
    assert_eq!(world.choose(session, Pick::Book(star)).book, star);
}
