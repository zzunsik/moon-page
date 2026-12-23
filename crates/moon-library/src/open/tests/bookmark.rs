//! 북마크(MARK-01, MARK-03).

use std::fs;
use std::time::SystemTime;

use moon_text::segment::{Place, Segment};

use super::{
    Direction, Identity, OpenError, Pick, Ready, SessionId, World, byte_of,
    fresh_with_two_candidates, story,
};
use crate::open::Target;
use crate::store::{BookId, Bookmark, StoreError};

/// `needle`이 있는 자리.
fn place_in(segment: &Segment, needle: &str) -> Place {
    let mut paragraphs = segment.paragraphs.iter().enumerate();
    let found = paragraphs.find_map(|(paragraph, one)| {
        let unit = one.text[..one.text.find(needle)?].encode_utf16().count();
        Some(Place { paragraph, unit })
    });
    found.expect("조각에 없는 글이다")
}

impl World {
    /// 처음 보인 조각에서 `needle`이 있는 자리에 북마크를 더한다.
    fn add_mark(&self, ready: &Ready, needle: &str) -> Bookmark {
        let place = place_in(&ready.segment, needle);
        self.reader
            .add_bookmark(ready.session, ready.segment.range.start, place)
            .unwrap()
    }

    /// 서재에서 뺀다.
    fn take_out(&self, book: BookId, delete_history: bool) {
        let mut store = self.reader.dbs.store.lock().unwrap();
        store.remove(book, delete_history).unwrap();
    }

    /// 원본의 내용과 수정 시각.
    fn original(&self, name: &str) -> (Vec<u8>, SystemTime) {
        let path = self.path(name);
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        (fs::read(&path).unwrap(), modified)
    }

    /// 목록의 바이트와 글.
    fn listed(&self, book: BookId) -> Vec<(u64, String)> {
        let marks = self.reader.bookmarks(book).unwrap();
        marks
            .into_iter()
            .map(|mark| (mark.byte, mark.snippet.expose().clone()))
            .collect()
    }
}

#[test]
fn bookmarks_are_added_listed_in_book_order_and_removed() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.known("달.txt", &text, 0);
    let before = world.original("달.txt");
    let (ready, _events) = world.open(book);

    let later = world.add_mark(&ready, "200번째 등불이");
    let first = world.add_mark(&ready, "제1화");
    let expected = [
        (
            0,
            "제1화 달 달 1번째 등불이 천천히 꺼졌다. 달 2번째 등불이 천천히 꺼".to_owned(),
        ),
        (
            byte_of(&text, "200번째 등불이"),
            "200번째 등불이 천천히 꺼졌다. 달 201번째 등불이 천천히 꺼졌다. ".to_owned(),
        ),
    ];
    let expected = expected.map(|(byte, text)| (byte, text.trim().to_owned()));
    assert_eq!(world.listed(book), expected);
    assert_eq!(
        world.reader.bookmarks(book).unwrap(),
        [first.clone(), later.clone()]
    );

    world.reader.remove_bookmark(first.id).unwrap();
    // 이미 지운 것을 또 지워도 다른 북마크는 그대로다.
    world.reader.remove_bookmark(first.id).unwrap();
    assert_eq!(world.reader.bookmarks(book).unwrap(), [later]);
    assert!(world.original("달.txt") == before, "원본이 바뀌었다");
}

#[test]
fn same_byte_keeps_the_first_bookmark() {
    let world = World::new();
    let book = world.known("달.txt", &story("달", "하나"), 0);
    let (ready, _events) = world.open(book);

    let first = world.add_mark(&ready, "달 3번째");
    let again = world.add_mark(&ready, "달 3번째");

    assert_eq!(again, first);
    assert_eq!(world.reader.bookmarks(book).unwrap(), [first]);
}

#[test]
fn last_place_of_the_book_is_filled_with_the_text_before_it() {
    let world = World::new();
    let text = "제1화 등대\n\n밤이 깊어 바람이 불자 등대의 불빛이 흔들렸고 🌙 달이 떴다.\n\n끝.\n";
    let book = world.known("짧은 글.txt", text, 0);
    let (ready, _events) = world.open(book);

    let end = world.add_mark(&ready, "끝.");

    assert_eq!(end.byte, byte_of(text, "끝."));
    let whole = "제1화 등대 밤이 깊어 바람이 불자 등대의 불빛이 흔들렸고 🌙 달이 떴다. 끝.";
    let last: String = whole.chars().skip(whole.chars().count() - 40).collect();
    assert_eq!(end.snippet.expose(), last.trim());
}

