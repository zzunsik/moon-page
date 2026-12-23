//! 책 안 본문 검색(SEARCH-01, SEARCH-02).

use std::fs;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::time::Duration;

use moon_text::search::{Hit, QueryError};

use super::{OpenError, STUCK, SessionId, World, byte_of, story};
use crate::open::{MAX_HITS, SearchEvent, SearchId, Target};
use crate::store::{BookId, StoreError};

struct Search {
    id: SearchId,
    events: Receiver<SearchEvent<StoreError>>,
}

impl World {
    /// 확인을 마친 책을 연다. 색인이 끝날 때까지 기다린다.
    fn open_indexed(&self, book: BookId) -> SessionId {
        let (ready, events) = self.open(book);
        events.finish();
        ready.session
    }

    fn try_search(&self, session: SessionId, query: &str) -> Result<Search, OpenError<StoreError>> {
        self.search_as(next_order(), session, query)
    }

    /// 화면에서 `order`번째로 누른 검색을 지금 받는다.
    fn search_as(
        &self,
        order: u64,
        session: SessionId,
        query: &str,
    ) -> Result<Search, OpenError<StoreError>> {
        let (sender, events) = mpsc::channel();
        let id = self
            .reader
            .search(&self.jobs, session, query, order, move |event| {
                let _ = sender.send(event);
            })?;
        Ok(Search { id, events })
    }

    fn search(&self, session: SessionId, query: &str) -> Search {
        self.try_search(session, query).unwrap()
    }
}

impl Search {
    /// 끝날 때까지 온 결과와 마지막 알림. 마지막 뒤에는 아무것도 오지 않아야 한다.
    fn finish(&self) -> (Vec<Hit>, SearchEvent<StoreError>) {
        let mut hits = Vec::new();
        loop {
            match self
                .events
                .recv_timeout(STUCK)
                .expect("검색이 끝나지 않았다")
            {
                SearchEvent::Hits(found) => hits.extend(found.expose().clone()),
                SearchEvent::Progress(_) => {}
                last => {
                    let after = self.events.recv_timeout(Duration::from_millis(50));
                    assert!(after.is_err(), "끝난 뒤에 {after:?}가 왔다");
                    return (hits, last);
                }
            }
        }
    }
}

/// 부를 때마다 커지는 순번.
fn next_order() -> u64 {
    static LAST: AtomicU64 = AtomicU64::new(0);
    LAST.fetch_add(1, Ordering::Relaxed) + 1
}

/// 결과가 `count`개인 글.
fn text_with(count: usize) -> String {
    "달이 떴다.\n".repeat(count)
}

#[test]
fn hits_arrive_in_book_order_with_their_bytes() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.known("달.txt", &text, 0);
    let before = fs::read(world.path("달.txt")).unwrap();
    let session = world.open_indexed(book);

    let (hits, last) = world.search(session, "번째 종이").finish();

    let expected: Vec<u64> = text
        .match_indices("번째 종이")
        .map(|(at, _)| at as u64)
        .collect();
    let bytes: Vec<u64> = hits.iter().map(|hit| hit.byte).collect();
    assert_eq!((bytes.len(), bytes), (40, expected));
    assert_eq!(hits[7].before, "하나 뒤로 7");
    assert_eq!(hits[7].after, " 울렸다.");
    assert!(
        matches!(
            last,
            SearchEvent::Done {
                total: 40,
                truncated: false
            }
        ),
        "{last:?}"
    );
    // 고른 결과로 옮기면 그 글의 자리다.
    let (segment, place) = world
        .reader
        .seek(session, Target::Byte(hits[7].byte))
        .unwrap();
    assert_eq!(segment.byte_at(place), Some(hits[7].byte));
    assert!(fs::read(world.path("달.txt")).unwrap() == before);
}

