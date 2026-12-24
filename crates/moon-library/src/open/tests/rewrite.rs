//! 읽는 방법을 바꾼 뒤 북마크의 글을 뒤에서 고치기.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::Duration;

use super::super::bookmark::snippet;
use super::{
    Event, Events, Gap, Identity, Opened, Pick, Place, Ready, STUCK, World, finish_jobs, story,
};
use crate::jobs::JobRunner;
use crate::open::{SessionId, Target};
use crate::store::{BookId, BookmarkId};

/// 묶음으로 나눠 저장하는 수보다 많게 북마크를 둔다.
const MARKS: usize = 60;
/// 북마크 사이의 바이트. 조각의 끝에서 40글자 안에 들면 글을 앞에서 채워, 조각을 나누는 자리에 따라
/// 글이 달라진다. 그런 자리를 피한다.
const APART: usize = 500;

impl World {
    /// 확인까지 끝나고 북마크가 많은 책을 연다. 북마크의 글은 비어 있어 어느 읽는 방법의 글과도 다르다.
    fn open_marked(&self) -> (BookId, Ready, Events) {
        let book = self.add("달.txt", &story("달", "하나"));
        let (ready, events) = self.open(book);
        events.identity();
        for at in 0..MARKS {
            self.mark(book, i64::try_from(at * APART + 200).unwrap());
        }
        (book, ready, events)
    }

    fn set(&self, session: SessionId, encoding: &str) {
        let changed = self.reader.set_encoding(&self.jobs, session, encoding);
        changed.unwrap();
    }

    /// 북마크의 글이 모두 `session`이 읽는 글과 같은지 본다.
    fn assert_texts(&self, session: SessionId, book: BookId, same: bool) {
        let marks = self.reader.bookmarks(book).unwrap();
        assert!(!marks.is_empty());
        let right = marks.iter().filter(|mark| {
            let to = Target::Byte(mark.byte);
            let (segment, _) = self.reader.seek(session, to).unwrap();
            let place = segment.place_of(mark.byte).unwrap();
            snippet(&segment, place) == mark.snippet
        });
        let expected = if same { marks.len() } else { 0 };
        assert_eq!(right.count(), expected, "새 글인 북마크의 수");
    }
}

/// 북마크의 글을 고쳤다고 알린 횟수.
fn told(events: &Events) -> usize {
    let received = events.0.try_iter();
    received
        .filter(|event| matches!(event, Event::BookmarksChanged))
        .count()
}

#[test]
fn answer_does_not_wait_for_the_bookmarks_and_the_screen_is_told() {
    let world = World::new();
    let (book, ready, events) = world.open_marked();
    let held = world.hold_jobs();

    world.set(ready.session, "GBK");

    world.assert_texts(ready.session, book, false);
    assert_eq!(told(&events), 0);
    drop(held);
    finish_jobs(&world.jobs);
    world.assert_texts(ready.session, book, true);
    assert_eq!(told(&events), 1);

    world.set(ready.session, "GBK");
    finish_jobs(&world.jobs);
    assert_eq!(told(&events), 0, "글이 그대로면 알리지 않는다");
}

/// 하던 일과 그 뒤에 볼 것.
type Interruption = fn(&Interrupted);

/// 북마크의 글을 고치는 사이에 할 일이 쓰는 것.
struct Interrupted {
    reader: Arc<super::Reader<super::TestDbs>>,
    jobs: JobRunner,
    session: SessionId,
    book: BookId,
}

/// 저장소를 놓는 틈마다 `work`를 끼우고, 끝난 뒤의 서재를 `check`로 본다.
fn interrupt_everywhere(work: Interruption, check: impl Fn(&World, &Interrupted, &str)) {
    for gap in 0.. {
        let world = World::new();
        let (book, ready, _events) = world.open_marked();
        let held = world.hold_jobs();
        world.set(ready.session, "GBK");
        let source = world.reader.reading(ready.session, |reading| {
            (
                reading.text_source(ready.session).unwrap(),
                Arc::clone(&reading.events),
            )
        });
        let (source, events) = source.unwrap();
        let interrupted = Arc::new(Interrupted {
            reader: Arc::clone(&world.reader),
            jobs: JobRunner::new().unwrap(),
            session: ready.session,
            book,
        });
        let inside = Arc::clone(&interrupted);
        *world.reader.dbs.gap.lock().unwrap() = Some(Gap {
            thread: thread::current().id(),
            skip: gap,
            work: Box::new(move || work(&inside)),
        });

        // 맡긴 작업은 막아 두고 같은 일을 이 스레드에서 한다.
        world.reader.rewrite_snippets(&source, &events);

        if world.reader.dbs.gap.lock().unwrap().take().is_some() {
            assert!(gap > 1, "끼워 넣은 틈이 모자라다: {gap}");
            break;
        }
        finish_jobs(&interrupted.jobs);
        check(&world, &interrupted, &format!("틈 {gap}"));
        drop(held);
        finish_jobs(&world.jobs);
        check(&world, &interrupted, &format!("틈 {gap}, 맡긴 작업 뒤"));
    }
}

