use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use moon_library::intake::add_folder;
use moon_library::jobs::{JobGroup, JobRunner};
use moon_library::store::{BookId, LibrarySort};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use super::reader::{log_failure, with_books};
use crate::ipc::{AppError, ErrorCode, FolderProgress, FolderResult, LibraryView};
use crate::library::{Books, Library, SharedLibrary, with_store};
use crate::{files, os, perf};

/// 서재의 책과 이어 읽기 카드를 돌려준다.
#[tauri::command]
pub async fn library_list(app: AppHandle, sort: LibrarySort) -> Result<LibraryView, AppError> {
    perf::mark("library_list_start");
    let view = with_books(app, move |books, _| list(books, sort)).await;
    perf::mark("library_list_end");
    view
}

/// 서재에서 고른 책의 읽던 장. 읽은 적이 없거나 장 색인이 없으면 `null`이다.
#[tauri::command]
pub async fn library_book_chapter(app: AppHandle, book: i64) -> Result<Option<String>, AppError> {
    with_books(app, move |books, _| chapter(books, BookId(book))).await
}

/// 파일 열기 대화상자를 띄운다. 고른 파일의 결과는 끌어다 놓은 파일과 같이 `AppEvent`로 알린다.
#[tauri::command]
pub async fn library_pick_files(app: AppHandle) -> Result<(), AppError> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let paths = os::pick_texts(&app).ok_or(ErrorCode::Cancelled)?;
        files::open(&app, paths);
        Ok(())
    });
    picked
        .await
        .unwrap_or_else(|_| Err(ErrorCode::Internal.into()))
}

/// 폴더를 고르게 하고 그 아래의 TXT를 서재에 넣는다. 고르지 않으면 `cancelled`다.
///
/// 고르면 곧바로 진행을 한 번 알린다. 뒤 작업이 밀려 있어도 화면이 시작한 것을 안다.
#[tauri::command]
pub async fn library_add_folder(
    app: AppHandle,
    progress: Channel<FolderProgress>,
) -> Result<FolderResult, AppError> {
    let dialog = app.clone();
    with_books(app, move |_, jobs| {
        let folder = os::pick_folder(&dialog).ok_or(ErrorCode::Cancelled)?;
        let library = dialog
            .try_state::<Arc<Library>>()
            .ok_or(ErrorCode::Internal)?;
        add(
            &library,
            jobs,
            &dialog.state::<FolderJob>(),
            folder,
            progress,
        )
    })
    .await
}

/// 폴더 추가를 멈춘다. 그때까지 넣은 책은 남고, 결과는 `library_add_folder`가 돌려준다.
#[tauri::command]
pub async fn library_cancel_folder(job: State<'_, FolderJob>) -> Result<(), AppError> {
    job.hold(None);
    Ok(())
}

/// 돌고 있는 폴더 추가. 한 번에 하나만 돈다.
#[derive(Default)]
pub struct FolderJob(Mutex<Option<JobGroup>>);

impl FolderJob {
    /// 앞의 것을 버려 취소한다.
    fn hold(&self, group: Option<JobGroup>) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = group;
    }
}

/// 책을 서재에서 뺀다. 원본 파일은 지우지 않는다.
#[tauri::command]
pub async fn library_remove(
    app: AppHandle,
    book: i64,
    delete_history: bool,
) -> Result<(), AppError> {
    with_store(app, move |store| {
        store.remove(BookId(book), delete_history)?;
        log::info!("책 {book}을 서재에서 뺐다. 기록 지움: {delete_history}");
        Ok(())
    })
    .await
}

/// 옮긴 파일을 고르게 하고 책에 잇는다. 고르지 않으면 `cancelled`다.
#[tauri::command]
pub async fn library_relocate(app: AppHandle, book: i64) -> Result<(), AppError> {
    let dialog = app.clone();
    // 블로킹 스레드에서 대화 상자를 기다린다. 경로는 웹뷰로 보내지 않는다.
    with_books(app, move |books, _| {
        let path = os::pick_text(&dialog).ok_or(ErrorCode::Cancelled)?;
        relocate(books, BookId(book), &path)
    })
    .await
}

