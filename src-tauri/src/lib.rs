//! moon-page 앱의 Tauri 층. IPC 명령과 앱 수명 주기만 둔다.

mod commands;
mod ipc;
mod lifecycle;
mod logging;
mod os;
mod report;

use std::io;
use std::path::Path;

use lifecycle::Lifecycle;
use tauri::{Manager, RunEvent};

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
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![
            commands::app::app_info,
            commands::app::app_subscribe,
            commands::app::app_copy_problem_report,
            commands::app::app_report_ui_error
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    // 플러그인(단일 인스턴스 검사)은 build에서 돌고 창은 run에서 뜬다. 그 사이에 준비한다.
    match app.path().app_local_data_dir() {
        Ok(data_dir) => start(&app, &data_dir),
        Err(_) => eprintln!("데이터 폴더를 찾지 못했다"),
    }

    app.run(|app, event| {
        if let (RunEvent::Exit, Some(lifecycle)) = (event, app.try_state::<Lifecycle>()) {
            log_failure("실행 표시 파일을 지우지 못했다", lifecycle.finish());
        }
    });
}

/// 로그와 실행 표시 파일을 준비한다. 둘 다 없어도 앱은 뜬다.
fn start(app: &tauri::App, data_dir: &Path) {
    if let Err(error) = logging::init(&logging::dir(data_dir)) {
        eprintln!("로그 파일을 열지 못했다: {:?}", error.kind());
    }
    log::info!("시작 {}", app_version());
    let lifecycle = Lifecycle::start(data_dir).map(|lifecycle| {
        app.manage(lifecycle);
    });
    log_failure("실행 표시 파일을 만들지 못했다", lifecycle);
}

/// 운영체제 오류 문구에는 경로가 들어갈 수 있어 종류만 남긴다(docs/architecture.md 7.6절).
fn log_failure(what: &str, result: io::Result<()>) {
    if let Err(error) = result {
        log::error!("{what}: {:?}", error.kind());
    }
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