#[test]
fn changing_again_meanwhile_leaves_only_the_last_text() {
    interrupt_everywhere(
        |now| {
            let changed = now.reader.set_encoding(&now.jobs, now.session, "Big5");
            changed.unwrap();
        },
        |world, now, _| world.assert_texts(now.session, now.book, true),
    );
}

#[test]
fn closing_meanwhile_does_not_leave_old_text() {
    interrupt_everywhere(
        |now| now.reader.close(now.session),
        |world, now, case| {
            let (again, _events) = world.open(now.book);
            assert_eq!(again.encoding.name(), "GBK", "{case}");
            world.assert_texts(again.session, now.book, true);
        },
    );
}

#[test]
fn bookmarks_added_and_removed_meanwhile_stay_so() {
    const REMOVED: [i64; 3] = [1, 30, 60];
    interrupt_everywhere(
        |now| {
            for bookmark in REMOVED {
                now.reader.remove_bookmark(BookmarkId(bookmark)).unwrap();
            }
            let (segment, _) = now.reader.seek(now.session, Target::Byte(12_000)).unwrap();
            let place = segment.place_of(12_000).unwrap();
            let start = segment.range.start;
            let added = now.reader.add_bookmark(now.session, start, place);
            added.unwrap();
        },
        |world, now, case| {
            let marks = world.reader.bookmarks(now.book).unwrap();
            assert_eq!(marks.len(), MARKS - REMOVED.len() + 1, "{case}");
            assert!(marks.iter().all(|mark| !REMOVED.contains(&mark.id.0)));
            world.assert_texts(now.session, now.book, true);
        },
    );
}

#[test]
fn deleting_the_book_meanwhile_stops_quietly() {
    interrupt_everywhere(
        |now| {
            let mut store = now.reader.dbs.store.lock().unwrap();
            store.remove(now.book, true).unwrap();
        },
        |world, now, case| {
            assert_eq!(world.reader.bookmarks(now.book).unwrap(), [], "{case}");
            assert!(world.books().is_empty(), "{case}");
        },
    );
}

#[test]
fn replaced_file_does_not_give_its_text() {
    let world = World::new();
    let (book, ready, events) = world.open_marked();
    let before = world.reader.bookmarks(book).unwrap();
    let held = world.hold_jobs();
    world.set(ready.session, "GBK");
    let path = world.path("달.txt");
    let mut text = story("별", "둘");
    text.push_str("덧붙인 글.\n");
    std::fs::write(path, text).unwrap();

    drop(held);
    finish_jobs(&world.jobs);

    let after = world.reader.bookmarks(book).unwrap();
    assert_eq!(after, before, "다른 내용의 글이 들어왔다");
    assert_eq!(told(&events), 0);
}

/// 확인을 기다리던 인코딩은 해시가 끝날 때 저장된다. 바로 닫아 뒤 작업이 취소돼도 글을 맞춘다.
#[test]
fn closing_right_after_the_hash_still_rewrites() {
    let world = World::new();
    let book = world.add("달.txt", &story("달", "하나"));
    let held = world.hold_jobs();
    let reader = Arc::clone(&world.reader);
    let closing = Arc::new(Mutex::new(None));
    let to_close = Arc::clone(&closing);
    let (sender, closed) = mpsc::channel();
    let opened = world.reader.open(&world.jobs, book, move |event| {
        if matches!(event, Event::Identity(Identity::Same { .. })) {
            reader.close(to_close.lock().unwrap().unwrap());
            sender.send(()).unwrap();
        }
    });
    let Ok(Opened::Ready(ready)) = opened else {
        panic!("열지 못했다");
    };
    *closing.lock().unwrap() = Some(ready.session);
    let start = ready.segment.range.start;
    let added = world.reader.add_bookmark(ready.session, start, ready.place);
    added.unwrap();
    world.set(ready.session, "GBK");

    drop(held);
    closed.recv_timeout(STUCK).unwrap();
    finish_jobs(&world.jobs);

    let (again, _events) = world.open(book);
    assert_eq!(again.encoding.name(), "GBK");
    world.assert_texts(again.session, book, true);
}

