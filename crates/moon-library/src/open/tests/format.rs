//! 인코딩과 하드 랩 풀기 바꾸기(OPEN-07, OPEN-08).

use std::fs;
use std::sync::mpsc;
use std::time::Duration;

use encoding_rs::{EUC_KR, GBK, UTF_8, UTF_16LE};
use moon_text::segment::Segment;

use super::{
    Event, Events, Identity, OpenError, Opened, Pick, Ready, SessionId, World, dump, finish_jobs,
    story,
};
use crate::open::{SearchEvent, Target};
use crate::store::{BookId, LibrarySort};

const HEAD: &str = "제1화 새벽";

/// 장이 둘이고 글자 수로 줄을 끊은 지어낸 글.
fn wrapped() -> String {
    let line = "가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허고노";
    let body = format!("{line}\n{line}\n{line}\n끝났다.\n\n").repeat(8);
    format!("{HEAD}\n\n{body}제2화 저녁\n\n{body}")
}

fn cp949(text: &str) -> Vec<u8> {
    let (bytes, _, failed) = EUC_KR.encode(text);
    assert!(!failed);
    bytes.into_owned()
}

fn first_text(segment: &Segment) -> &str {
    &segment.paragraphs[0].text
}

type Row = (Option<String>, Option<bool>);

impl World {
    fn add_bytes(&self, name: &str, bytes: &[u8]) -> BookId {
        let book = self.add(name, "");
        fs::write(self.path(name), bytes).unwrap();
        book
    }

