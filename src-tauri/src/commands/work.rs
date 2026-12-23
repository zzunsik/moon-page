use moon_library::store::{BookId, WorkId};
use tauri::AppHandle;

use crate::ipc::AppError;
use crate::library::with_store;

/// 책 여러 권을 작품으로 묶고 작품 번호를 돌려준다. 순서는 파일 이름의 자연 정렬이다.
#[tauri::command]
pub async fn work_create(app: AppHandle, title: String, books: Vec<i64>) -> Result<i64, AppError> {
    with_store(app, move |store| {
        let work = store.create_work(&title, &ids(books))?;
        Ok(work.0)
    })
    .await
}

/// 작품의 끝에 책을 더한다.
#[tauri::command]
pub async fn work_add(app: AppHandle, work: i64, books: Vec<i64>) -> Result<(), AppError> {
    with_store(app, move |store| {
        store.add_to_work(WorkId(work), &ids(books))
    })
    .await
}

/// 작품의 순서를 `books`대로 바꾼다. 서재에 보이는 책이 빠짐없이 있어야 한다.
#[tauri::command]
pub async fn work_reorder(app: AppHandle, work: i64, books: Vec<i64>) -> Result<(), AppError> {
    with_store(app, move |store| {
        store.reorder_work(WorkId(work), &ids(books))
    })
    .await
}

/// 묶음을 푼다. 책과 읽기 기록은 그대로 남는다.
#[tauri::command]
pub async fn work_dissolve(app: AppHandle, work: i64) -> Result<(), AppError> {
    with_store(app, move |store| store.dissolve_work(WorkId(work))).await
}

fn ids(books: Vec<i64>) -> Vec<BookId> {
    books.into_iter().map(BookId).collect()
}