#[test]
fn search_works_before_the_index_is_ready() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.known("달.txt", &text, 0);
    let mut held = world.hold_jobs();
    let (ready, events) = world.open(book);
    // 색인이 앞에 줄을 섰다. 스레드 하나만 풀면 색인 뒤에 검색이 돈다. 둘 다 앞의 것을 기다리지 않는다.
    let search = world.search(ready.session, "7번째 종이");
    assert!(world.reader.toc(ready.session).unwrap().is_none());
    held.pop();

    let (hits, _) = search.finish();

    assert_eq!(hits[0].byte, byte_of(&text, "7번째 종이"));
    events.finish();
}

#[test]
fn ten_thousandth_hit_is_kept_and_the_next_one_stops_the_search() {
    let world = World::new();
    for (count, truncated) in [(MAX_HITS, false), (MAX_HITS + 1, true)] {
        let book = world.known(&format!("달 {count}.txt"), &text_with(count), 0);
        let session = world.open_indexed(book);
        let (hits, last) = world.search(session, "달").finish();
        assert_eq!(hits.len(), MAX_HITS);
        let SearchEvent::Done {
            total,
            truncated: stopped,
        } = last
        else {
            panic!("{last:?}")
        };
        assert_eq!((total, stopped), (MAX_HITS, truncated), "결과 {count}개");
    }
}

#[test]
fn refused_query_leaves_the_running_search_alone() {
    let world = World::new();
    let book = world.known("달.txt", &story("달", "하나"), 0);
    let session = world.open_indexed(book);
    let held = world.hold_jobs();
    let running = world.search(session, "종이");

    let refused = |query: &str| world.try_search(session, query).err();
    let empty = refused(" \u{3000}\t");
    assert!(
        matches!(empty, Some(OpenError::Query(QueryError::Empty))),
        "{empty:?}"
    );
    let long = refused(&"🌙".repeat(1_001));
    assert!(
        matches!(long, Some(OpenError::Query(QueryError::TooLong))),
        "{long:?}"
    );
    let stranger = world.try_search(SessionId(99), "종이").err();
    assert!(
        matches!(stranger, Some(OpenError::NoSuchSession)),
        "{stranger:?}"
    );
    drop(held);

    assert_eq!(running.finish().0.len(), 40);
    // 상한까지는 받는다.
    let longest = world.search(session, &"🌙".repeat(1_000));
    assert_eq!(longest.finish().0, []);
}

#[test]
fn new_search_cancels_the_one_before_it() {
    let world = World::new();
    let book = world.known("달.txt", &story("달", "하나"), 0);
    let session = world.open_indexed(book);
    let held = world.hold_jobs();
    let first = world.search(session, "종이");
    let second = world.search(session, "등불이");
    // 앞 검색의 번호로 늦게 취소해도 새 검색은 그대로다.
    world.reader.cancel_search(first.id);
    drop(held);

    let (hits, last) = first.finish();
    assert!(
        hits.is_empty() && matches!(last, SearchEvent::Cancelled),
        "{last:?}"
    );
    assert!(!second.finish().0.is_empty());
}

#[test]
fn search_pressed_later_wins_even_if_it_arrives_first() {
    let world = World::new();
    let book = world.known("달.txt", &story("달", "하나"), 0);
    let session = world.open_indexed(book);
    let other = world.known("별.txt", &story("별", "둘"), 0);
    let other = world.open_indexed(other);
    let held = world.hold_jobs();
    // 셋을 차례로 눌렀는데 셋째가 먼저 왔다.
    let third = world.search_as(3, session, "종이").unwrap();
    let late = [1, 2].map(|order| world.search_as(order, session, "등불이").unwrap());
    // 다른 책에서 매긴 순번과는 견주지 않는다.
    let elsewhere = world.search_as(1, other, "종이").unwrap();
    drop(held);

    let (hits, last) = third.finish();
    assert_eq!(hits.len(), 40, "{last:?}");
    assert!(matches!(last, SearchEvent::Done { .. }), "{last:?}");
    for search in late {
        let (hits, last) = search.finish();
        assert!(
            hits.is_empty() && matches!(last, SearchEvent::Cancelled),
            "{last:?}"
        );
    }
    assert_eq!(elsewhere.finish().0.len(), 40);

    // 받지 않은 검색어의 순번은 쓰지 않는다.
    assert!(world.search_as(9, session, " ").is_err());
    let next = world.search_as(4, session, "종이").unwrap();
    assert_eq!(next.finish().0.len(), 40);
}