/// 제목과 작가를 고친다.
#[tauri::command]
pub async fn library_update_meta(
    app: AppHandle,
    book: i64,
    title: String,
    author: Option<String>,
) -> Result<(), AppError> {
    with_store(app, move |store| {
        store.update_meta(BookId(book), &title, author.as_deref())
    })
    .await
}

fn list(books: &Books, sort: LibrarySort) -> Result<LibraryView, AppError> {
    books
        .library(sort)
        .map(Into::into)
        .map_err(|error| log_failure("서재를 읽지 못했다", error.into()))
}

fn chapter(books: &Books, book: BookId) -> Result<Option<String>, AppError> {
    books
        .book_chapter(book)
        .map(|chapter| chapter.map(|chapter| chapter.expose().clone()))
        .map_err(|error| log_failure("읽던 장을 찾지 못했다", error.into()))
}

fn add(
    library: &Arc<Library>,
    jobs: &JobRunner,
    job: &FolderJob,
    folder: PathBuf,
    progress: Channel<FolderProgress>,
) -> Result<FolderResult, AppError> {
    // 웹뷰가 닫혔으면 받을 곳이 없다.
    let _ = progress.send(FolderProgress::default());
    let dbs = SharedLibrary(Arc::clone(library));
    let group = jobs.group();
    let adding = group.spawn(move |cancel| {
        add_folder(&dbs, &folder, cancel, |now| {
            let _ = progress.send(now.into());
        })
    });
    job.hold(Some(group));
    let added = adding
        .join()
        .unwrap_or_else(|_| Err(ErrorCode::Internal.into()));
    match &added {
        Ok(intake) => log::info!("폴더를 추가했다: {intake:?}"),
        Err(error) => log::warn!("폴더를 추가하지 못했다: {:?}", error.code),
    }
    added.map(Into::into)
}

