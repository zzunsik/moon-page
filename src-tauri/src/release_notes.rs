//! 업데이트한 뒤 처음 켰을 때 새로워진 점을 보이게 한다(APP-06).
//!
//! 글은 웹뷰에 든 `CHANGELOG.md`에 있다. 여기서는 어느 버전부터 보일지만 정한다.

use crate::ipc::AppEvent;
use crate::library::Library;

/// 시작할 때 부른다. 아직 확인하지 않은 업데이트가 있으면 웹뷰에 알릴 것을 돌려준다.
pub fn at_start(library: &Library, current: &str) -> Option<AppEvent> {
    // 저장소를 열거나 읽지 못한 오류는 Library가 로그에 남긴다.
    let update = library.with(|store| store.unseen_update(current)).ok()??;
    Some(AppEvent::Updated {
        version: update.version,
        since: update.since,
    })
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use serde_json::{Value, json};

    use super::at_start;
    use crate::library::Library;

    /// 앱을 한 번 켰다 끄며, 켤 때 웹뷰에 알린 것을 돌려준다.
    fn start(data_dir: &Path, version: &str) -> Value {
        let library = Library::new(data_dir);
        let event = at_start(&library, version);
        library.close();
        serde_json::to_value(event).unwrap()
    }

    #[test]
    fn first_install_tells_nothing_and_the_next_version_tells_the_span() {
        let dir = tempfile::tempdir().unwrap();
        let installed = crate::app_version();

        assert_eq!(start(dir.path(), installed), Value::Null, "첫 설치");
        assert_eq!(start(dir.path(), installed), Value::Null, "다시 켬");
        assert_eq!(
            start(dir.path(), "999.0.0"),
            json!({ "type": "updated", "version": "999.0.0", "since": installed })
        );
    }

    #[test]
    fn library_of_an_older_app_tells_every_start_until_seen() {
        let dir = tempfile::tempdir().unwrap();
        let released =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/db/library-v2.db");
        fs::copy(released, dir.path().join("library.db")).unwrap();
        let version = crate::app_version();
        let told = json!({ "type": "updated", "version": version, "since": null });

        assert_eq!(start(dir.path(), version), told);
        assert_eq!(start(dir.path(), version), told, "닫지 않고 다시 켬");

        let library = Library::new(dir.path());
        library
            .with(|store| store.record_update_seen(version))
            .unwrap();
        library.close();
        assert_eq!(start(dir.path(), version), Value::Null, "닫은 뒤");
    }

    #[test]
    fn unreadable_library_tells_nothing() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("library.db"), "SQLite 파일이 아니다").unwrap();
        assert_eq!(start(dir.path(), "0.2.0"), Value::Null);
    }
}