/// 다른 창이 다르게 읽고 있어도 글은 책에 저장한 읽는 방법을 따른다.
#[test]
fn text_follows_the_stored_choice_not_the_session() {
    let world = World::new();
    let (book, first, _events) = world.open_marked();
    let (second, _second_events) = world.open(book);

    world.set(first.session, "GBK");
    // 이 세션이 보기에는 그대로지만 저장한 것은 바뀐다.
    world.set(second.session, "UTF-8");
    finish_jobs(&world.jobs);
    world.assert_texts(second.session, book, true);

    world.set(first.session, "Big5");
    let unwrapped = world.reader.set_unwrap(&world.jobs, second.session, false);
    unwrapped.unwrap();
    finish_jobs(&world.jobs);
    let (third, _third_events) = world.open(book);
    assert_eq!((third.encoding.name(), third.unwrap), ("Big5", false));
    world.assert_texts(third.session, book, true);
}

/// 바꾸는 것과 겹친 북마크는 새 글로 들어가거나 거절된다.
#[test]
fn bookmark_added_while_changing_never_keeps_the_old_text() {
    let world = World::new();
    let (book, ready, _events) = world.open_marked();
    world.run("DELETE FROM bookmark");
    let done = Arc::new(AtomicBool::new(false));
    let adding = {
        let (reader, done) = (Arc::clone(&world.reader), Arc::clone(&done));
        let session = ready.session;
        thread::spawn(move || {
            let mut unit = 0;
            while !done.load(Ordering::Relaxed) {
                unit = (unit + 1) % 6;
                let place = Place { paragraph: 3, unit };
                // 조각이 바뀐 뒤면 거절된다.
                let _ = reader.add_bookmark(session, 0, place);
            }
        })
    };
    for _ in 0..40 {
        for encoding in ["GBK", "UTF-8"] {
            world.set(ready.session, encoding);
        }
        finish_jobs(&world.jobs);
    }
    done.store(true, Ordering::Relaxed);
    adding.join().unwrap();
    finish_jobs(&world.jobs);

    world.assert_texts(ready.session, book, true);
}

#[test]
fn wrong_choice_does_not_rewrite_the_other_book() {
    let world = World::new();
    let text = story("달", "하나");
    let moon = world.known("달.txt", &text, 5);
    let star = world.known("별.txt", &story("달", "둘"), 9);
    for book in [moon, star] {
        world.mark(book, 700);
    }
    let copy = world.add("사본.txt", &text);
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(copy);
    let ready = world.choose(session, Pick::Book(star));
    world.set(ready.session, "GBK");
    drop(held);
    events.identity();
    finish_jobs(&world.jobs);

    world.assert_texts(ready.session, moon, true);
    let kept = world.reader.bookmarks(star).unwrap();
    assert_eq!(kept[0].snippet.expose(), "", "잘못 고른 책의 글을 바꿨다");
}

/// 합쳐진 책에 저장된 인코딩과 다르게 읽는 중에 넣은 북마크다. 저장된 것을 다시 골라도 새 글로 맞춘다.
#[test]
fn choosing_the_stored_encoding_again_rewrites_what_was_added_meanwhile() {
    let world = World::new();
    let text = story("달", "하나");
    let moon = world.known("달.txt", &text, 5);
    let (ready, _events) = world.open(moon);
    world.set(ready.session, "GBK");
    finish_jobs(&world.jobs);
    world.reader.close(ready.session);
    world.known("별.txt", &story("달", "둘"), 9);
    let copy = world.add("사본.txt", &text);
    let (session, _, events) = world.open_choosing(copy);
    let ready = world.choose(session, Pick::New);
    assert!(matches!(events.identity(), Identity::Merged { book, .. } if book == moon));
    assert_eq!(ready.encoding.name(), "UTF-8", "저장된 것과 다르게 읽는다");
    let start = ready.segment.range.start;
    let added = world.reader.add_bookmark(ready.session, start, ready.place);
    added.unwrap();
    world.assert_texts(ready.session, moon, true);

    world.set(ready.session, "GBK");
    finish_jobs(&world.jobs);

    world.assert_texts(ready.session, moon, true);
    assert_eq!(told(&events), 1);
}