fn relocate(books: &Arc<Books>, book: BookId, path: &Path) -> Result<(), AppError> {
    books
        .relocate(book, path)
        .map_err(|error| log_failure(&format!("책 {}의 파일을 잇지 못했다", book.0), error.into()))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::{Arc, mpsc};
    use std::time::Duration;

    use moon_library::intake::add_folder;
    use moon_library::jobs::{Cancel, JobRunner};
    use moon_library::open::{Event, Opened, Reader};
    use moon_library::store::{BookId, GroupId, LibrarySort, WorkId};
    use rusqlite::{Connection, params};
    use serde_json::{Value, json, to_value};
    use tauri::ipc::{Channel, InvokeResponseBody};

    use super::{FolderJob, add, chapter, list, relocate};
    use crate::ipc::{AppError, ErrorCode, NextFile};
    use crate::library::{Library, SharedLibrary};

    #[test]
    fn library_and_failures_reach_the_webview() {
        let dir = tempfile::tempdir().unwrap();
        let library = Arc::new(Library::new(dir.path()));
        library.with(|_| Ok(())).unwrap();
        let books = Arc::new(Reader::new(SharedLibrary(Arc::clone(&library))));
        let conn = Connection::open(dir.path().join("library.db")).unwrap();
        conn.execute_batch(
            "INSERT INTO book (id, title, author, title_source, added_at, last_opened_at) VALUES
                 (1, 'MARKER-NAME 1', NULL, 'file_name', 1, NULL),
                 (2, 'MARKER-NAME 2', '한여울', 'user', 2, 5);
             INSERT INTO book_path (book_id, path, path_key, size, is_primary)
                 VALUES (2, 'MARKER-PATH', 'marker-path', 8, 1);
             INSERT INTO reading_position (book_id, byte, anchor, updated_at) VALUES (2, 2, '', 5);",
        )
        .unwrap();

        let two = json!({
            "book": 2, "title": "MARKER-NAME 2", "author": "한여울", "progress": 0.25,
            "last_opened_at": 5, "missing": true,
        });
        let one = json!({
            "book": 1, "title": "MARKER-NAME 1", "author": null, "progress": null,
            "last_opened_at": null, "missing": true,
        });
        assert_eq!(
            to_value(list(&books, LibrarySort::Recent).unwrap()).unwrap(),
            json!({ "continue": { "item": two, "chapter": null }, "items": [two, one] })
        );

        let file = dir.path().join("달.txt");
        assert_eq!(
            relocate(&books, BookId(2), &file),
            Err(ErrorCode::FileNotFound.into())
        );
        fs::write(&file, "바람이 불었다.").unwrap();
        relocate(&books, BookId(2), &file).unwrap();
        assert_eq!(
            relocate(&books, BookId(1), &file),
            Err(ErrorCode::FileInLibrary.into())
        );
        let update = |title: &str| library.with(|store| store.update_meta(BookId(1), title, None));
        for (title, code) in [
            ("가".repeat(501), ErrorCode::InputTooLong),
            (" ".to_owned(), ErrorCode::InvalidInput),
        ] {
            assert_eq!(update(&title), Err(AppError::from(code)));
        }
    }

    #[test]
    fn chapter_of_a_chosen_book_reaches_the_webview() {
        let dir = tempfile::tempdir().unwrap();
        let library = Arc::new(Library::new(dir.path()));
        library.with(|_| Ok(())).unwrap();
        let books = Arc::new(Reader::new(SharedLibrary(Arc::clone(&library))));
        let path = dir.path().join("달.txt");
        let lines = "바람이 불었다.\n\n".repeat(40);
        fs::write(&path, format!("제1화 언덕\n\n{lines}제2화 등대\n\n{lines}")).unwrap();
        let conn = Connection::open(dir.path().join("library.db")).unwrap();
        conn.execute(
            "INSERT INTO book (id, title, title_source, added_at) VALUES (1, '달', 'user', 1)",
            [],
        )
        .unwrap();
        assert_eq!(chapter(&books, BookId(1)), Ok(None));
        assert_eq!(
            chapter(&books, BookId(2)),
            Err(ErrorCode::InvalidInput.into())
        );
        relocate(&books, BookId(1), &path).unwrap();
        let (sender, indexed) = mpsc::channel();
        let jobs = JobRunner::new().unwrap();
        let opened = books.open(&jobs, BookId(1), move |event| match event {
            Event::IndexReady(_) => sender.send(Ok(())).unwrap(),
            Event::JobFailed(error) => sender.send(Err(format!("{error:?}"))).unwrap(),
            _ => {}
        });
        assert!(matches!(opened, Ok(Opened::Ready(_))));
        let ready = indexed.recv_timeout(Duration::from_secs(30)).unwrap();
        assert_eq!(ready, Ok(()));
        // 색인하는 동안 다른 연결로 쓰면 그 작업의 쓰기가 실패한다.
        conn.execute("UPDATE reading_position SET byte = 1100", [])
            .unwrap();
        let found = chapter(&books, BookId(1)).unwrap();
        assert_eq!(found.as_deref(), Some("제2화 등대"));
    }

    #[test]
    fn work_and_its_next_file_reach_the_webview() {
        let dir = tempfile::tempdir().unwrap();
        let library = Arc::new(Library::new(dir.path()));
        library.with(|_| Ok(())).unwrap();
        let books = Arc::new(Reader::new(SharedLibrary(Arc::clone(&library))));
        let jobs = JobRunner::new().unwrap();
        let conn = Connection::open(dir.path().join("library.db")).unwrap();
        for (book, name) in [(1, "10화"), (2, "2화")] {
            let path = dir.path().join(format!("{name}.txt"));
            fs::write(&path, "달이 떴다.").unwrap();
            conn.execute(
                "INSERT INTO book (id, title, title_source, added_at) VALUES (?1, ?2, 'user', ?1)",
                params![book, format!("책 {book}")],
            )
            .unwrap();
            let path = path.to_str().unwrap();
            conn.execute(
                "INSERT INTO book_path (book_id, path, path_key, size, is_primary)
                 VALUES (?1, ?2, ?2, 14, 1)",
                params![book, path],
            )
            .unwrap();
        }

        let work = library.with(|store| store.create_work("연작", &[BookId(1), BookId(2)]));

        let work = work.unwrap().0;
        let volume = |book: i64, file_name: &str| {
            json!({
                "item": {
                    "book": book, "title": format!("책 {book}"), "author": null,
                    "progress": null, "last_opened_at": null, "missing": false,
                },
                "file_name": file_name, "size": 14,
            })
        };
        assert_eq!(
            to_value(list(&books, LibrarySort::Recent).unwrap()).unwrap(),
            json!({ "continue": null, "items": [{
                "book": 2, "title": "책 2", "author": null, "progress": null,
                "last_opened_at": null, "missing": false,
                "work": {
                    "work": work, "title": "연작", "position": 1, "progress": null,
                    "volumes": [volume(2, "2화"), volume(1, "10화")],
                    "removed": 0,
                },
            }] })
        );

        let Opened::Ready(ready) = books.open(&jobs, BookId(2), |_| {}).unwrap() else {
            panic!("후보를 물었다");
        };
        let next = books.next_file(ready.session).unwrap().map(NextFile::from);
        assert_eq!(
            to_value(next).unwrap(),
            json!({ "finished": "2화", "book": 1, "file_name": "10화", "missing": false })
        );
        let error = library.with(|store| store.create_work("연작", &[BookId(1)]));
        assert_eq!(error, Err(AppError::from(ErrorCode::InvalidInput)));
        let error = library.with(|store| store.dissolve_work(WorkId(99)));
        assert_eq!(error, Err(AppError::from(ErrorCode::InvalidInput)));

        // 한 권만 보이면 보통 책이고, 작품은 따로 알린다.
        library
            .with(|store| store.remove(BookId(2), false))
            .unwrap();
        assert_eq!(
            to_value(list(&books, LibrarySort::Recent).unwrap()).unwrap(),
            json!({ "continue": null, "items": [{
                "book": 1, "title": "책 1", "author": null, "progress": null,
                "last_opened_at": null, "missing": false,
                "hidden_work": { "title": "연작", "removed": 1 },
            }] })
        );
    }

    #[test]
    fn groups_and_what_is_in_them_reach_the_webview() {
        let dir = tempfile::tempdir().unwrap();
        let library = Arc::new(Library::new(dir.path()));
        library.with(|_| Ok(())).unwrap();
        let books = Arc::new(Reader::new(SharedLibrary(Arc::clone(&library))));
        let conn = Connection::open(dir.path().join("library.db")).unwrap();
        conn.execute_batch(
            "INSERT INTO book (id, title, title_source, added_at) VALUES
                 (1, '달', 'user', 4), (2, '별', 'user', 3), (3, '해', 'user', 2), (4, '강', 'user', 1);",
        )
        .unwrap();

        library
            .with(|store| {
                store.create_work("연작", &[BookId(2), BookId(3)])?;
                store.create_group("밤", &[BookId(3)])?;
                store.create_group("낮", &[BookId(4)])
            })
            .unwrap();
        library
            .with(|store| store.take_out_of_group(&[BookId(4)]))
            .unwrap();

        let view = to_value(list(&books, LibrarySort::Added).unwrap()).unwrap();
        assert_eq!(
            view["groups"],
            json!([{ "group": 2, "title": "낮" }, { "group": 1, "title": "밤" }])
        );
        let inside: Vec<_> = view["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| (&item["book"], item.get("group")))
            .collect();
        assert_eq!(
            inside,
            [
                (&json!(1), None),
                (&json!(2), Some(&json!(1))),
                (&json!(4), None)
            ]
        );
        for volume in view["items"][1]["work"]["volumes"].as_array().unwrap() {
            assert_eq!(volume["item"].get("group"), None, "작품의 파일에는 없다");
        }
        let error = library.with(|store| store.rename_group(GroupId(9), "밤"));
        assert_eq!(error, Err(AppError::from(ErrorCode::InvalidInput)));
    }

    /// 폴더의 묶음은 이름, 번호, 위의 묶음만 보낸다. 경로는 어디에도 없다.
    #[test]
    fn folder_groups_reach_the_webview_without_paths() {
        let dir = tempfile::tempdir().unwrap();
        let library = Arc::new(Library::new(&dir.path().join("data")));
        let novels = dir.path().join("소설");
        fs::create_dir_all(novels.join("판타지")).unwrap();
        fs::write(novels.join("판타지").join("달.txt"), "달이 떴다.").unwrap();
        fs::write(novels.join("별.txt"), "별이 졌다.").unwrap();
        let shared = SharedLibrary(Arc::clone(&library));
        let result = add_folder(&shared, &novels, &Cancel::default(), |_| {}).unwrap();
        library
            .with(|store| store.take_out_of_group(&[BookId(2)]))
            .unwrap();

        let books = Arc::new(Reader::new(shared));
        let view = to_value(list(&books, LibrarySort::Added).unwrap()).unwrap();

        assert_eq!(
            view["groups"],
            json!([
                { "group": 1, "title": "소설", "folder": true },
                { "group": 2, "title": "판타지", "parent": 1, "folder": true },
            ])
        );
        let item = |title: &str| {
            let items = view["items"].as_array().unwrap();
            items.iter().find(|item| item["title"] == title).unwrap()
        };
        assert_eq!(item("별")["group"], 1);
        assert_eq!(item("별").get("folder_group"), None);
        assert_eq!(item("달").get("group"), None);
        assert_eq!(item("달")["folder_group"], 2);
        let place = dir.path().file_name().unwrap().to_str().unwrap();
        for sent in [view.to_string(), format!("{result:?}")] {
            assert!(!sent.contains(place), "경로가 나갔다");
            assert!(!sent.contains(".txt"), "파일 이름이 나갔다");
        }
    }

    #[test]
    fn folder_progress_and_result_reach_the_webview() {
        let dir = tempfile::tempdir().unwrap();
        let library = Arc::new(Library::new(&dir.path().join("data")));
        let novels = dir.path().join("novels");
        fs::create_dir(&novels).unwrap();
        for number in 1..=250 {
            fs::write(novels.join(format!("{number:03}.txt")), "달이 떴다.").unwrap();
        }
        fs::write(novels.join("빈 파일.txt"), "").unwrap();
        let jobs = JobRunner::new().unwrap();
        let job = Arc::new(FolderJob::default());
        let add_watching = |on_progress: Box<dyn Fn(&Value) + Send + Sync>| {
            let (sender, received) = mpsc::channel();
            let channel = Channel::new(move |body| {
                let InvokeResponseBody::Json(json) = body else {
                    panic!("JSON이 아니다");
                };
                let progress = serde_json::from_str(&json).unwrap();
                on_progress(&progress);
                sender.send(progress).unwrap();
                Ok(())
            });
            let result = add(&library, &jobs, &job, novels.clone(), channel);
            let result = result.map(|result| to_value(result).unwrap());
            (result, received.try_iter().collect::<Vec<_>>())
        };

        let running = Arc::clone(&job);
        let (result, progress) = add_watching(Box::new(move |progress| {
            if progress["scanned"] == 100 {
                // 부른 쪽이 묶음을 맡긴 뒤에 취소해야 한다.
                while running.0.lock().unwrap().is_none() {
                    std::thread::yield_now();
                }
                running.hold(None);
            }
        }));
        assert_eq!(
            result.unwrap(),
            json!({
                "added": 100, "skipped_existing": 0, "skipped_unreadable": 0,
                "limit_reached": null, "cancelled": true,
            })
        );
        assert_eq!(
            progress,
            [
                json!({ "scanned": 0, "added": 0, "skipped": 0 }),
                json!({ "scanned": 100, "added": 100, "skipped": 0 }),
            ]
        );

        let deep = novels.join("1/2/3/4/5/6/7/8");
        fs::create_dir_all(deep).unwrap();
        let (result, progress) = add_watching(Box::new(|_| {}));
        assert_eq!(
            result.unwrap(),
            json!({
                "added": 150, "skipped_existing": 100, "skipped_unreadable": 1,
                "limit_reached": "depth", "cancelled": false,
            })
        );
        assert_eq!(
            progress.last(),
            Some(&json!({ "scanned": 200, "added": 100, "skipped": 100 }))
        );

        library.close();
        let (result, _) = add_watching(Box::new(|_| {}));
        assert_eq!(result.unwrap_err(), ErrorCode::Internal.into());
    }
}
