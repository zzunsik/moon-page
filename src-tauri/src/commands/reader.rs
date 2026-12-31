use std::sync::Arc;
use std::time::Instant;

use moon_library::jobs::JobRunner;
use moon_library::open::{Event, OpenError, Opened, SessionId};
use moon_library::store::{BookId, Pick};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

use super::moved_folder::MovedFolders;
use crate::ipc::{
    AppError, BookEvent, Direction, EncodingPreview, ErrorCode, NextFile, OpenResult, ReadyBook,
    SeekTo, Segment, SegmentAt, Toc, ViewPos,
};
use crate::library::Books;
use crate::perf;

/// 책을 읽던 곳에서 연다. 어느 책인지 모르면 후보를 돌려준다. `resume`은 다시 열 때 앞의 세션이다.
#[tauri::command]
pub async fn reader_open(
    app: AppHandle,
    book: i64,
    events: Channel<BookEvent>,
    resume: Option<u64>,
) -> Result<OpenResult, AppError> {
    perf::mark("reader_open_start");
    // 책을 여는 것이 먼저다. 서재로 돌아오면 다시 찾는다.
    app.state::<Arc<MovedFolders>>().cancel();
    let opened = with_books(app, move |books, jobs| {
        let book = BookId(book);
        match resume {
            None => open(books, jobs, book, events),
            Some(last) => reopen(books, jobs, book, SessionId(last), events),
        }
    })
    .await;
    perf::mark("reader_open_end");
    opened
}

/// 후보 가운데 읽을 책을 고른다. `null`은 "새 책"이다.
#[tauri::command]
pub async fn reader_choose(
    app: AppHandle,
    session: u64,
    pick: Option<i64>,
) -> Result<ReadyBook, AppError> {
    with_books(app, move |books, jobs| {
        choose(books, jobs, SessionId(session), pick)
    })
    .await
}

/// `from`에서 이어지는 조각. 책의 끝이나 처음이면 `null`이다.
#[tauri::command]
pub async fn reader_segment(
    app: AppHandle,
    session: u64,
    from: u64,
    dir: Direction,
) -> Result<Option<Segment>, AppError> {
    perf::mark("segment_start");
    let segment = with_books(app, move |books, _| {
        let segment = books.segment(SessionId(session), from, dir.into());
        segment
            .map(|segment| segment.map(Into::into))
            .map_err(|error| log_failure("조각을 읽지 못했다", error.into()))
    })
    .await;
    perf::mark("segment_end");
    segment
}

/// 장, 바이트, 책의 처음이나 끝이 있는 조각.
#[tauri::command]
pub async fn reader_seek(app: AppHandle, session: u64, to: SeekTo) -> Result<SegmentAt, AppError> {
    with_books(app, move |books, _| {
        let found = books.seek(SessionId(session), to.into());
        found
            .map(Into::into)
            .map_err(|error| log_failure("옮겨 가지 못했다", error.into()))
    })
    .await
}

/// 목차. 장 색인이 끝나기 전이면 `pending`이다.
#[tauri::command]
pub async fn reader_toc(app: AppHandle, session: u64) -> Result<Toc, AppError> {
    with_books(app, move |books, _| {
        books
            .toc(SessionId(session))
            .map(Into::into)
            .map_err(|error| log_failure("목차를 주지 못했다", error.into()))
    })
    .await
}

/// 읽던 위치를 저장하고 원본 바이트를 돌려준다. 메모리에 두고 1초 안에 쓴다.
#[tauri::command]
pub async fn reader_save_position(
    app: AppHandle,
    session: u64,
    at: ViewPos,
) -> Result<u64, AppError> {
    with_books(app, move |books, _| {
        books
            .save_position(SessionId(session), at.seg, at.place())
            .map_err(|error| log_failure("위치를 저장하지 못했다", error.into()))
    })
    .await
}

/// `end`에서 끝나는 조각의 마지막 글자까지 보였다. 책의 마지막 글이면 `true`고, `finish`면 다 읽은 것으로
/// 적는다.
#[tauri::command]
pub async fn reader_seen_end(
    app: AppHandle,
    session: u64,
    end: u64,
    finish: bool,
) -> Result<bool, AppError> {
    with_books(app, move |books, _| {
        books
            .seen_end(SessionId(session), end, finish)
            .map_err(|error| log_failure("책의 끝인지 보지 못했다", error.into()))
    })
    .await
}