#[test]
fn text_starts_at_the_place_even_after_an_emoji() {
    let world = World::new();
    let text = format!(
        "제1화 등대\n\n🌙🌙 달이 떴다. {}\n",
        "밤이 깊었다. ".repeat(20)
    );
    let book = world.known("달.txt", &text, 0);
    let (ready, _events) = world.open(book);

    let mark = world.add_mark(&ready, "달이 떴다");

    assert_eq!(mark.byte, byte_of(&text, "달이 떴다"));
    let snippet = mark.snippet.expose();
    assert!(snippet.starts_with("달이 떴다. 밤이"), "{snippet}");
}

#[test]
fn place_that_was_never_shown_or_a_closed_session_adds_nothing() {
    let world = World::new();
    let book = world.known("달.txt", &story("달", "하나"), 0);
    let (ready, _events) = world.open(book);
    let place = |paragraph| Place { paragraph, unit: 0 };

    let nowhere = world.reader.add_bookmark(ready.session, 0, place(99_999));
    assert!(
        matches!(nowhere, Err(OpenError::NoSuchPlace)),
        "{nowhere:?}"
    );
    let stranger = world.reader.add_bookmark(SessionId(99), 0, place(0));
    assert!(
        matches!(stranger, Err(OpenError::NoSuchSession)),
        "{stranger:?}"
    );
    // 읽는 사이 기록까지 지운 책이다.
    world.take_out(book, true);
    let deleted = world.reader.add_bookmark(ready.session, 0, place(0));
    assert!(
        matches!(deleted, Err(OpenError::Store(StoreError::NoSuchBook))),
        "{deleted:?}"
    );
    assert_eq!(world.listed(book), []);
}

#[test]
fn places_of_bytes_match_the_places_they_came_from() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.known("달.txt", &text, 0);
    let (ready, events) = world.open(book);
    events.finish();
    let needles = ["제1화", "200번째 등불이", "7번째 등불이"];
    let bytes = needles.map(|needle| byte_of(&text, needle));
    let expected = needles.map(|needle| place_in(&ready.segment, needle));
    let start = ready.segment.range.start;

    assert_eq!(
        world.reader.places(ready.session, start, &bytes).unwrap(),
        expected
    );
    assert_eq!(world.reader.places(ready.session, start, &[]).unwrap(), []);
    let outside = world
        .reader
        .places(ready.session, start, &[0, text.len() as u64 + 1]);
    assert!(
        matches!(outside, Err(OpenError::NoSuchPlace)),
        "{outside:?}"
    );
}

#[test]
fn bookmark_in_a_segment_sent_long_ago_is_still_added() {
    let world = World::new();
    let chapters: Vec<String> = (1..=30)
        .map(|chapter| format!("제{chapter}화\n\n{chapter}번째 밤이 지났다.\n\n"))
        .collect();
    let text = chapters.concat();
    let book = world.known("달.txt", &text, 0);
    let (first, events) = world.open(book);
    events.finish();
    let (second, place) = world
        .reader
        .seek(first.session, Target::Chapter(1))
        .unwrap();
    let mut from = second.range.end;
    for _ in 0..20 {
        let next = world.reader.segment(first.session, from, Direction::Next);
        from = next.unwrap().unwrap().range.end;
    }

    let added = world
        .reader
        .add_bookmark(first.session, second.range.start, place);

    assert_eq!(added.unwrap().byte, byte_of(&text, "제2화"));
}

// 책이 바뀌는 갈래

#[test]
fn unconfirmed_book_takes_bookmarks_and_merging_carries_them() {
    let (world, [moon, _, fresh]) = fresh_with_two_candidates();
    let text = fs::read_to_string(world.path("새것.txt")).unwrap();
    let (same, other) = (byte_of(&text, "달 3번째"), byte_of(&text, "달 9번째"));
    world.mark(moon, i64::try_from(same).unwrap());
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    let ready = world.choose(session, Pick::New);
    world.add_mark(&ready, "달 3번째");
    let mine = world.add_mark(&ready, "달 9번째");
    assert_eq!(
        world.listed(ready.book).len(),
        2,
        "확인하기 전에도 저장한다"
    );
    drop(held);

    assert!(matches!(events.identity(), Identity::Merged { book, .. } if book == moon));

    let marks = world.reader.bookmarks(moon).unwrap();
    let bytes: Vec<u64> = marks.iter().map(|mark| mark.byte).collect();
    assert_eq!(bytes, [same, other], "두 벌이 남고 같은 바이트는 하나다");
    assert_eq!(marks[0].snippet.expose(), "", "있던 것을 남긴다");
    assert_eq!(marks[1], mine);
    assert_eq!(world.listed(fresh), []);
    // 합친 뒤에 더한 것은 남은 책의 것이다.
    world.add_mark(&ready, "제1화");
    assert_eq!(world.listed(moon).len(), 3);
}

