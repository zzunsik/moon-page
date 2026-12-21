//! moon-page 앱의 Tauri 층. IPC 명령과 앱 수명 주기만 둔다.

/// 앱 버전을 돌려준다. `Cargo.toml`의 `version` 값과 같다.
///
/// ```
/// let version = moon_page_lib::app_version();
/// assert_eq!(version.split('.').count(), 3);
/// ```
#[must_use]
pub fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// 웹뷰가 부르는 IPC 명령. 이름을 바꾸면 `build.rs`와 capabilities도 바꾼다.
mod commands {
    /// 앱 버전을 웹뷰에 알려 준다.
    #[tauri::command]
    pub fn app_version() -> &'static str {
        super::app_version()
    }
}

/// 앱을 실행한다.
///
/// # Panics
///
/// Tauri 런타임을 시작하지 못하면 패닉한다.
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![commands::app_version])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::app_version;

    #[test]
    fn app_version_is_semver_core() {
        let parts: Vec<&str> = app_version().split('.').collect();
        assert_eq!(parts.len(), 3, "major.minor.patch 형식이어야 한다");
        for part in parts {
            assert!(
                !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()),
                "숫자가 아닌 부분: {part:?}"
            );
        }
    }

    #[test]
    fn deliberately_failing() {
        assert_eq!(1 + 1, 3, "CI 실패 확인용(#4). 머지하지 않는다");
    }
}