/// 작품에서 지금 읽는 책 다음의 파일. 작품에 들지 않았거나 마지막 권이면 `null`이다.
#[tauri::command]
pub async fn reader_next_file(app: AppHandle, session: u64) -> Result<Option<NextFile>, AppError> {
    with_books(app, move |books, _| {
        let next = books.next_file(SessionId(session));
        next.map(|next| next.map(Into::into))
            .map_err(|error| log_failure("다음 파일을 찾지 못했다", error.into()))
    })
    .await
}

/// 원본 바이트마다 조각 안의 자리. `segment`는 조각의 `start`다.
#[tauri::command]
pub async fn reader_places(
    app: AppHandle,
    session: u64,
    segment: u64,
    bytes: Vec<u64>,
) -> Result<Vec<ViewPos>, AppError> {
    with_books(app, move |books, _| {
        let places = books.places(SessionId(session), segment, &bytes);
        let places = places.map(|places| {
            let at = places.into_iter().map(|place| ViewPos {
                seg: segment,
                para: place.paragraph,
                ch: place.unit,
            });
            at.collect()
        });
        places.map_err(|error| log_failure("자리를 찾지 못했다", error.into()))
    })
    .await
}

/// 고를 수 있는 인코딩마다 첫 몇 줄. 아무것도 저장하지 않는다.
#[tauri::command]
pub async fn reader_encoding_preview(
    app: AppHandle,
    session: u64,
) -> Result<Vec<EncodingPreview>, AppError> {
    with_books(app, move |books, _| {
        let previews = books.encoding_previews(SessionId(session));
        previews
            .map(|previews| previews.into_iter().map(Into::into).collect())
            .map_err(|error| log_failure("인코딩을 미리 보지 못했다", error.into()))
    })
    .await
}

/// `encoding`으로 읽고 그 책에 저장한다. 읽던 바이트가 있는 조각을 돌려준다.
#[tauri::command]
pub async fn reader_set_encoding(
    app: AppHandle,
    session: u64,
    encoding: String,
) -> Result<SegmentAt, AppError> {
    with_books(app, move |books, jobs| {
        let changed = books.set_encoding(jobs, SessionId(session), &encoding);
        changed
            .map(Into::into)
            .map_err(|error| log_failure("인코딩을 바꾸지 못했다", error.into()))
    })
    .await
}

/// 하드 랩을 풀지 정하고 그 책에 저장한다. 읽던 바이트가 있는 조각을 돌려준다.
#[tauri::command]
pub async fn reader_set_unwrap(
    app: AppHandle,
    session: u64,
    unwrap: bool,
) -> Result<SegmentAt, AppError> {
    with_books(app, move |books, jobs| {
        let changed = books.set_unwrap(jobs, SessionId(session), unwrap);
        changed
            .map(Into::into)
            .map_err(|error| log_failure("하드 랩 풀기를 바꾸지 못했다", error.into()))
    })
    .await
}

/// 책을 닫고 끝나지 않은 뒤 작업을 취소한다. 읽던 위치는 바로 쓴다.
#[tauri::command]
pub async fn reader_close(app: AppHandle, session: u64) -> Result<(), AppError> {
    with_books(app, move |books, _| {
        books.close(SessionId(session));
        Ok(())
    })
    .await
}

/// 창이 멈추지 않게 블로킹 스레드에서 돈다.
pub(super) async fn with_books<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Arc<Books>, &JobRunner) -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    let result = tauri::async_runtime::spawn_blocking(move || {
        // 데이터 폴더를 찾지 못한 실행에는 둘 다 없다.
        let states = app
            .try_state::<Arc<Books>>()
            .zip(app.try_state::<JobRunner>());
        let (books, jobs) = states.ok_or(ErrorCode::Internal)?;
        work(&books, &jobs)
    });
    result
        .await
        .unwrap_or_else(|_| Err(ErrorCode::Internal.into()))
}

fn open(
    books: &Arc<Books>,
    jobs: &JobRunner,
    book: BookId,
    events: Channel<BookEvent>,
) -> Result<OpenResult, AppError> {
    let started = Instant::now();
    let opened = books.open(jobs, book, move |event| send(book, &events, event));
    answer(book, started, opened)
}

fn reopen(
    books: &Arc<Books>,
    jobs: &JobRunner,
    book: BookId,
    last: SessionId,
    events: Channel<BookEvent>,
) -> Result<OpenResult, AppError> {
    let started = Instant::now();
    let opened = books.reopen(jobs, book, last, move |event| send(book, &events, event));
    answer(book, started, opened)
}

