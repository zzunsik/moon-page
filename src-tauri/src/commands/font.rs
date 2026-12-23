use std::path::PathBuf;
use std::sync::Arc;

use moon_library::fonts;
use moon_library::jobs::JobRunner;
use moon_library::store::{FontId, Store, StoreError};
use tauri::ipc::Response;
use tauri::{AppHandle, Manager};

use super::reader::with_books;
use crate::ipc::{AppError, ErrorCode, FontInfo};
use crate::library::{Library, SharedLibrary, with_store};
use crate::os;

/// 글꼴 파일을 고르게 하고 앱 데이터 폴더로 복사한다. 고르지 않으면 `cancelled`다.
#[tauri::command]
pub async fn font_import(app: AppHandle) -> Result<FontInfo, AppError> {
    let dialog = app.clone();
    // 블로킹 스레드에서 대화 상자를 기다린다. 경로는 웹뷰로 보내지 않는다.
    with_books(app, move |books, jobs| {
        let path = os::pick_font(&dialog).ok_or(ErrorCode::Cancelled)?;
        import(&books.databases().0, jobs, path)
    })
    .await
}

/// 불러온 글꼴을 돌려준다.
#[tauri::command]
pub async fn font_list(app: AppHandle) -> Result<Vec<FontInfo>, AppError> {
    with_store(app, |store| list(store)).await
}

/// 글꼴을 목록에서 빼고 복사본을 지운다. 쓰던 글꼴이면 본문 글꼴 설정도 기본값으로 돌아간다.
#[tauri::command]
pub async fn font_remove(app: AppHandle, font: i64) -> Result<(), AppError> {
    with_library(app, move |library| remove(library, FontId(font))).await
}

/// 글꼴 파일의 바이트. 웹뷰가 `ArrayBuffer`로 받는다. 복사본이 없거나 바뀌었으면 `font_invalid`다.
#[tauri::command]
pub async fn font_bytes(app: AppHandle, font: i64) -> Result<Response, AppError> {
    with_library(app, move |library| {
        bytes(library, FontId(font)).map(Response::new)
    })
    .await
}

/// 창이 멈추지 않게 블로킹 스레드에서 돈다.
async fn with_library<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Arc<Library>) -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    let result = tauri::async_runtime::spawn_blocking(move || {
        // 데이터 폴더를 찾지 못한 실행에는 Library가 없다.
        let library = app.try_state::<Arc<Library>>().ok_or(ErrorCode::Internal)?;
        work(&library)
    });
    result
        .await
        .unwrap_or_else(|_| Err(ErrorCode::Internal.into()))
}

fn list(store: &Store) -> Result<Vec<FontInfo>, StoreError> {
    Ok(store.fonts()?.into_iter().map(Into::into).collect())
}

/// 해석하다 패닉해도 앱이 멈추지 않게 뒤 작업에서 검사한다.
fn import(library: &Arc<Library>, jobs: &JobRunner, path: PathBuf) -> Result<FontInfo, AppError> {
    let library = Arc::clone(library);
    let importing = jobs.spawn(move || {
        let data_dir = library.data_dir().to_owned();
        fonts::import(&SharedLibrary(library), &data_dir, &path)
    });
    let font = importing
        .join()
        .map_err(|_| AppError::from(ErrorCode::FontInvalid))?
        .map_err(|error| log_failure("글꼴을 불러오지 못했다", error))?;
    log::info!("글꼴 {}을 불러왔다", font.id.0);
    Ok(font.into())
}

fn remove(library: &Arc<Library>, font: FontId) -> Result<(), AppError> {
    let dbs = SharedLibrary(Arc::clone(library));
    match fonts::remove(&dbs, library.data_dir(), font) {
        // 목록에서는 빠졌다. 남은 파일은 같은 글꼴을 다시 불러올 때 쓰인다.
        Err(error @ fonts::FontError::Save(_)) => {
            log_failure("글꼴 복사본을 지우지 못했다", error);
            Ok(())
        }
        removed => {
            removed.map_err(|error| log_failure(&format!("글꼴 {}을 빼지 못했다", font.0), error))
        }
    }
}

fn bytes(library: &Arc<Library>, font: FontId) -> Result<Vec<u8>, AppError> {
    let dbs = SharedLibrary(Arc::clone(library));
    fonts::bytes(&dbs, library.data_dir(), font)
        .map_err(|error| log_failure(&format!("글꼴 {}을 읽지 못했다", font.0), error))
}

/// 원인의 문구에는 경로가 섞일 수 있어 종류만 적는다. 저장소 오류는 저장소가 이미 남겼다.
fn log_failure(what: &str, error: fonts::FontError<AppError>) -> AppError {
    match &error {
        fonts::FontError::Store(_) => {}
        fonts::FontError::Read(cause) | fonts::FontError::Save(cause) => {
            log::warn!("{what}: {error} {:?}", cause.kind());
        }
        _ => log::warn!("{what}: {error}"),
    }
    error.into()
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;
    use std::sync::Arc;

    use moon_library::jobs::JobRunner;
    use moon_library::store::FontId;
    use serde_json::{json, to_value};

    use super::{bytes, import, list, remove};
    use crate::ipc::{AppError, ErrorCode};
    use crate::library::Library;

    #[test]
    fn fonts_and_failures_reach_the_webview() {
        let dir = tempfile::tempdir().unwrap();
        let library = Arc::new(Library::new(&dir.path().join("데이터")));
        let jobs = JobRunner::new().unwrap();
        let maru_buri = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../public/fonts/maruburi/MaruBuri-Regular.otf");

        let font = to_value(import(&library, &jobs, maru_buri.clone()).unwrap()).unwrap();
        let file_name = font["file_name"].as_str().unwrap();
        assert_eq!(
            font,
            json!({ "id": 1, "family": "마루 부리OTF 중간", "file_name": file_name })
        );
        let listed = || to_value(library.with(|store| list(store)).unwrap()).unwrap();
        assert_eq!(listed(), json!([font]));
        assert!(bytes(&library, FontId(1)).unwrap() == fs::read(maru_buri).unwrap());

        let picked = dir.path().join("고른 것.ttf");
        let refused = |content: &[u8]| {
            fs::write(&picked, content).unwrap();
            import(&library, &jobs, picked.clone()).unwrap_err()
        };
        assert_eq!(refused(b"text"), AppError::from(ErrorCode::FontInvalid));
        assert_eq!(
            refused(&vec![0; 50 * 1024 * 1024 + 1]),
            AppError::from(ErrorCode::FontTooLarge)
        );
        fs::remove_file(&picked).unwrap();
        assert_eq!(
            import(&library, &jobs, picked),
            Err(ErrorCode::FontInvalid.into())
        );

        fs::remove_file(dir.path().join("데이터/fonts").join(file_name)).unwrap();
        assert_eq!(
            bytes(&library, FontId(1)),
            Err(ErrorCode::FontInvalid.into())
        );
        remove(&library, FontId(1)).unwrap();
        assert_eq!(listed(), json!([]));
    }
}
