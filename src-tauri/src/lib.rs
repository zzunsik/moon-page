//! moon-page 앱의 Tauri 층. IPC 명령과 앱 수명 주기만 둔다.

mod commands;
mod ipc;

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

/// 앱을 실행한다.
///
/// # Panics
///
/// Tauri 런타임을 시작하지 못하면 패닉한다.
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![commands::app::app_info])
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
}
