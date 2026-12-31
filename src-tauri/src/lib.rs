//! moon-page 앱의 Tauri 층. IPC 명령과 앱 수명 주기만 둔다.

mod backdrop;
mod closing;
mod commands;
mod files;
mod ipc;
mod library;
mod lifecycle;
mod logging;
mod os;
mod perf;
mod report;
mod update;
mod window_state;

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::{env, io};

use closing::Closing;
use commands::library::FolderJob;
use commands::moved_folder::MovedFolders;
use files::FileRequests;
use library::{Books, Library, SharedLibrary};
use lifecycle::Lifecycle;
use moon_library::jobs::JobRunner;
use tauri::{Manager, RunEvent};

/// 앱 버전을 돌려준다. `Cargo.toml`의 `version` 값과 같다.
///
/// ```
/// let version = moon_page_lib::app_version();
/// assert!(semver::Version::parse(version).is_ok());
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
    perf::start();
    let app = tauri::Builder::default()
        .manage(FileRequests::default())
        .manage(FolderJob::default())
        .manage(Arc::<MovedFolders>::default())
        .manage(Closing::default())
        // 첫 플러그인이어야 한다. 앱이 이미 떠 있으면 인자를 넘기고 여기서 프로세스를 끝낸다.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            os::focus_window(app);
            let args = args.into_iter().map(Into::into);
            files::open(app, files::from_args(args, Path::new(&cwd)));
        }))
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .on_page_load(commands::window::on_page_load)
        .on_window_event(files::on_window_event)
        .on_window_event(closing::on_window_event)
        .on_window_event(window_state::on_window_event)
        // 창은 만들어졌고 아직 보이지 않는다.
        .setup(|app| {
            window_state::start(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app::app_info,
            commands::app::app_subscribe,
            commands::app::app_close_ready,
            commands::app::app_copy_problem_report,
            commands::app::app_report_ui_error,
            commands::app::app_update_check_now,
            commands::app::app_open_external,
            commands::app::app_open_data_folder,
            commands::app::app_notices,
            commands::app::app_take_reader_guide,
            commands::library::library_list,
            commands::library::library_book_chapter,
            commands::library::library_remove,
            commands::library::library_relocate,
            commands::library::library_update_meta,
            commands::library::library_pick_files,
            commands::library::library_add_folder,
            commands::library::library_cancel_folder,
            commands::moved_folder::library_check_folders,
            commands::moved_folder::library_resolve_folders,
            commands::moved_folder::library_find_folder,
            commands::work::work_create,
            commands::work::work_add,
            commands::work::work_reorder,
            commands::work::work_dissolve,
            commands::group::group_create,
            commands::group::group_put,
            commands::group::group_take_out,
            commands::group::group_put_back,
            commands::group::group_rename,
            commands::group::group_dissolve,
            commands::bookmark::bookmark_add,
            commands::bookmark::bookmark_list,
            commands::bookmark::bookmark_remove,
            commands::reader::reader_open,
            commands::reader::reader_choose,
            commands::reader::reader_segment,
            commands::reader::reader_seek,
            commands::reader::reader_toc,
            commands::reader::reader_save_position,
            commands::reader::reader_seen_end,
            commands::reader::reader_next_file,
            commands::reader::reader_places,
            commands::reader::reader_encoding_preview,
            commands::reader::reader_set_encoding,
            commands::reader::reader_set_unwrap,
            commands::reader::reader_close,
            commands::search::search_start,
            commands::search::search_cancel,
            commands::settings::settings_get,
            commands::settings::settings_set,
            commands::font::font_import,
            commands::font::font_list,
            commands::font::font_remove,
            commands::font::font_bytes,
            commands::window::window_set_fullscreen,
            commands::window::window_show_page
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    // 플러그인(단일 인스턴스 검사)은 build에서 돌고 창은 run에서 뜬다. 그 사이에 준비한다.
    match data_dir(app.handle()) {
        Some(data_dir) => start(&app, &data_dir),
        None => eprintln!("데이터 폴더를 찾지 못했다"),
    }
    // 연결 프로그램으로 앱을 켰으면 그 파일이 인자로 온다. 화면이 뜰 때까지 기다렸다가 열린다.
    let cwd = env::current_dir().unwrap_or_default();
    files::open(app.handle(), files::from_args(env::args_os(), &cwd));

    app.run(|app, event| {
        if matches!(event, RunEvent::Exit) {
            // 저장소를 다 닫은 뒤에 정상 종료를 남긴다.
            if let Some(books) = app.try_state::<Arc<Books>>() {
                library::save_position_then(&books, || window_state::save(app));
                library::close(&books);
            }
            if let Some(lifecycle) = app.try_state::<Lifecycle>() {
                log_failure("실행 표시 파일을 지우지 못했다", lifecycle.finish());
            }
        }
    });
}

/// 앱 데이터 폴더(docs/architecture.md 6.6절).
///
/// 개발 빌드와 계측 빌드는 환경 변수 `MOON_PAGE_DATA_DIR`이 있으면 그 폴더를 쓴다. 연기 시험과 성능
/// 측정이 개발자의 실제 데이터를 건드리지 않게 한다.
fn data_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    if cfg!(any(debug_assertions, feature = "perf"))
        && let Some(dir) = env::var_os("MOON_PAGE_DATA_DIR")
    {
        return Some(dir.into());
    }
    app.path().app_local_data_dir().ok()
}

/// 로그, 실행 표시 파일, 저장소를 차례로 준비한다. 하나가 실패해도 앱은 뜬다.
///
/// 단일 인스턴스 검사는 이 함수보다 먼저 끝난다. 뒤에 뜬 앱은 여기까지 오지 않는다.
fn start(app: &tauri::App, data_dir: &Path) {
    if let Err(error) = logging::init(&logging::dir(data_dir)) {
        eprintln!("로그 파일을 열지 못했다: {:?}", error.kind());
    }
    log::info!("시작 {}", app_version());
    perf::init(data_dir);
    let lifecycle = Lifecycle::start(data_dir).map(|lifecycle| {
        app.manage(lifecycle);
    });
    log_failure("실행 표시 파일을 만들지 못했다", lifecycle);

    let library = JobRunner::new().map(|runner| {
        let library = Library::start(data_dir, &runner);
        app.manage(Arc::new(Books::new(SharedLibrary(Arc::clone(&library)))));
        app.manage(library);
        app.manage(runner);
    });
    log_failure("뒤 작업 스레드를 만들지 못했다", library);
}

/// 운영체제 오류 문구에는 경로가 들어갈 수 있어 종류만 남긴다(docs/architecture.md 7.6절).
fn log_failure(what: &str, result: io::Result<()>) {
    if let Err(error) = result {
        log::error!("{what}: {:?}", error.kind());
    }
}

#[cfg(test)]
mod tests {
    use semver::Version;

    use super::app_version;

    /// 시험판은 `0.2.0-rc.1`이다. 업데이트 확인과 설치기가 이 모양으로 새 버전을 견준다.
    #[test]
    fn app_version_is_semver() {
        let version = Version::parse(app_version()).expect("SemVer여야 한다");
        assert_eq!(version.build.as_str(), "", "빌드 꼬리표를 쓰지 않는다");
        let pre = version.pre.as_str();
        assert!(
            pre.is_empty() || pre.starts_with("rc."),
            "시험판은 rc.N이다: {pre:?}"
        );
    }
}