    fn overrides(&self, book: BookId) -> Row {
        self.sql(|conn| {
            conn.query_row(
                "SELECT encoding_override, unwrap_override FROM book WHERE id = ?1",
                [book.0],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap()
        })
    }

    fn set_encoding(&self, session: SessionId, encoding: &str) -> Segment {
        let changed = self.reader.set_encoding(&self.jobs, session, encoding);
        changed.unwrap().0
    }

    fn set_unwrap(&self, session: SessionId, unwrap: bool) -> Segment {
        let changed = self.reader.set_unwrap(&self.jobs, session, unwrap);
        changed.unwrap().0
    }

    fn written(&self, book: BookId) -> (u64, String) {
        self.reader.flush().unwrap();
        self.sql(|conn| {
            conn.query_row(
                "SELECT byte, anchor FROM reading_position WHERE book_id = ?1",
                [book.0],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap()
        })
    }

    fn snippets(&self, book: BookId) -> Vec<(u64, String)> {
        // 읽는 방법을 바꾸면 뒤에서 고친다.
        finish_jobs(&self.jobs);
        let marks = self.reader.bookmarks(book).unwrap();
        let shown = marks.into_iter();
        shown
            .map(|mark| (mark.byte, mark.snippet.expose().clone()))
            .collect()
    }

    fn toc_titles(&self, session: SessionId) -> Vec<String> {
        let toc = self.reader.toc(session).unwrap().expect("목차가 없다");
        toc.entries
            .iter()
            .map(|entry| entry.title.clone())
            .collect()
    }

    /// 책의 첫 조각.
    fn start_of(&self, session: SessionId) -> Segment {
        self.reader.seek(session, Target::Start).unwrap().0
    }

    /// 확인까지 끝난 책을 연다.
    fn open_confirmed(&self, book: BookId) -> (Ready, Events) {
        let (ready, events) = self.open(book);
        assert!(!events.finish().failed);
        (ready, events)
    }
}

#[test]
fn chosen_encoding_and_unwrap_are_used_when_opened_again() {
    let world = World::new();
    let bytes = cp949(&wrapped());
    let book = world.add_bytes("달.txt", &bytes);
    let (ready, events) = world.open_confirmed(book);
    assert_eq!((ready.encoding, ready.unwrap), (EUC_KR, true));
    let joined = world.start_of(ready.session).paragraphs.len();
    assert_eq!(world.overrides(book), (None, None));

    let garbled = world.set_encoding(ready.session, "GBK");
    assert_ne!(first_text(&garbled), HEAD);
    events.finish();
    let lines = world.set_unwrap(ready.session, false);
    assert!(lines.paragraphs.len() > joined, "줄마다 문단이다");
    world.reader.close(ready.session);

    assert_eq!(world.overrides(book), (Some("GBK".to_owned()), Some(false)));
    let (again, _) = world.open(book);
    assert_eq!((again.encoding, again.unwrap), (GBK, false));
    assert_eq!(first_text(&again.segment), first_text(&lines));

    let restored = world.set_encoding(again.session, "EUC-KR");
    assert_eq!(first_text(&restored), HEAD);
    world.set_unwrap(again.session, true);
    world.reader.close(again.session);
    let (last, _) = world.open(book);
    assert_eq!(first_text(&last.segment), HEAD);
    assert_eq!(last.segment.paragraphs.len(), joined);
    assert_eq!(fs::read(world.path("달.txt")).unwrap(), bytes, "원본");
}

#[test]
fn unwrap_off_shows_each_source_line_as_a_paragraph() {
    let world = World::new();
    let book = world.known("달.txt", &wrapped(), 0);
    let (ready, _events) = world.open_confirmed(book);
    let texts = |segment: &Segment| -> Vec<String> {
        let paragraphs = segment.paragraphs.iter();
        paragraphs.map(|each| each.text.clone()).collect()
    };
    let source = wrapped();
    let first_chapter = source.split("제2화").next().unwrap();
    let lines: Vec<&str> = first_chapter
        .lines()
        .filter(|one| !one.is_empty())
        .collect();

    let kept = texts(&world.set_unwrap(ready.session, false));
    let joined = texts(&world.set_unwrap(ready.session, true));

    assert_eq!(kept[..lines.len()], lines);
    assert_eq!(
        joined[1],
        lines[1..5].concat(),
        "이으면 네 줄이 한 문단이다"
    );
}

/// 읽던 바이트가 새 인코딩에서 글자 가운데가 되어도 되풀이해 바꾸면 처음 바이트로 돌아온다.
#[test]
fn position_and_bookmarks_stay_on_the_same_bytes() {
    let text = wrapped();
    for (source, bytes) in [
        ("UTF-8", text.clone().into_bytes()),
        ("EUC-KR", cp949(&text)),
    ] {
        // 첫 장의 제목에서 한 글자씩 뒤. 두 바이트와 세 바이트 글자의 짝이 어긋나는 자리가 모두 든다.
        for step in [1, 2, 40] {
            let world = World::new();
            let book = world.add_bytes("달.txt", &bytes);
            let (ready, _events) = world.open_confirmed(book);
            let place = super::Place {
                paragraph: 1,
                unit: step,
            };
            let at = ready.segment.range.start;
            let byte = world
                .reader
                .save_position(ready.session, at, place)
                .unwrap();
            let mark = world.reader.add_bookmark(ready.session, at, place).unwrap();
            assert_eq!(mark.byte, byte);
            let (position, marks) = (world.written(book), world.snippets(book));
            assert!(byte > 0);

            let mut session = ready.session;
            for _ in 0..2 {
                for encoding in ["UTF-16LE", "GBK", "UTF-8", "UTF-16BE", "EUC-KR", "Big5"] {
                    world.set_encoding(session, encoding);
                    world.set_unwrap(session, false);
                    assert_eq!(world.written(book).0, byte, "{source}를 {encoding}로");
                    world.reader.close(session);
                    let (again, _) = world.open(book);
                    session = again.session;
                    assert_eq!(again.encoding.name(), encoding);
                    world.set_unwrap(session, true);
                }
            }
            world.set_encoding(session, source);

            assert_eq!(world.written(book), position, "{source} {step}");
            assert_eq!(world.snippets(book), marks, "{source} {step}");
            world.reader.close(session);
            assert_eq!(world.open(book).0.byte, byte);
        }
    }
}

#[test]
fn bookmark_text_and_toc_follow_the_encoding() {
    let world = World::new();
    let book = world.add_bytes("달.txt", &cp949(&wrapped()));
    let (ready, events) = world.open_confirmed(book);
    world.set_encoding(ready.session, "GBK");
    events.finish();
    let place = ready.place;
    let mark = world.reader.add_bookmark(ready.session, 0, place).unwrap();
    assert!(!mark.snippet.expose().starts_with(HEAD));
    assert!(!world.toc_titles(ready.session).contains(&HEAD.to_owned()));

    world.set_encoding(ready.session, "EUC-KR");

    assert!(world.snippets(book)[0].1.starts_with(HEAD));
    assert_eq!(events.finish().index, Some(super::TocKind::Chapters));
    assert_eq!(world.toc_titles(ready.session), [HEAD, "제2화 저녁"]);
}

#[test]
fn changing_the_text_stops_the_search_and_the_next_one_reads_the_new_text() {
    let world = World::new();
    let book = world.add_bytes("달.txt", &cp949(&wrapped()));
    let (ready, events) = world.open_confirmed(book);
    let search = |order| {
        let (sender, found) = mpsc::channel();
        let on_event = move |event| {
            let _ = sender.send(event);
        };
        world
            .reader
            .search(&world.jobs, ready.session, "끝났다", order, on_event)
            .unwrap();
        move || loop {
            match found.recv_timeout(super::STUCK).unwrap() {
                SearchEvent::Hits(_) | SearchEvent::Progress(_) => {}
                last => return last,
            }
        }
    };

    let held = world.hold_jobs();
    let same = search(1);
    world.set_encoding(ready.session, "EUC-KR");
    drop(held);
    let last = same();
    assert!(
        matches!(last, SearchEvent::Done { total: 16, .. }),
        "글이 그대로면 끊지 않는다: {last:?}"
    );

    let held = world.hold_jobs();
    let stopped = search(2);
    world.set_encoding(ready.session, "GBK");
    drop(held);
    assert!(matches!(stopped(), SearchEvent::Cancelled));
    events.finish();
    let garbled = search(3)();
    assert!(matches!(garbled, SearchEvent::Done { total: 0, .. }));
}

#[test]
fn index_of_the_old_encoding_does_not_replace_the_new_one() {
    let world = World::new();
    let book = world.add_bytes("달.txt", &cp949(&wrapped()));
    let held = world.hold_jobs();
    let (ready, events) = world.open(book);

    world.set_encoding(ready.session, "GBK");
    world.set_encoding(ready.session, "EUC-KR");
    world.set_encoding(ready.session, "GBK");
    assert!(world.reader.toc(ready.session).unwrap().is_none());
    drop(held);

    let done = events.finish();
    assert_eq!(done.identity, Some(Identity::Same { book }));
    assert!(!world.toc_titles(ready.session).contains(&HEAD.to_owned()));
    assert_eq!(world.overrides(book), (Some("GBK".to_owned()), None));
    let more = events.0.recv_timeout(Duration::from_millis(200));
    assert!(more.is_err(), "취소한 작업이 알렸다: {more:?}");
}

#[test]
fn choice_made_before_the_hash_waits_for_the_owner() {
    let world = World::new();
    let book = world.add_bytes("달.txt", &cp949(&wrapped()));
    let held = world.hold_jobs();
    let (ready, events) = world.open(book);
    let place = ready.place;
    world.reader.add_bookmark(ready.session, 0, place).unwrap();

    world.set_encoding(ready.session, "GBK");

    assert_eq!(world.overrides(book), (None, None), "아직 확인하지 않았다");
    drop(held);
    events.identity();
    assert_eq!(world.overrides(book), (Some("GBK".to_owned()), None));
    let (_, snippet) = world.snippets(book).remove(0);
    assert!(!snippet.starts_with(HEAD), "북마크의 글도 새 글이다");
}

#[test]
fn choice_goes_to_the_book_it_is_merged_into() {
    let world = World::new();
    let text = story("달", "하나");
    let known = world.known("달.txt", &text, 5);
    let other = world.known("별.txt", &story("달", "둘"), 9);
    world.set_known_overrides(known, "EUC-KR", false);
    let copy = world.add("사본.txt", &text);
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(copy);
    let ready = world.choose(session, Pick::New);

    world.set_encoding(ready.session, "UTF-16LE");
    drop(held);

    let Identity::Merged { book, .. } = events.identity() else {
        panic!("합치지 않았다");
    };
    assert_eq!(book, known);
    assert_eq!(
        world.overrides(known),
        (Some("UTF-16LE".to_owned()), Some(false)),
        "고른 것만 바뀐다"
    );
    assert_eq!(world.overrides(other), (None, None));
}

#[test]
fn wrongly_chosen_book_keeps_its_own_choice() {
    let world = World::new();
    let text = story("달", "하나");
    let known = world.known("달.txt", &text, 5);
    let wrong = world.known("별.txt", &story("달", "둘"), 9);
    world.set_known_overrides(wrong, "EUC-KR", false);
    let copy = world.add("사본.txt", &text);
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(copy);
    let ready = world.choose(session, Pick::Book(wrong));
    assert_eq!((ready.encoding, ready.unwrap), (EUC_KR, false));

    world.set_encoding(ready.session, "UTF-8");
    drop(held);

    events.identity();
    assert_eq!(
        world.overrides(wrong),
        (Some("EUC-KR".to_owned()), Some(false))
    );
    assert_eq!(world.overrides(known), (Some("UTF-8".to_owned()), None));
}

#[test]
fn new_edition_keeps_the_choice() {
    let world = World::new();
    let book = world.known("달.txt", &story("달", "하나"), 5);
    world.set_known_overrides(book, "UTF-8", false);
    world.write("달.txt", &story("달", "둘"));

    let (ready, events) = world.open(book);

    assert_eq!(events.identity(), Identity::NewEdition { book });
    assert!(!ready.unwrap);
    assert_eq!(
        world.overrides(book),
        (Some("UTF-8".to_owned()), Some(false))
    );
}

#[test]
fn different_content_at_the_same_path_starts_without_the_choice() {
    let world = World::new();
    let book = world.known("달.txt", &story("달", "하나"), 5);
    world.set_known_overrides(book, "UTF-16LE", false);
    world.write("달.txt", &story("별", "하나"));

    let (ready, events) = world.open(book);

    events.identity();
    assert_ne!(ready.book, book);
    assert_eq!((ready.encoding, ready.unwrap), (UTF_8, true));
}

#[test]
fn choice_survives_closing_before_the_hash_only_when_reopened() {
    let world = World::new();
    let book = world.add_bytes("달.txt", &cp949(&wrapped()));
    let held = world.hold_jobs();
    let (ready, _events) = world.open(book);
    world.set_encoding(ready.session, "GBK");
    world.reader.close(ready.session);
    assert_eq!(world.overrides(book), (None, None));

    let last = ready.session;
    let (sender, received) = std::sync::mpsc::channel();
    let opened = world.reader.reopen(&world.jobs, book, last, move |event| {
        let _ = sender.send(event);
    });
    let Ok(Opened::Ready(again)) = opened else {
        panic!("다시 열지 못했다");
    };
    assert_eq!(again.encoding, GBK);
    drop(held);
    Events(received).identity();

    assert_eq!(world.overrides(book), (Some("GBK".to_owned()), None));
}

#[test]
fn last_of_two_sessions_is_stored_and_both_keep_reading() {
    let world = World::new();
    let book = world.add_bytes("달.txt", &cp949(&wrapped()));
    let (first, _events) = world.open_confirmed(book);
    let (second, _events) = world.open(book);

    world.set_encoding(first.session, "GBK");
    world.set_encoding(second.session, "Big5");
    world.set_unwrap(first.session, false);

    assert_eq!(
        world.overrides(book),
        (Some("Big5".to_owned()), Some(false))
    );
    let previews = |session| world.reader.encoding_previews(session).unwrap().len();
    assert_eq!((previews(first.session), previews(second.session)), (7, 7));
    let segment = world.start_of(first.session);
    let garbled = GBK.decode_without_bom_handling(&cp949(HEAD)).0.into_owned();
    assert_eq!(first_text(&segment), garbled, "열린 화면은 그대로다");
}

#[test]
fn unknown_encoding_and_preview_change_nothing() {
    let world = World::new();
    let book = world.add_bytes("달.txt", &cp949(&wrapped()));
    let (ready, _events) = world.open_confirmed(book);
    world.reader.flush().unwrap();
    let before = world.sql(dump);

    for name in ["", "utf-8", "windows-1252", "없는 이름"] {
        let refused = world.reader.set_encoding(&world.jobs, ready.session, name);
        assert!(matches!(refused, Err(OpenError::NoSuchEncoding)), "{name}");
    }
    let previews = world.reader.encoding_previews(ready.session).unwrap();

    let right = previews.iter().find(|one| one.encoding == EUC_KR).unwrap();
    assert_eq!(right.lines.expose()[0], HEAD);
    let wrong = previews
        .iter()
        .find(|one| one.encoding == UTF_16LE)
        .unwrap();
    assert_ne!(wrong.lines.expose()[0], HEAD);
    assert!(
        !format!("{previews:?}").contains("새벽"),
        "글이 로그에 남는다"
    );
    world.reader.flush().unwrap();
    assert_eq!(world.sql(dump), before);
}

#[test]
fn suspicion_ends_when_an_encoding_is_chosen() {
    let world = World::new();
    let mut mixed = wrapped().into_bytes();
    mixed.extend(cp949(&wrapped()));
    let book = world.add_bytes("섞임.txt", &mixed);
    let (ready, _events) = world.open_confirmed(book);
    assert!(ready.suspect);
    let shown = ready.encoding.name();

    let same = world.set_encoding(ready.session, shown);

    assert_eq!(first_text(&same), first_text(&ready.segment));
    world.reader.close(ready.session);
    let (again, _) = world.open(book);
    assert_eq!((again.encoding.name(), again.suspect), (shown, false));
    let fine = world.add_bytes("달.txt", &cp949(&wrapped()));
    assert!(!world.open(fine).0.suspect);
}

#[test]
fn bom_stays_out_of_the_text_in_any_encoding() {
    let world = World::new();
    let mut bytes = b"\xEF\xBB\xBF".to_vec();
    bytes.extend_from_slice(wrapped().as_bytes());
    let book = world.add_bytes("달.txt", &bytes);
    let (ready, _events) = world.open_confirmed(book);

    for encoding in ["EUC-KR", "UTF-16LE", "UTF-8"] {
        let segment = world.set_encoding(ready.session, encoding);
        assert_eq!(segment.range.start, 3, "{encoding}");
    }
    let segment = world.start_of(ready.session);
    assert_eq!(first_text(&segment), HEAD);
}

#[test]
fn changed_file_is_reported_and_nothing_is_stored() {
    let world = World::new();
    let book = world.add_bytes("달.txt", &cp949(&wrapped()));
    let (ready, events) = world.open_confirmed(book);
    world.write("달.txt", &story("별", "하나"));

    let changed = world.reader.set_encoding(&world.jobs, ready.session, "GBK");

    assert!(matches!(changed, Err(OpenError::FileChanged)));
    assert!(matches!(events.0.try_recv(), Ok(Event::FileChanged)));
    assert_eq!(world.overrides(book), (None, None));
}

#[test]
fn failed_save_leaves_the_screen_as_it_was() {
    let world = World::new();
    let book = world.add_bytes("달.txt", &cp949(&wrapped()));
    let (ready, _events) = world.open_confirmed(book);
    super::fail_on(&world, ("book", "UPDATE"));

    let refused = world.reader.set_encoding(&world.jobs, ready.session, "GBK");

    assert!(matches!(refused, Err(OpenError::Store(_))));
    let segment = world.start_of(ready.session);
    assert_eq!(first_text(&segment), HEAD);
}

#[test]
fn library_names_the_chapter_in_the_chosen_encoding() {
    let world = World::new();
    let book = world.add_bytes("달.txt", &cp949(&wrapped()));
    let (ready, events) = world.open_confirmed(book);
    world.set_encoding(ready.session, "GBK");
    events.finish();
    world.set_encoding(ready.session, "EUC-KR");
    events.finish();

    let library = world.reader.library(LibrarySort::Recent).unwrap();

    let chapter = library.last_read.unwrap().chapter.unwrap();
    assert_eq!(chapter.expose(), HEAD);
}

impl World {
    fn set_known_overrides(&self, book: BookId, encoding: &str, unwrap: bool) {
        self.sql(|conn| {
            conn.execute(
                "UPDATE book SET encoding_override = ?2, unwrap_override = ?3 WHERE id = ?1",
                rusqlite::params![book.0, encoding, unwrap],
            )
            .unwrap();
        });
    }
}