#[test]
fn bookmarks_made_on_a_wrong_choice_stay_with_it() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    let ready = world.choose(session, Pick::Book(star));
    let mark = world.add_mark(&ready, "달 3번째");
    drop(held);

    assert!(matches!(events.identity(), Identity::Merged { book, .. } if book == moon));

    assert_eq!(world.reader.bookmarks(star).unwrap(), [mark]);
    assert_eq!(world.listed(moon), []);
}

#[test]
fn new_edition_keeps_the_byte_and_the_old_text() {
    let world = World::new();
    let text = story("달", "하나");
    let book = world.known("달.txt", &text, 0);
    let (ready, _events) = world.open(book);
    let mark = world.add_mark(&ready, "달 3번째");
    world.reader.close(ready.session);
    // 앞 64KB 뒤에서만 달라지면 같은 책의 새 판이다. 앞의 글은 DB에서 다르게 만든다.
    world.write("달.txt", &story("달", "둘"));
    world.run("UPDATE bookmark SET snippet = '사라진 문장'");
    world.save_position(book, 0);

    let (ready, events) = world.open(book);
    assert_eq!(events.identity(), Identity::NewEdition { book });

    let listed = world.listed(book);
    assert_eq!(listed, [(mark.byte, "사라진 문장".to_owned())]);
    let (segment, place) = world
        .reader
        .seek(ready.session, Target::Byte(mark.byte))
        .unwrap();
    assert_eq!(
        segment.byte_at(place),
        Some(mark.byte),
        "저장한 바이트로 간다"
    );
}

#[test]
fn removed_book_keeps_its_bookmarks_unless_the_history_is_deleted() {
    for (delete_history, expected) in [(false, 1), (true, 0)] {
        let world = World::new();
        let text = story("달", "하나");
        let book = world.known("달.txt", &text, 0);
        let (ready, events) = world.open(book);
        events.finish();
        world.add_mark(&ready, "달 3번째");
        world.reader.close(ready.session);

        world.take_out(book, delete_history);
        let again = world.add("다시 넣은 달.txt", &text);
        let (ready, _events) = world.open(again);

        assert_eq!(
            world.listed(ready.book).len(),
            expected,
            "기록도 지움: {delete_history}"
        );
    }
}

#[test]
fn thousand_bookmarks_are_listed_in_order() {
    let world = World::new();
    let book = world.known("달.txt", &story("달", "하나"), 0);
    for byte in (0..1000).rev() {
        world.mark(book, byte);
    }
    let bytes: Vec<u64> = world.listed(book).iter().map(|(byte, _)| *byte).collect();
    assert_eq!(bytes, (0..1000).collect::<Vec<u64>>());
}

#[test]
fn failed_write_adds_nothing_and_can_be_tried_again() {
    let world = World::new();
    let book = world.known("달.txt", &story("달", "하나"), 0);
    let (ready, _events) = world.open(book);
    super::fail_on(&world, ("bookmark", "INSERT"));
    let start = ready.segment.range.start;
    let failed = world.reader.add_bookmark(ready.session, start, ready.place);
    assert!(matches!(failed, Err(OpenError::Store(_))), "{failed:?}");
    assert_eq!(world.listed(book), []);

    world.run("DROP TRIGGER fail;");
    let added = world
        .reader
        .add_bookmark(ready.session, start, ready.place)
        .unwrap();
    assert_eq!(world.reader.bookmarks(book).unwrap(), [added]);
}

/// 글은 로그에 찍어도 가려진다.
#[test]
fn snippet_is_hidden_when_printed() {
    let world = World::new();
    let book = world.known("달.txt", &story("달", "하나"), 0);
    let (ready, _events) = world.open(book);
    let printed = format!("{:?}", world.add_mark(&ready, "달 3번째"));
    assert!(!printed.contains("등불"), "{printed}");
}
