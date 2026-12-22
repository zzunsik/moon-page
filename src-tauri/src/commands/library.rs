use tauri::AppHandle;

use crate::ipc::{AppError, ErrorCode};
use crate::{files, os};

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
