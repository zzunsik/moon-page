use moon_library::store::{BookId, GroupId};
use tauri::AppHandle;

use crate::ipc::AppError;
use crate::library::with_store;

/// 서재에 묶음을 만들어 책을 넣고 묶음 번호를 돌려준다. 다른 묶음에 있던 책은 옮긴다.
#[tauri::command]
pub async fn group_create(app: AppHandle, title: String, books: Vec<i64>) -> Result<i64, AppError> {
    with_store(app, move |store| {
        let group = store.create_group(&title, &ids(books))?;
        Ok(group.0)
    })
    .await
}

/// 묶음에 책을 넣는다. 작품에 든 책이면 작품이 통째로 들어간다.
#[tauri::command]
pub async fn group_put(app: AppHandle, group: i64, books: Vec<i64>) -> Result<(), AppError> {
    with_store(app, move |store| {
        store.put_in_group(GroupId(group), &ids(books))
    })
    .await
}

/// 책을 묶음에서 뺀다. 책은 서재에 남는다.
#[tauri::command]
pub async fn group_take_out(app: AppHandle, books: Vec<i64>) -> Result<(), AppError> {
    with_store(app, move |store| store.take_out_of_group(&ids(books))).await
}

/// 책을 파일이 있는 폴더의 묶음으로 되돌린다. 작품에 든 책이면 작품이 통째로 움직인다.
#[tauri::command]
pub async fn group_put_back(app: AppHandle, books: Vec<i64>) -> Result<(), AppError> {
    with_store(app, move |store| store.put_in_folder_group(&ids(books))).await
}

/// 묶음의 이름을 고친다.
#[tauri::command]
pub async fn group_rename(app: AppHandle, group: i64, title: String) -> Result<(), AppError> {
    with_store(app, move |store| store.rename_group(GroupId(group), &title)).await
}

/// 묶음을 푼다. 책과 읽기 기록은 그대로 남는다.
#[tauri::command]
pub async fn group_dissolve(app: AppHandle, group: i64) -> Result<(), AppError> {
    with_store(app, move |store| store.dissolve_group(GroupId(group))).await
}

fn ids(books: Vec<i64>) -> Vec<BookId> {
    books.into_iter().map(BookId).collect()
}
