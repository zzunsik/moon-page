use moon_library::store::{Store, StoreError};
use serde_json::{Map, Value};
use tauri::AppHandle;

use crate::ipc::{AppError, Settings};
use crate::library::with_store;

/// 기본값을 채운 설정 전체를 돌려준다.
#[tauri::command]
pub async fn settings_get(app: AppHandle) -> Result<Settings, AppError> {
    with_store(app, |store| get(store)).await
}

/// `patch`에 있는 키만 바꾸고 설정 전체를 돌려준다. `null`은 기본값으로 되돌린다.
#[tauri::command]
pub async fn settings_set(app: AppHandle, patch: Map<String, Value>) -> Result<Settings, AppError> {
    with_store(app, move |store| set(store, &patch)).await
}

fn get(store: &Store) -> Result<Settings, StoreError> {
    let loaded = store.settings()?;
    if !loaded.invalid_keys.is_empty() {
        // 앱이 아는 키 이름만 들어 있다. 값은 남기지 않는다.
        log::warn!("잘못된 설정 대신 기본값을 쓴다: {:?}", loaded.invalid_keys);
    }
    Ok(loaded.settings.into())
}

fn set(store: &mut Store, patch: &Map<String, Value>) -> Result<Settings, StoreError> {
    store.update_settings(patch).map(Into::into)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use serde_json::{Map, Value, json, to_value};

    use super::{get, set};
    use crate::ipc::{AppError, ErrorCode, Settings};
    use crate::library::Library;

    /// 앱을 새로 켠 것처럼 저장소를 다시 열어 설정을 읽는다.
    fn read_after_restart(data_dir: &Path) -> Settings {
        Library::new(data_dir).with(|store| get(store)).unwrap()
    }

    fn patch(value: Value) -> Map<String, Value> {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn saved_settings_are_read_after_restart() {
        let dir = tempfile::tempdir().unwrap();
        let patch = patch(json!({ "typo.size": 22, "theme.name": "sepia" }));

        let saved = Library::new(dir.path())
            .with(|store| set(store, &patch))
            .unwrap();

        let read = read_after_restart(dir.path());
        assert_eq!(read, saved, "저장하고 받은 값과 다시 켜서 읽은 값");
        let json = to_value(read).unwrap();
        assert_eq!(json["typo.size"], 22);
        assert_eq!(json["theme.name"], "sepia");
        assert_eq!(json["typo.max_line"], 38, "바꾸지 않은 키는 기본값이다");
    }

    #[test]
    fn unknown_key_is_invalid_input_and_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let before = read_after_restart(dir.path());
        let patch = patch(json!({ "typo.size": 22, "no.such.key": 1 }));

        let result = Library::new(dir.path()).with(|store| set(store, &patch));

        assert_eq!(result, Err(AppError::from(ErrorCode::InvalidInput)));
        assert_eq!(read_after_restart(dir.path()), before);
    }

    #[test]
    fn custom_keys_are_read_after_restart() {
        let dir = tempfile::tempdir().unwrap();
        let custom = json!({ "bookmark": ["Ctrl+D"], "mode": [] });

        Library::new(dir.path())
            .with(|store| set(store, &patch(json!({ "keys.custom": custom }))))
            .unwrap();

        let json = to_value(read_after_restart(dir.path())).unwrap();
        assert_eq!(json["keys.custom"], custom);
    }
}
