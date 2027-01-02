use std::io;
use std::path::Path;
use std::sync::Arc;

use moon_library::jobs::JobRunner;
use moon_library::store::Store;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Window};

use crate::ipc::{
    AppError, AppEvent, AppInfo, ErrorCode, ExternalPage, ProblemReport, UiErrorCode, UpdateStatus,
};
use crate::library::{Library, with_store};
use crate::lifecycle::Lifecycle;
use crate::{closing, files, logging, os, release_notes, report, update};

/// 의존성과 글꼴의 라이선스 고지. 설치 파일을 만들 때만 앱에 넣는다(docs/architecture.md 3.3절).
const NOTICES: &str = "licenses/third-party.txt";

/// 앱과 웹뷰 버전, 라이선스 고지 유무를 알려 준다.
#[tauri::command]
pub fn app_info(app: AppHandle) -> AppInfo {
    AppInfo {
        version: crate::app_version().to_owned(),
        webview_version: tauri::webview_version().ok(),
        notices_available: has_notices(&app),
    }
}

/// 라이선스 고지의 글. 없으면 `internal`이다. 화면은 있을 때만 부른다.
#[tauri::command]
pub async fn app_notices(app: AppHandle) -> Result<String, AppError> {
    let notices = has_notices(&app)
        .then(|| app.asset_resolver().get(NOTICES.to_owned()))
        .flatten();
    let Some(notices) = notices else {
        log::error!("라이선스 고지를 읽지 못했다");
        return Err(ErrorCode::Internal.into());
    };
    Ok(String::from_utf8_lossy(&notices.bytes).into_owned())
}

/// 읽어서 확인하지 않는다. Tauri는 없는 파일을 달라고 하면 `index.html`을 준다.
fn has_notices(app: &AppHandle) -> bool {
    app.asset_resolver()
        .iter()
        .any(|(name, _)| is_notices(&name))
}

/// 앱에 든 파일의 이름은 `/`로 시작한다.
fn is_notices(asset: &str) -> bool {
    asset.trim_start_matches('/') == NOTICES
}

/// 앱이 보내는 알림을 받기 시작한다.
#[tauri::command]
pub fn app_subscribe(app: AppHandle, events: Channel<AppEvent>) {
    // 데이터 폴더를 쓰지 못한 실행에는 Lifecycle이 없다.
    if let Some(lifecycle) = app.try_state::<Lifecycle>() {
        subscribe(&lifecycle, &events);
    }
    files::connect(&app, events.clone());
    // 받을 채널이 생긴 뒤라야 결과를 알릴 수 있어 업데이트 확인도 여기서 맡긴다.
    if let (Some(runner), Some(library)) = (
        app.try_state::<JobRunner>(),
        app.try_state::<Arc<Library>>(),
    ) {
        let library = Arc::clone(&library);
        runner.spawn(move || {
            if let Some(event) = update::at_start(&library)
                && events.send(event).is_err()
            {
                log::warn!("업데이트 알림을 보내지 못했다");
            }
        });
    }
    tauri::async_runtime::spawn_blocking(move || tell_updated(&app));
}

/// 업데이트한 뒤 처음 켰으면 알린다. 함께 받은 책이 있으면 웹뷰가 그 책을 먼저 열게, 책을 알린 뒤에 보낸다.
fn tell_updated(app: &AppHandle) {
    files::finish_waiting(app);
    let Some(library) = app.try_state::<Arc<Library>>() else {
        return;
    };
    if let Some(event) = release_notes::at_start(&library, crate::app_version())
        && let Some(events) = app.state::<files::FileRequests>().webview()
        && events.send(event).is_err()
    {
        log::warn!("새로워진 점을 알리지 못했다");
    }
}

/// 웹뷰가 읽던 위치를 다 보냈다. 닫기를 기다리던 창을 닫는다.
#[tauri::command]
pub fn app_close_ready(window: Window) {
    closing::finish(&window);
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
        hand_over(
            || os::copy(&app, report),
            || os::open_page(ExternalPage::NewIssue),
        )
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
    let log = crate::data_dir(app)
        .ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))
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

/// 간격과 상관없이 바로 업데이트를 확인한다. 꺼져 있거나 아직 고르지 않았으면 요청하지 않는다.
#[tauri::command]
pub async fn app_update_check_now(app: AppHandle) -> Result<UpdateStatus, AppError> {
    let checked = tauri::async_runtime::spawn_blocking(move || {
        app.try_state::<Arc<Library>>()
            .ok_or_else(|| ErrorCode::Internal.into())
            .and_then(|library| update::check_now(&library))
    });
    checked
        .await
        .unwrap_or_else(|_| Err(ErrorCode::Internal.into()))
}

