use std::path::Path;
use std::sync::Arc;

use moon_library::store::{BookId, LibrarySort};
use tauri::AppHandle;

use super::reader::{log_failure, with_books};
use crate::ipc::{AppError, ErrorCode, LibraryView};
use crate::library::{Books, with_store};
use crate::{files, os};

/// 서재의 책과 이어 읽기 카드를 돌려준다.
#[tauri::command]
pub async fn library_list(app: AppHandle, sort: LibrarySort) -> Result<LibraryView, AppError> {
    with_books(app, move |books, _| list(books, sort)).await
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

fn relocate(books: &Arc<Books>, book: BookId, path: &Path) -> Result<(), AppError> {
    books
        .relocate(book, path)
        .map_err(|error| log_failure(&format!("책 {}의 파일을 잇지 못했다", book.0), error.into()))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::Arc;

    use moon_library::open::Reader;
    use moon_library::store::{BookId, LibrarySort};
    use rusqlite::Connection;
    use serde_json::{json, to_value};

    use super::{list, relocate};
    use crate::ipc::{AppError, ErrorCode};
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
}
