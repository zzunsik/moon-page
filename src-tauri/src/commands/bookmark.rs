use moon_library::open::SessionId;
use moon_library::store::{BookId, BookmarkId};
use tauri::AppHandle;

use super::reader::{log_failure, with_books};
use crate::ipc::{AppError, Bookmark, ViewPos};

/// 화면의 자리에 북마크를 더한다. 같은 바이트에 이미 있으면 그것을 돌려준다.
#[tauri::command]
pub async fn bookmark_add(app: AppHandle, session: u64, at: ViewPos) -> Result<Bookmark, AppError> {
    with_books(app, move |books, _| {
        books
            .add_bookmark(SessionId(session), at.seg, at.place())
            .map(Into::into)
            .map_err(|error| log_failure("북마크를 더하지 못했다", error.into()))
    })
    .await
}

/// 책의 북마크. 책에 나오는 차례다.
#[tauri::command]
pub async fn bookmark_list(app: AppHandle, book: i64) -> Result<Vec<Bookmark>, AppError> {
    with_books(app, move |books, _| {
        books
            .bookmarks(BookId(book))
            .map(|found| found.into_iter().map(Into::into).collect())
            .map_err(|error| log_failure("북마크를 주지 못했다", error.into()))
    })
    .await
}

/// 북마크를 지운다. 이미 없으면 아무 일도 없다.
#[tauri::command]
pub async fn bookmark_remove(app: AppHandle, bookmark: i64) -> Result<(), AppError> {
    with_books(app, move |books, _| {
        books
            .remove_bookmark(BookmarkId(bookmark))
            .map_err(|error| log_failure("북마크를 지우지 못했다", error.into()))
    })
    .await
}