/// 앱이 정한 페이지를 시스템 브라우저로 연다.
#[tauri::command]
pub async fn app_open_external(target: ExternalPage) -> Result<(), AppError> {
    let opened = tauri::async_runtime::spawn_blocking(move || os::open_page(target));
    if opened.await.unwrap_or(false) {
        return Ok(());
    }
    log::error!("{target:?} 페이지를 열지 못했다");
    Err(ErrorCode::Internal.into())
}

/// 앱 데이터 폴더를 파일 탐색기로 연다. 사본을 만들거나 다른 PC로 옮길 때 쓴다(DATA-06).
#[tauri::command]
pub async fn app_open_data_folder(app: AppHandle) -> Result<(), AppError> {
    let opened = tauri::async_runtime::spawn_blocking(move || {
        let data_dir = crate::data_dir(&app).ok_or(ErrorCode::DataFolderMissing)?;
        open_folder(&data_dir, os::open_folder)
    });
    opened
        .await
        .unwrap_or_else(|_| Err(ErrorCode::Internal.into()))
}

/// 경로는 로그에 남기지 않는다.
fn open_folder(path: &Path, open: impl FnOnce(&Path) -> bool) -> Result<(), AppError> {
    if !path.is_dir() {
        log::error!("데이터 폴더가 없다");
        return Err(ErrorCode::DataFolderMissing.into());
    }
    if !open(path) {
        log::error!("데이터 폴더를 열지 못했다");
        return Err(ErrorCode::DataFolderFailed.into());
    }
    Ok(())
}

/// 읽기 화면의 첫 실행 안내를 보일지. 처음 부를 때만 `true`다.
#[tauri::command]
pub async fn app_take_reader_guide(app: AppHandle) -> Result<bool, AppError> {
    with_store(app, Store::take_reader_guide).await
}

/// 사용자가 업데이트한 뒤의 새로워진 점을 닫았다.
#[tauri::command]
pub async fn app_release_notes_seen(app: AppHandle) -> Result<(), AppError> {
    with_store(app, |store| store.record_update_seen(crate::app_version())).await
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;
    use std::sync::{Arc, Mutex};

    use tauri::ipc::{Channel, InvokeResponseBody};

    use super::{hand_over, is_notices, open_folder, subscribe};
    use crate::ipc::{ErrorCode, ExternalPage, ProblemReport};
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

    /// 이 판정이 틀리면 설치한 앱에서 고지 단추가 사라진다. 개발 빌드에는 고지가 없어 화면 시험으로는
    /// 보지 못한다.
    #[test]
    fn notices_are_found_by_the_name_the_bundle_gives() {
        assert!(is_notices("/licenses/third-party.txt"));
        for other in [
            "/index.html",
            "/licenses/MaruBuri-OFL.txt",
            "/assets/licenses/third-party.txt",
        ] {
            assert!(!is_notices(other), "{other}");
        }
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

    /// 화면은 이름만 넘긴다. 주소를 넘기는 길은 없다.
    #[test]
    fn only_the_three_named_pages_are_accepted() {
        let page = |json: &str| serde_json::from_str::<ExternalPage>(json);
        assert!(matches!(page(r#""releases""#), Ok(ExternalPage::Releases)));
        assert!(matches!(page(r#""new_issue""#), Ok(ExternalPage::NewIssue)));
        assert!(matches!(
            page(r#""repository""#),
            Ok(ExternalPage::Repository)
        ));
        for refused in [
            r#""https://example.com""#,
            r#""https://github.com/zzunsik/moon-page""#,
            r#""Releases""#,
            r#""""#,
            r#"{"repository":"https://example.com"}"#,
            "null",
            "0",
        ] {
            assert!(page(refused).is_err(), "받으면 안 된다: {refused}");
        }
    }

    #[test]
    fn data_folder_that_cannot_be_opened_is_told_apart_from_a_missing_one() {
        let dir = tempfile::tempdir().unwrap();
        let mut opened = Vec::new();
        let mut open = |answer: bool| {
            open_folder(dir.path(), |path| {
                opened.push(path.to_owned());
                answer
            })
        };
        assert_eq!(open(true), Ok(()));
        assert_eq!(open(false), Err(ErrorCode::DataFolderFailed.into()));
        assert_eq!(opened, [dir.path(), dir.path()]);

        let file = dir.path().join("파일");
        fs::write(&file, "").unwrap();
        for gone in [dir.path().join("없는 폴더"), file] {
            assert_eq!(
                open_folder(&gone, |_| panic!("없는 폴더를 열었다")),
                Err(ErrorCode::DataFolderMissing.into())
            );
        }
    }
}