fn answer(
    book: BookId,
    started: Instant,
    opened: Result<Opened, OpenError<AppError>>,
) -> Result<OpenResult, AppError> {
    match &opened {
        Ok(Opened::Ready(ready)) => log::info!(
            "책 {}을 {}로 열었다: {} {}ms",
            book.0,
            ready.book.0,
            ready.encoding.name(),
            started.elapsed().as_millis()
        ),
        Ok(Opened::Choose { candidates, .. }) => {
            log::info!("책 {}의 후보가 {}권이다", book.0, candidates.len());
        }
        Err(_) => {}
    }
    opened
        .map(Into::into)
        .map_err(|error| log_failure(&format!("책 {}을 열지 못했다", book.0), error.into()))
}

fn choose(
    books: &Arc<Books>,
    jobs: &JobRunner,
    session: SessionId,
    pick: Option<i64>,
) -> Result<ReadyBook, AppError> {
    let pick = pick.map_or(Pick::New, |book| Pick::Book(BookId(book)));
    books
        .choose(jobs, session, pick)
        .map(Into::into)
        .map_err(|error| log_failure("고른 책을 열지 못했다", error.into()))
}

/// 알림을 웹뷰로 보낸다. `book`은 열라고 한 책이고 로그에만 쓴다.
fn send(book: BookId, events: &Channel<BookEvent>, event: Event<AppError>) {
    let event = BookEvent::from(event);
    match &event {
        BookEvent::Identity { kind, book: to, .. } => {
            log::info!("책 {}의 전체 해시: {kind:?} {to}", book.0);
        }
        BookEvent::FileChanged => log::warn!("책 {}의 원본이 바뀌었다", book.0),
        BookEvent::PositionNotSaved => {
            log::warn!("책 {}을 확인하지 못해 위치를 저장하지 않는다", book.0);
        }
        BookEvent::JobFailed { code } => {
            log::error!("책 {}의 뒤 작업이 실패했다: {code:?}", book.0);
        }
        BookEvent::IndexReady { .. } => perf::mark("index_ready"),
        // 진행률은 잦아서 남기지 않는다. 작품 알림에는 제목이 있다.
        _ => {}
    }
    // 웹뷰가 닫혔으면 받을 곳이 없다.
    let _ = events.send(event);
}

