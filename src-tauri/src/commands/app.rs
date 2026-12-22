use std::io;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

use crate::ipc::{AppError, AppEvent, AppInfo, ErrorCode, ProblemReport, UiErrorCode};
use crate::lifecycle::Lifecycle;
use crate::{logging, os, report};

/// 앱과 웹뷰 버전, 라이선스 고지 유무를 알려 준다.
#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo {
        version: crate::app_version().to_owned(),
        webview_version: tauri::webview_version().ok(),
        // 고지 파일은 릴리스 빌드 이슈(#12)가 만든다. 그 전에는 보일 것이 없다.
        notices_available: false,
    }
}

/// 앱이 보내는 알림을 받기 시작한다.
#[tauri::command]
pub fn app_subscribe(app: AppHandle, events: Channel<AppEvent>) {
    // 데이터 폴더를 쓰지 못한 실행에는 Lifecycle이 없다.
    if let Some(lifecycle) = app.try_state::<Lifecycle>() {
        subscribe(&lifecycle, &events);
    }
}

fn subscribe(lifecycle: &Lifecycle, events: &Channel<AppEvent>) {
    if lifecycle.take_recovered() && events.send(AppEvent::RecoveredFromCrash).is_err() {
        log::warn!("RecoveredFromCrash를 보내지 못했다");
    }
}

/// 문제 보고서를 클립보드에 넣고 새 이슈 쓰기 페이지를 연다. 앱이 직접 보내지 않는다.
#[tauri::command]
pub async fn app_copy_problem_report(app: AppHandle) -> Result<ProblemReport, AppError> {
    let copied = tauri::async_runtime::spawn_blocking(move || {
        let report = problem_report(&app);
        hand_over(|| os::copy(&app, report), os::open_new_issue)
    });
    copied
        .await
        .unwrap_or_else(|_| Err(ErrorCode::Internal.into()))
}

fn problem_report(app: &AppHandle) -> String {
    let environment = report::Environment {
        app: crate::app_version().to_owned(),
        os: os::version(),
        webview: tauri::webview_version().ok(),
    };
    let log = app
        .path()
        .app_local_data_dir()
        .map_err(|_| io::Error::from(io::ErrorKind::NotFound))
        .and_then(|data_dir| logging::tail(&logging::dir(&data_dir), report::LOG_LINES));
    report::build(&environment, log)
}

/// 붙여 넣을 것이 없는데 페이지만 열리지 않게, 복사한 뒤에만 연다.
fn hand_over(
    copy: impl FnOnce() -> bool,
    open_page: impl FnOnce() -> bool,
) -> Result<ProblemReport, AppError> {
    if !copy() {
        log::error!("문제 보고서를 클립보드에 넣지 못했다");
        return Err(ErrorCode::Internal.into());
    }
    let page_opened = open_page();
    if !page_opened {
        log::warn!("새 이슈 쓰기 페이지를 열지 못했다");
    }
    Ok(ProblemReport { page_opened })
}

/// 웹뷰에서 난 오류의 종류를 로그에 남긴다.
#[tauri::command]
pub fn app_report_ui_error(code: UiErrorCode) {
    log::error!("화면 오류 {code:?}");
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;
    use std::sync::{Arc, Mutex};

    use tauri::ipc::{Channel, InvokeResponseBody};

    use super::{hand_over, subscribe};
    use crate::ipc::{ErrorCode, ProblemReport};
    use crate::lifecycle::Lifecycle;

    /// `data_dir`에서 앱을 시작하고 구독했을 때 웹뷰가 받는 JSON.
    fn events_after_start(data_dir: &Path) -> Vec<String> {
        let received = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&received);
        let channel = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else {
                panic!("JSON이 아닌 메시지");
            };
            sink.lock().unwrap().push(json);
            Ok(())
        });
        subscribe(&Lifecycle::start(data_dir).unwrap(), &channel);
        received.lock().unwrap().clone()
    }

    #[test]
    fn leftover_marker_sends_recovered_from_crash() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("running"), "").unwrap();
        assert_eq!(
            events_after_start(dir.path()),
            [r#"{"type":"recovered_from_crash"}"#],
            "실행 표시 파일이 남아 있었다"
        );
    }

    #[test]
    fn clean_start_sends_nothing() {
        let dir = tempfile::tempdir().unwrap();
        assert!(
            events_after_start(dir.path()).is_empty(),
            "실행 표시 파일이 없었다"
        );
    }

    #[test]
    fn issue_page_opens_only_after_the_report_is_copied() {
        assert_eq!(
            hand_over(|| false, || panic!("복사하지 못했는데 페이지를 열었다")),
            Err(ErrorCode::Internal.into())
        );
        for page_opened in [true, false] {
            assert_eq!(
                hand_over(|| true, || page_opened),
                Ok(ProblemReport { page_opened }),
                "복사는 됐다"
            );
        }
    }
}