/// 더하는 쪽이 조각을 읽고 저장소를 기다리는 사이에 읽는 방법이 바뀐다. 새 글을 만들 목록에는 이
/// 북마크가 없었으므로 옛 글로 넣으면 그대로 남는다.
#[test]
fn bookmark_that_waited_through_a_change_is_refused() {
    let world = World::new();
    let book = world.add("달.txt", &story("달", "하나"));
    let (ready, events) = world.open(book);
    events.identity();
    let old = snippet(&ready.segment, ready.place);
    let store = world.reader.dbs.store.lock().unwrap();
    let adding = {
        let (reader, session, place) = (Arc::clone(&world.reader), ready.session, ready.place);
        thread::spawn(move || reader.add_bookmark(session, 0, place).is_ok())
    };
    // 늦게 시작해 바뀐 뒤에 읽으면 새 글이라 그때도 옛 글은 남지 않는다.
    thread::sleep(Duration::from_millis(200));
    let changed = world.reader.reading(ready.session, |reading| {
        reading.format = reading.format.keep_lines();
        reading.format.encoding = encoding_rs::GBK;
        reading.sent.clear();
    });
    changed.unwrap();
    drop(store);
    adding.join().unwrap();

    let marks = world.reader.bookmarks(book).unwrap();
    assert!(marks.iter().all(|mark| mark.snippet != old), "{marks:?}");
}

/// 바꾸는 사이에 읽고 있던 옛 글의 조각이 늦게 와도, 화면의 자리를 그것으로 바꾸지 않는다.
#[test]
fn old_segment_that_comes_late_is_not_used() {
    let world = World::new();
    let book = world.add("달.txt", &story("달", "하나"));
    let (ready, events) = world.open(book);
    events.identity();
    let (old, _) = world.reader.seek(ready.session, Target::End).unwrap();
    let place = Place {
        paragraph: 1,
        unit: 3,
    };
    let wrong = old.byte_at(place);
    let format = world
        .reader
        .reading(ready.session, |reading| reading.format);
    let format = format.unwrap();
    world.set(ready.session, "GBK");

    let late = world.reader.reading(ready.session, |reading| {
        reading.remember(old.clone(), format);
    });
    late.unwrap();

    let saved = world
        .reader
        .save_position(ready.session, old.range.start, place)
        .ok();
    assert!(wrong.is_some());
    assert_ne!(saved, wrong, "옛 글로 센 바이트를 저장했다");
}

/// 확인한 것을 알리는 사이에 인코딩을 바꾼다. 옛 색인은 이미 다 만들었다.
#[test]
fn old_index_that_ends_late_is_not_used() {
    let world = World::new();
    let book = world.add("달.txt", &story("달", "하나"));
    let held = world.hold_jobs();
    let jobs = Arc::new(JobRunner::new().unwrap());
    let release: Vec<mpsc::Sender<()>> = (0..2)
        .map(|_| {
            let (release, wait) = mpsc::channel::<()>();
            jobs.spawn(move || wait.recv_timeout(STUCK).is_err());
            release
        })
        .collect();
    let (reader, changing) = (Arc::clone(&world.reader), Arc::clone(&jobs));
    let ready_count = Arc::new(Mutex::new(0));
    let count = Arc::clone(&ready_count);
    let opened = world
        .reader
        .open(&world.jobs, book, move |event| match event {
            Event::Identity(_) => {
                // 새 색인은 붙잡힌 다른 실행기에 맡겨 끝나지 않는다.
                let session = SessionId(1);
                reader.set_encoding(&changing, session, "GBK").unwrap();
            }
            Event::IndexReady(_) => *count.lock().unwrap() += 1,
            _ => {}
        });
    let Ok(Opened::Ready(ready)) = opened else {
        panic!("열지 못했다");
    };
    assert_eq!(ready.session, SessionId(1));

    drop(held);
    finish_jobs(&world.jobs);

    assert_eq!(*ready_count.lock().unwrap(), 0, "옛 색인을 알렸다");
    assert!(world.reader.toc(ready.session).unwrap().is_none());
    drop(release);
    finish_jobs(&jobs);
    assert_eq!(*ready_count.lock().unwrap(), 1);
    assert!(world.reader.toc(ready.session).unwrap().is_some());
}