/// 원인에는 경로가 섞일 수 있어 코드만 적는다.
pub(super) fn log_failure(what: &str, error: AppError) -> AppError {
    log::warn!("{what}: {:?}", error.code);
    error
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::mpsc::{self, Receiver};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use moon_library::jobs::JobRunner;
    use moon_library::open::{Reader, SessionId};
    use moon_library::store::BookId;
    use moon_text::segment::Place;
    use rusqlite::Connection;
    use serde_json::{Value, json, to_value};
    use tauri::ipc::{Channel, InvokeResponseBody};

    use super::super::search;
    use super::{choose, log_failure, open};
    use crate::ipc::{
        AppError, BookEvent, Bookmark, EncodingPreview, ErrorCode, OpenResult, SearchEvent,
        SegmentAt, Toc, ViewPos,
    };
    use crate::library::{self, Books, Library, SharedLibrary};
    use crate::logging;

    const TEXT: &str = "제1화 MARKER-TITLE\n\nMARKER-TEXT 바람이 불었다.\n\n제2화\n\n비가 왔다.\n";

    struct App {
        dir: tempfile::TempDir,
        library: Arc<Library>,
        books: Arc<Books>,
        jobs: JobRunner,
    }

    impl App {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let library = Arc::new(Library::new(dir.path()));
            library.with(|_| Ok(())).unwrap();
            Self {
                books: Arc::new(Reader::new(SharedLibrary(Arc::clone(&library)))),
                library,
                dir,
                jobs: JobRunner::new().unwrap(),
            }
        }

        fn sql(&self, sql: &str) {
            let conn = Connection::open(self.dir.path().join("library.db")).unwrap();
            conn.execute_batch(sql).unwrap();
        }

        /// 폴더 추가처럼 넣는다. 번호는 `id`다.
        fn add(&self, id: i64, name: &str, text: &str) {
            let path = self.dir.path().join(name);
            fs::write(&path, text).unwrap();
            let path = path.to_str().unwrap().replace('\'', "''");
            self.sql(&format!(
                "INSERT INTO book (id, title, title_source, added_at)
                 VALUES ({id}, 'MARKER-NAME {id}', 'file_name', 1);
                 INSERT INTO book_path (book_id, path, path_key, is_primary)
                 VALUES ({id}, '{path}', '{path}', 1);"
            ));
        }

        fn open(&self, id: i64) -> (Result<OpenResult, AppError>, Receiver<Value>) {
            let (sender, received) = mpsc::channel();
            let sender = Mutex::new(sender);
            let events: Channel<BookEvent> = Channel::new(move |body| {
                let InvokeResponseBody::Json(json) = body else {
                    panic!("JSON이 아니다");
                };
                let _ = sender
                    .lock()
                    .unwrap()
                    .send(serde_json::from_str(&json).unwrap());
                Ok(())
            });
            let opened = open(&self.books, &self.jobs, BookId(id), events);
            (opened, received)
        }
    }

    /// `last`까지 온 알림. 진행률은 뺀다.
    fn events_until(received: &Receiver<Value>, last: &str) -> Vec<Value> {
        let mut events = Vec::new();
        loop {
            let event = received.recv_timeout(Duration::from_secs(30)).unwrap();
            let kind = event["type"].clone();
            if kind != "index_progress" {
                events.push(event);
            }
            if kind == last {
                return events;
            }
        }
    }

    #[test]
    fn opened_book_reaches_the_webview() {
        let app = App::new();
        app.add(1, "달.txt", TEXT);

        let (opened, received) = app.open(1);

        assert_eq!(
            to_value(opened.unwrap()).unwrap(),
            json!({
                "type": "ready", "session": 1, "book": 1, "title": "MARKER-NAME 1",
                "encoding": "UTF-8",
                "start": {
                    "segment": {
                        "start": 0, "end": TEXT.len(), "chapter": null,
                        "paragraphs": [
                            { "b": 0, "t": "제1화 MARKER-TITLE", "heading": true },
                            { "b": 22, "t": "MARKER-TEXT 바람이 불었다." },
                            { "b": 56, "t": "제2화", "heading": true },
                            { "b": 65, "t": "비가 왔다." },
                        ],
                    },
                    "para": 0, "ch": 0,
                },
                "byte": 0, "size": TEXT.len(),
            })
        );
        assert_eq!(
            events_until(&received, "index_ready"),
            [
                json!({ "type": "identity", "kind": "same", "book": 1, "saved_byte": null }),
                json!({ "type": "index_ready", "toc_kind": "chapters" }),
            ]
        );
    }

    #[test]
    fn book_opened_again_tells_when_it_was_read() {
        let app = App::new();
        app.add(1, "달.txt", TEXT);
        let (_, received) = app.open(1);
        events_until(&received, "index_ready");
        app.books.close(SessionId(1));
        app.sql(
            "UPDATE reading_position SET byte = 65, anchor = '', updated_at = 7;
             UPDATE book SET last_opened_at = 5, finished_at = 6;",
        );

        let (opened, _received) = app.open(1);

        let ready = to_value(opened.unwrap()).unwrap();
        assert_eq!(
            [&ready["byte"], &ready["last_opened_at"], &ready["resumed"]],
            [
                &json!(65),
                &json!(5),
                &json!({ "left_at": 7, "finished": true })
            ]
        );

        // 창을 닫으면 웹뷰가 책을 닫지 않아도 떠난 때를 적는다.
        library::close(&app.books);
        let conn = Connection::open(app.dir.path().join("library.db")).unwrap();
        let sql = "SELECT updated_at FROM reading_position";
        let left_at: i64 = conn.query_row(sql, [], |row| row.get(0)).unwrap();
        assert!(left_at > 7, "앱을 끝낼 때 적은 때: {left_at}");
    }

    #[test]
    fn toc_is_pending_until_the_index_is_ready() {
        let app = App::new();
        app.add(1, "달.txt", TEXT);
        // 색인할 스레드를 모두 붙잡아 둔다.
        let held: Vec<_> = (0..2)
            .map(|_| {
                let (release, held) = mpsc::channel::<()>();
                app.jobs
                    .spawn(move || held.recv_timeout(Duration::from_secs(30)).is_err());
                release
            })
            .collect();
        let (opened, received) = app.open(1);
        assert!(opened.is_ok());
        let toc = || to_value(Toc::from(app.books.toc(SessionId(1)).unwrap())).unwrap();
        assert_eq!(toc(), json!({ "type": "pending" }));

        drop(held);
        events_until(&received, "index_ready");

        assert_eq!(
            toc(),
            json!({
                "type": "ready", "kind": "chapters",
                "items": [
                    { "title": "제1화 MARKER-TITLE", "byte": 0 },
                    { "title": "제2화", "byte": 56 },
                ],
            })
        );
        let closed = AppError::from(app.books.toc(SessionId(9)).unwrap_err());
        assert_eq!(closed.code, ErrorCode::InvalidInput);
    }

    /// 앞이 같은 책 셋. 1과 2는 읽던 책이고 3은 2의 사본이다. 2는 작품 1, 3은 작품 2에 있다.
    fn app_with_candidates() -> App {
        let app = App::new();
        app.add(2, "별.txt", TEXT);
        let (_, received) = app.open(2);
        events_until(&received, "index_ready");
        app.add(1, "달.txt", "다른 글");
        app.sql(
            "INSERT INTO work (id, title, created_at) VALUES (1, 'MARKER-WORK 1', 1), (2, 'MARKER-WORK 2', 1);
             UPDATE book SET work_id = 1 WHERE id = 2;
             UPDATE reading_position SET byte = 56, anchor = '' WHERE book_id = 2;
             UPDATE book SET aux_hash = (SELECT aux_hash FROM book WHERE id = 2) WHERE id = 1;
             UPDATE book SET last_opened_at = 5 WHERE id = 2;",
        );
        app.add(3, "사본.txt", TEXT);
        app.sql("UPDATE book SET work_id = 2 WHERE id = 3;");
        app
    }

    #[test]
    fn choice_and_merge_reach_the_webview() {
        let app = app_with_candidates();

        let (opened, received) = app.open(3);

        assert_eq!(
            to_value(opened.unwrap()).unwrap(),
            json!({
                "type": "choose", "session": 2,
                "candidates": [
                    {
                        "book": 2, "title": "MARKER-NAME 2", "author": null, "file_name": "별.txt",
                        "byte": 56, "size": TEXT.len(), "last_opened_at": 5,
                    },
                    {
                        "book": 1, "title": "MARKER-NAME 1", "author": null, "file_name": "달.txt",
                        "byte": null, "size": null, "last_opened_at": null,
                    },
                ],
            })
        );
        let wrong = choose(&app.books, &app.jobs, SessionId(2), Some(3)).unwrap_err();
        assert_eq!(wrong.code, ErrorCode::InvalidInput);

        let ready = choose(&app.books, &app.jobs, SessionId(2), None).unwrap();

        assert_eq!((ready.session, ready.book), (3, 3));
        assert_eq!(
            events_until(&received, "index_ready"),
            [
                json!({
                    "type": "left_work", "work": 2, "work_title": "MARKER-WORK 2",
                    "title": "MARKER-NAME 3", "book": 2, "kept_in": 1,
                    "kept_in_title": "MARKER-WORK 1",
                }),
                json!({ "type": "identity", "kind": "merged", "book": 2, "saved_byte": 56 }),
                json!({ "type": "index_ready", "toc_kind": "chapters" }),
            ]
        );
    }

    #[test]
    fn bookmark_reaches_the_webview() {
        let app = App::new();
        app.add(1, "달.txt", TEXT);
        let (_opened, _received) = app.open(1);
        let at: ViewPos = serde_json::from_value(json!({ "seg": 0, "para": 3, "ch": 3 })).unwrap();

        let added = app.books.add_bookmark(SessionId(1), at.seg, at.place());

        let added = Bookmark::from(added.unwrap());
        assert!(added.created_at > 1_700_000_000_000, "밀리초다");
        assert_eq!(
            to_value(&added).unwrap(),
            json!({
                "id": 1, "byte": 72, "created_at": added.created_at,
                "snippet": "ER-TITLE MARKER-TEXT 바람이 불었다. 제2화 비가 왔다.",
            })
        );
    }

    #[test]
    fn encoding_and_unwrap_choices_reach_the_webview() {
        let app = App::new();
        app.add(1, "달.txt", "바람이 분다.\n비가 온다.\n");
        // 틀린 인코딩을 고른 채 닫았던 책이다.
        app.sql("UPDATE book SET encoding_override = 'Big5', unwrap_override = 0;");
        let (opened, _received) = app.open(1);
        let opened = to_value(opened.unwrap()).unwrap();
        assert_eq!(
            (&opened["encoding"], &opened["unwrap"], &opened["suspect"]),
            (&json!("Big5"), &json!(false), &json!(null)),
            "고른 책은 의심하지 않는다"
        );

        let previews = app.books.encoding_previews(SessionId(1)).unwrap();
        let previews: Vec<_> = previews.into_iter().map(EncodingPreview::from).collect();
        assert_eq!(
            to_value(&previews).unwrap()[0],
            json!({ "encoding": "UTF-8", "lines": ["바람이 분다.", "비가 온다."] })
        );

        let changed = app.books.set_encoding(&app.jobs, SessionId(1), "UTF-8");
        let start = SegmentAt::from(changed.unwrap());
        assert_eq!(
            to_value(&start).unwrap()["segment"]["paragraphs"],
            json!([{ "b": 0, "t": "바람이 분다." }, { "b": 18, "t": "비가 온다." }])
        );
        let wrong = app.books.set_encoding(&app.jobs, SessionId(1), "EUC-JP");
        let wrong = AppError::from(wrong.unwrap_err());
        assert_eq!(wrong.code, ErrorCode::InvalidInput);
    }

    #[test]
    fn suspected_encoding_reaches_the_webview() {
        let app = App::new();
        app.add(1, "달.txt", TEXT);
        // UTF-8로 감지되지만 읽을 수 없는 바이트가 섞였다.
        let broken = [TEXT.as_bytes(), b"\xff\xfe\xff\xfe\xff\xfe"].concat();
        fs::write(app.dir.path().join("달.txt"), broken).unwrap();
        let (opened, _received) = app.open(1);
        let opened = to_value(opened.unwrap()).unwrap();
        assert_eq!(opened["suspect"], json!(true), "{opened}");
        assert_eq!(opened["unwrap"], json!(null));
    }

    #[test]
    fn quitting_writes_the_position_before_the_store_closes() {
        let app = App::new();
        app.add(1, "달.txt", TEXT);
        let (opened, received) = app.open(1);
        assert!(opened.is_ok());
        events_until(&received, "index_ready");
        let at: ViewPos = serde_json::from_value(json!({ "seg": 0, "para": 3, "ch": 3 })).unwrap();
        app.books
            .save_position(SessionId(1), at.seg, at.place())
            .unwrap();

        library::close(&app.books);

        let conn = Connection::open(app.dir.path().join("library.db")).unwrap();
        let sql = "SELECT byte, anchor FROM reading_position";
        let saved = conn.query_row(sql, [], |row| Ok((row.get(0)?, row.get(1)?)));
        // "비가 "는 7바이트다.
        assert_eq!(saved.unwrap(), (72_i64, "왔다.".to_owned()));
        assert!(app.library.with(|_| Ok(())).is_err(), "저장소를 닫는다");
    }

    #[test]
    fn rest_is_saved_only_after_the_position() {
        let app = App::new();
        app.add(1, "달.txt", TEXT);
        let (opened, received) = app.open(1);
        assert!(opened.is_ok());
        events_until(&received, "index_ready");
        let at: ViewPos = serde_json::from_value(json!({ "seg": 0, "para": 3, "ch": 3 })).unwrap();
        let saved_rest = || {
            app.books
                .save_position(SessionId(1), at.seg, at.place())
                .unwrap();
            let mut saved = false;
            library::save_position_then(&app.books, || saved = true);
            saved
        };

        app.sql(
            "CREATE TRIGGER refuse BEFORE UPDATE ON reading_position
             BEGIN SELECT RAISE(ABORT, ''); END;",
        );
        assert!(!saved_rest(), "위치를 쓰지 못했다");

        app.sql("DROP TRIGGER refuse;");
        assert!(saved_rest(), "위치를 썼다");
    }

    /// 화면이 누른 차례대로 매기는 검색의 순번.
    static NEXT_ORDER: AtomicU64 = AtomicU64::new(1);

    /// 채널로 온 검색 알림을 JSON으로 받는다.
    fn search(app: &App, session: u64, query: &str) -> (Result<u64, AppError>, Receiver<Value>) {
        let (sender, received) = mpsc::channel();
        let sender = Mutex::new(sender);
        let results: Channel<SearchEvent> = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else {
                panic!("JSON이 아니다");
            };
            let _ = sender
                .lock()
                .unwrap()
                .send(serde_json::from_str(&json).unwrap());
            Ok(())
        });
        let order = NEXT_ORDER.fetch_add(1, Ordering::Relaxed);
        let session = SessionId(session);
        let started = search::start(&app.books, &app.jobs, session, query, order, results);
        (started, received)
    }

    #[test]
    fn hits_reach_the_webview_and_refusals_have_codes() {
        let app = App::new();
        app.add(1, "달.txt", TEXT);
        assert!(app.open(1).0.is_ok());

        let (started, received) = search(&app, 1, "marker-text ");
        assert_eq!(started, Ok(1));
        assert_eq!(
            events_until(&received, "done"),
            [
                json!({ "type": "progress", "done_bytes": TEXT.len(), "total_bytes": TEXT.len() }),
                json!({
                    "type": "hits",
                    "items": [
                        { "byte": 22, "before": "", "match": "MARKER-TEXT", "after": " 바람이 불었다." },
                    ],
                }),
                json!({ "type": "done", "total": 1, "truncated": false }),
            ]
        );
        let code = |session, query: &str| search(&app, session, query).0.unwrap_err().code;
        assert_eq!(code(1, "  "), ErrorCode::InvalidInput);
        assert_eq!(code(1, &"가".repeat(1_001)), ErrorCode::InputTooLong);
        assert_eq!(code(9, "달"), ErrorCode::InvalidInput);
        fs::remove_file(app.dir.path().join("달.txt")).unwrap();
        assert_eq!(
            events_until(&search(&app, 1, "달").1, "failed"),
            [json!({ "type": "failed", "code": "file_not_found" })]
        );
    }

    #[test]
    fn open_failures_become_error_codes() {
        let app = App::new();
        app.add(1, "없음.txt", TEXT);
        fs::remove_file(app.dir.path().join("없음.txt")).unwrap();
        app.add(2, "빈 파일.txt", "");
        app.add(3, "그림.txt", "\u{1}\0\0\0\u{2}\0가");
        for (book, code) in [
            (1, ErrorCode::FileNotFound),
            (2, ErrorCode::EmptyFile),
            (3, ErrorCode::NotText),
            (4, ErrorCode::InvalidInput),
        ] {
            assert_eq!(app.open(book).0.unwrap_err(), code.into(), "책 {book}");
        }
        app.library.close();
        assert_eq!(app.open(1).0.unwrap_err().code, ErrorCode::Internal);
    }

    #[cfg(windows)]
    #[test]
    fn file_held_by_another_program_is_reported_as_locked() {
        use std::os::windows::fs::OpenOptionsExt;

        let app = App::new();
        app.add(1, "달.txt", TEXT);
        // 다른 프로그램이 공유 없이 연 것과 같다.
        let held = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(app.dir.path().join("달.txt"))
            .unwrap();

        let locked = app.open(1).0.unwrap_err();

        assert_eq!((locked.code, locked.retry), (ErrorCode::FileLocked, true));
        drop(held);
        assert!(app.open(1).0.is_ok(), "놓으면 다시 열린다");
    }

    /// 전역 로거를 쓴다. nextest는 시험마다 프로세스를 나눈다.
    #[test]
    fn changing_the_encoding_leaves_no_private_values_in_the_log() {
        let logs = tempfile::tempdir().unwrap();
        logging::init(logs.path()).unwrap();
        let app = App::new();
        app.add(1, "MARKER-PATH.txt", TEXT);
        let folder = app.dir.path().file_name().unwrap().to_str().unwrap();
        let (_opened, received) = app.open(1);
        events_until(&received, "index_ready");
        let place = Place {
            paragraph: 1,
            unit: 0,
        };
        app.books.add_bookmark(SessionId(1), 0, place).unwrap();

        let previews = app.books.encoding_previews(SessionId(1)).unwrap();
        assert!(!format!("{previews:?}").contains("MARKER"));
        app.books
            .set_encoding(&app.jobs, SessionId(1), "GBK")
            .unwrap();
        events_until(&received, "index_ready");
        app.sql(
            "CREATE TRIGGER fail BEFORE UPDATE OF unwrap_override ON book
             BEGIN SELECT RAISE(ABORT, 'MARKER-SQL'); END;",
        );
        let failed = app.books.set_unwrap(&app.jobs, SessionId(1), false);
        log_failure("하드 랩 풀기를 바꾸지 못했다", failed.unwrap_err().into());
        fs::write(app.dir.path().join("MARKER-PATH.txt"), "MARKER-TEXT").unwrap();
        let failed = app.books.encoding_previews(SessionId(1));
        log_failure("인코딩을 미리 보지 못했다", failed.unwrap_err().into());

        let log = fs::read_to_string(Path::new(logs.path()).join("moon-page.log")).unwrap();
        for private in ["MARKER", folder, ".txt"] {
            assert!(!log.contains(private), "로그에 {private}가 남았다:\n{log}");
        }
        for kept in [
            "하드 랩 풀기를 바꾸지 못했다",
            "인코딩을 미리 보지 못했다: FileChanged",
        ] {
            assert!(log.contains(kept), "로그에 {kept:?}가 없다:\n{log}");
        }
    }

    /// 전역 로거를 쓴다. nextest는 시험마다 프로세스를 나눠 `logging`의 시험과 겹치지 않는다.
    #[test]
    fn opening_and_indexing_leave_no_private_values_in_the_log() {
        let logs = tempfile::tempdir().unwrap();
        logging::init(logs.path()).unwrap();
        let app = app_with_candidates();
        // 임시 폴더의 이름까지 볼 수 있게 폴더 이름도 표지로 쓴다.
        let folder = app.dir.path().file_name().unwrap().to_str().unwrap();

        let (_, received) = app.open(3);
        choose(&app.books, &app.jobs, SessionId(2), None).unwrap();
        events_until(&received, "index_ready");
        let place = Place {
            paragraph: 1,
            unit: 0,
        };
        app.books.add_bookmark(SessionId(3), 0, place).unwrap();
        assert!(app.books.add_bookmark(SessionId(9), 0, place).is_err());
        app.add(4, "MARKER-PATH.txt", "MARKER-TEXT 하나뿐인 글");
        let (_, received) = app.open(4);
        events_until(&received, "index_ready");
        fs::remove_file(app.dir.path().join("MARKER-PATH.txt")).unwrap();
        assert!(app.open(4).0.is_err());
        // 여는 것은 되지만 뒤 작업이 저장소에 쓰지 못한다.
        app.add(5, "MARKER-FAIL.txt", "MARKER-TEXT 저장하지 못할 글");
        app.sql(
            "CREATE TRIGGER fail BEFORE UPDATE OF file_id ON book
             BEGIN SELECT RAISE(ABORT, 'MARKER-SQL'); END;",
        );
        let (_, received) = app.open(5);
        events_until(&received, "job_failed");

        let log = fs::read_to_string(Path::new(logs.path()).join("moon-page.log")).unwrap();
        for private in ["MARKER", folder, ".txt"] {
            assert!(!log.contains(private), "로그에 {private}가 남았다:\n{log}");
        }
        assert_eq!(
            log.matches("위치를 저장하지 않는다").count(),
            1,
            "책 5만 확인하지 못했다:\n{log}"
        );
        for kept in [
            "책 3의 후보가 2권이다",
            "책 3의 전체 해시: Merged 2",
            "책 4을 열지 못했다: FileNotFound",
            "책 5의 뒤 작업이 실패했다: Internal",
        ] {
            assert!(log.contains(kept), "로그에 {kept:?}가 없다:\n{log}");
        }
    }
    /// [`opening_and_indexing_leave_no_private_values_in_the_log`]처럼 전역 로거를 쓴다.
    #[test]
    fn searching_leaves_no_private_values_in_the_log() {
        let logs = tempfile::tempdir().unwrap();
        logging::init(logs.path()).unwrap();
        let app = App::new();
        app.add(1, "MARKER-PATH.txt", TEXT);
        let folder = app.dir.path().file_name().unwrap().to_str().unwrap();
        let (_, received) = app.open(1);
        events_until(&received, "index_ready");

        events_until(&search(&app, 1, "MARKER-TEXT").1, "done");
        events_until(&search(&app, 1, "MARKER-NOWHERE").1, "done");
        let long = "MARKER-LONG".repeat(100);
        assert!(search(&app, 1, &long).0.is_err());
        assert!(search(&app, 9, "MARKER-STRANGER").0.is_err());
        fs::write(
            app.dir.path().join("MARKER-PATH.txt"),
            "MARKER-TEXT 바뀐 글",
        )
        .unwrap();
        events_until(&search(&app, 1, "MARKER-TEXT").1, "failed");
        fs::remove_file(app.dir.path().join("MARKER-PATH.txt")).unwrap();
        events_until(&search(&app, 1, "MARKER-TEXT").1, "failed");

        let log = fs::read_to_string(Path::new(logs.path()).join("moon-page.log")).unwrap();
        for private in ["MARKER", "바람", folder, ".txt"] {
            assert!(!log.contains(private), "로그에 {private}가 남았다:\n{log}");
        }
        for kept in [
            "1개를 찾았다",
            "0개를 찾았다",
            "검색하지 못했다: InputTooLong",
            "검색하지 못했다: InvalidInput",
            "검색하다 실패했다: FileChanged",
            "검색하다 실패했다: FileNotFound",
        ] {
            assert!(log.contains(kept), "로그에 {kept:?}가 없다:\n{log}");
        }
    }
}