#[test]
fn search_stops_in_the_middle_when_cancelled_or_closed() {
    let stops: [fn(&World, SessionId, SearchId); 3] = [
        |world, _, search| world.reader.cancel_search(search),
        |world, session, _| world.reader.close(session),
        |world, session, _| drop(world.search(session, "등불")),
    ];
    for stop in stops {
        let world = World::new();
        let book = world.known("달.txt", &text_with(MAX_HITS), 0);
        let session = world.open_indexed(book);
        // 첫 결과를 받은 순간 검색을 붙잡아 두고 멈추게 한다.
        let (arrived, first) = mpsc::channel();
        let (release, held) = mpsc::channel::<()>();
        let (sender, events) = mpsc::channel();
        let id = world
            .reader
            .search(&world.jobs, session, "달", next_order(), move |event| {
                let is_first = matches!(event, SearchEvent::Hits(_));
                let _ = sender.send(event);
                if is_first && arrived.send(()).is_ok() {
                    let _ = held.recv_timeout(STUCK);
                }
            })
            .unwrap();
        first.recv_timeout(STUCK).unwrap();
        stop(&world, session, id);
        drop((release, first));

        let (hits, last) = Search { id, events }.finish();

        assert!(matches!(last, SearchEvent::Cancelled), "{last:?}");
        assert_eq!(hits.len(), 1, "멈춘 뒤에는 결과를 보내지 않는다");
    }
}

#[test]
fn file_changed_or_gone_ends_the_search_with_its_reason() {
    type Change = (&'static str, fn(&World));
    let changes: [Change; 2] = [
        ("바뀜", |world| world.write("달.txt", "달이 졌다.")),
        ("사라짐", |world| {
            fs::remove_file(world.path("달.txt")).unwrap();
        }),
    ];
    for (name, change) in changes {
        // 검색이 시작하기 전.
        let world = World::new();
        let book = world.known("달.txt", &text_with(3), 0);
        let session = world.open_indexed(book);
        change(&world);
        let (hits, last) = world.search(session, "달").finish();
        assert!(hits.is_empty() && is_file_problem(name, &last), "{last:?}");

        // 찾는 동안.
        let world = Arc::new(World::new());
        let book = world.known("달.txt", &text_with(3), 0);
        let session = world.open_indexed(book);
        let (sender, events) = mpsc::channel();
        let inside = Arc::clone(&world);
        let on_event = move |event| {
            if matches!(event, SearchEvent::Progress(_)) {
                change(&inside);
            }
            let _ = sender.send(event);
        };
        let id = world
            .reader
            .search(&world.jobs, session, "달", next_order(), on_event)
            .unwrap();
        let (_, last) = Search { id, events }.finish();
        assert!(is_file_problem(name, &last), "{name}: {last:?}");
    }
}

fn is_file_problem(name: &str, last: &SearchEvent<StoreError>) -> bool {
    match last {
        SearchEvent::Failed(Some(OpenError::FileChanged)) => name == "바뀜",
        SearchEvent::Failed(Some(OpenError::File(_))) => name == "사라짐",
        _ => false,
    }
}

/// 결과를 로그에 찍어도 가려진다.
#[test]
fn hits_are_hidden_when_printed() {
    let world = World::new();
    let book = world.known("달.txt", &text_with(3), 0);
    let search = world.search(world.open_indexed(book), "달");
    let events: Vec<String> = search
        .events
        .iter()
        .take(3)
        .map(|event| format!("{event:?}"))
        .collect();
    assert!(events.iter().any(|event| event.contains("Hits")));
    assert!(!events.concat().contains("떴다"), "{events:?}");
}
