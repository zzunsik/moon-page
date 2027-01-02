//! 사용자가 고른 파일을 서재에 넣고 웹뷰에 알린다(docs/architecture.md 7.4절).
//!
//! 경로가 들어오는 네 길(대화상자, 끌어다 놓기, 첫 실행의 명령줄 인자, 단일 인스턴스로 넘어온
//! 인자)이 모두 [`open`]을 지난다.

use std::collections::VecDeque;
use std::ffi::OsString;
use std::path::{Path, PathBuf, absolute};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use moon_library::intake::{Intake, add_files};
use tauri::ipc::Channel;
use tauri::{AppHandle, DragDropEvent, Manager, Window, WindowEvent};

use crate::ipc::{AppError, AppEvent, ErrorCode};
use crate::library::{Library, SharedLibrary};
use crate::perf;

/// 아직 처리하지 않은 파일과, 결과를 받을 웹뷰.
///
/// 앱을 만들기 전부터 있어야 한다. 앱이 뜨는 중에도 두 번째 실행이 파일을 넘길 수 있다.
#[derive(Default)]
pub struct FileRequests {
    /// 한 번에 고른 파일끼리 묶는다.
    waiting: Mutex<VecDeque<Vec<PathBuf>>>,
    webview: Mutex<Option<Channel<AppEvent>>>,
    /// 온 차례대로 알리려고 한 번에 한 묶음만 처리한다.
    working: Mutex<()>,
}

impl FileRequests {
    pub fn webview(&self) -> Option<Channel<AppEvent>> {
        lock(&self.webview).clone()
    }

    /// 기다리는 파일을 온 차례대로 `add`에 넘기고 결과를 웹뷰로 보낸다.
    /// 받을 웹뷰가 아직 없으면 그대로 둔다.
    fn handle(&self, add: impl Fn(&[PathBuf]) -> AppEvent) {
        let _working = lock(&self.working);
        while let Some(webview) = self.webview() {
            let Some(paths) = lock(&self.waiting).pop_front() else {
                return;
            };
            if webview.send(add(&paths)).is_err() {
                log::warn!("파일을 연 결과를 보내지 못했다");
            }
        }
    }
}

fn lock<T>(value: &Mutex<T>) -> MutexGuard<'_, T> {
    value.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 파일을 서재에 넣고 결과를 `AppEvent`로 알린다. 웹뷰가 아직 없으면 생긴 뒤에 한다.
pub fn open(app: &AppHandle, paths: Vec<PathBuf>) {
    if !paths.is_empty() {
        perf::mark("file_open");
        lock(&app.state::<FileRequests>().waiting).push_back(paths);
        handle_waiting(app);
    }
}

/// 이제부터 `events`로 알린다. 기다리던 파일도 처리한다.
pub fn connect(app: &AppHandle, events: Channel<AppEvent>) {
    *lock(&app.state::<FileRequests>().webview) = Some(events);
    handle_waiting(app);
}

/// 창이 멈추지 않게 블로킹 스레드에서 돈다.
fn handle_waiting(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || finish_waiting(&app));
}

/// 기다리던 파일을 모두 처리하고 알린 뒤에 돌아온다. 다른 스레드가 처리하는 중이면 끝나기를 기다린다.
///
/// 메인 스레드에서 부르지 않는다.
pub fn finish_waiting(app: &AppHandle) {
    // 데이터 폴더를 찾지 못한 실행에는 Library가 없다.
    let library = app.try_state::<Arc<Library>>();
    app.state::<FileRequests>().handle(|paths| match &library {
        Some(library) => add(library, paths),
        None => AppEvent::OpenFailed {
            error: ErrorCode::Internal.into(),
        },
    });
}

fn add(library: &Arc<Library>, paths: &[PathBuf]) -> AppEvent {
    let event = match add_files(&SharedLibrary(Arc::clone(library)), paths) {
        Ok(intake) => outcome(intake),
        Err(error) => AppEvent::OpenFailed { error },
    };
    match &event {
        AppEvent::OpenFailed { error } => {
            log::warn!("파일 {}개를 넣지 못했다: {:?}", paths.len(), error.code);
        }
        _ => log::info!("파일 {}개를 넣었다: {event:?}", paths.len()),
    }
    event
}

/// 한 권이면 바로 연다. 여럿이면 어느 것을 읽을지 알 수 없어 넣기만 한다.
fn outcome(intake: Intake<AppError>) -> AppEvent {
    let Intake {
        books,
        added,
        failed,
    } = intake;
    let failures = failed.len();
    match (&books[..], failed.into_iter().next()) {
        ([book], None) => AppEvent::OpenRequested { book: book.0 },
        ([], Some(error)) => AppEvent::OpenFailed {
            error: error.into(),
        },
        _ => AppEvent::FilesAdded {
            added,
            existing: books.len() - added,
            failed: failures,
        },
    }
}

/// 명령줄 인자에서 파일을 고른다. 첫 인자는 실행 파일이라 뺀다.
///
/// 연결 프로그램은 절대 경로를 넘긴다. 없는 파일이어도 사용자에게 알려야 하므로 남긴다.
/// 상대 경로는 파일이 있을 때만 받는다. 없으면 `--flag` 같은 다른 인자와 구별할 수 없다.
pub fn from_args(args: impl IntoIterator<Item = OsString>, cwd: &Path) -> Vec<PathBuf> {
    args.into_iter()
        .skip(1)
        .filter(|arg| !arg.is_empty())
        .filter_map(|arg| {
            let path = absolute(cwd.join(&arg)).ok()?;
            (Path::new(&arg).is_absolute() || path.exists()).then_some(path)
        })
        .collect()
}

/// 파일을 창 위로 끌면 놓을 곳을 보이고, 놓으면 연다.
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::DragDrop(event) = event else {
        return;
    };
    let Some(Drag { over, dropped }) = drag(event) else {
        return;
    };
    let app = window.app_handle();
    open(app, dropped);
    if let Some(webview) = app.state::<FileRequests>().webview() {
        // 웹뷰가 닫혔으면 받을 곳이 없다.
        let _ = webview.send(AppEvent::FileDrag { over });
    }
}

/// 끌어다 놓기 하나에 할 일.
#[derive(Debug, PartialEq)]
struct Drag {
    /// 놓을 곳을 보일지.
    over: bool,
    /// 놓아서 열 파일.
    dropped: Vec<PathBuf>,
}

/// 끄는 중에 움직인 것처럼 달라지는 것이 없으면 `None`이다.
fn drag(event: &DragDropEvent) -> Option<Drag> {
    let (over, dropped) = match event {
        DragDropEvent::Enter { paths, .. } => (!paths.is_empty(), Vec::new()),
        DragDropEvent::Drop { paths, .. } => (false, paths.clone()),
        DragDropEvent::Leave => (false, Vec::new()),
        _ => return None,
    };
    Some(Drag { over, dropped })
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, mpsc};

    use serde_json::{Value, json, to_value};
    use tauri::ipc::{Channel, InvokeResponseBody};
    use tauri::{DragDropEvent, PhysicalPosition};

    use super::{Drag, FileRequests, add, drag, from_args, lock};
    use crate::ipc::AppEvent;
    use crate::library::Library;
    use crate::logging;

    fn channel() -> (Channel<AppEvent>, mpsc::Receiver<Value>) {
        let (sender, received) = mpsc::channel();
        let channel = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else {
                panic!("JSON이 아니다");
            };
            sender.send(serde_json::from_str(&json).unwrap()).unwrap();
            Ok(())
        });
        (channel, received)
    }

    #[test]
    fn files_that_came_before_the_webview_are_opened_in_order() {
        let requests = FileRequests::default();
        let handled = RefCell::new(Vec::new());
        let handle = || {
            requests.handle(|paths| {
                handled.borrow_mut().push(paths.to_vec());
                let book = i64::try_from(handled.borrow().len()).unwrap();
                AppEvent::OpenRequested { book }
            });
        };
        let first = vec![PathBuf::from("달.txt")];
        let second = vec![PathBuf::from("별.txt"), PathBuf::from("해.txt")];

        lock(&requests.waiting).push_back(first.clone());
        handle();
        lock(&requests.waiting).push_back(second.clone());
        handle();
        assert_eq!(handled.borrow().len(), 0, "알릴 곳이 없는데 처리했다");

        let (channel, received) = channel();
        *lock(&requests.webview) = Some(channel);
        handle();
        handle();

        assert_eq!(*handled.borrow(), [first, second], "한 번씩 차례대로");
        assert_eq!(
            received.try_iter().collect::<Vec<_>>(),
            [
                json!({ "type": "open_requested", "book": 1 }),
                json!({ "type": "open_requested", "book": 2 }),
            ]
        );
    }

    #[test]
    fn chosen_files_become_one_event() {
        let dir = tempfile::tempdir().unwrap();
        let library = Arc::new(Library::new(&dir.path().join("data")));
        let file = |name: &str, text: &str| {
            let path = dir.path().join(name);
            fs::write(&path, text).unwrap();
            path
        };
        let moon = file("달.txt", "달이 떴다.");
        let star = file("별.txt", "별이 떴다.");
        let sun = file("해.txt", "해가 떴다.");
        let empty = file("빈 파일.txt", "");
        let missing = dir.path().join("없음.txt");
        let folder = dir.path().to_owned();

        for (paths, expected) in [
            (vec![&moon], json!({ "type": "open_requested", "book": 1 })),
            (
                vec![&moon, &moon],
                json!({ "type": "open_requested", "book": 1 }),
            ),
            (
                vec![&moon, &star, &sun],
                json!({ "type": "files_added", "added": 2, "existing": 1, "failed": 0 }),
            ),
            (
                vec![&moon, &empty, &missing],
                json!({ "type": "files_added", "added": 0, "existing": 1, "failed": 2 }),
            ),
            (
                vec![&empty, &missing],
                json!({ "type": "open_failed", "error": { "code": "empty_file", "retry": false } }),
            ),
            (
                vec![&missing],
                json!({ "type": "open_failed", "error": { "code": "file_not_found", "retry": false } }),
            ),
            (
                vec![&folder],
                json!({ "type": "open_failed", "error": { "code": "not_text", "retry": false } }),
            ),
        ] {
            let paths: Vec<PathBuf> = paths.into_iter().cloned().collect();
            assert_eq!(to_value(add(&library, &paths)).unwrap(), expected);
        }

        library.close();
        assert_eq!(
            to_value(add(&library, &[moon])).unwrap(),
            json!({ "type": "open_failed", "error": { "code": "internal", "retry": false } })
        );
    }

    /// 전역 로거를 쓴다. nextest는 시험마다 프로세스를 나눈다.
    #[test]
    fn adding_files_leaves_no_private_values_in_the_log() {
        let logs = tempfile::tempdir().unwrap();
        logging::init(logs.path()).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().file_name().unwrap().to_str().unwrap();
        let library = Arc::new(Library::new(&dir.path().join("data")));
        let paths = ["MARKER-ONE.txt", "MARKER-TWO.txt", "MARKER-EMPTY.txt"].map(|name| {
            let path = dir.path().join(name);
            fs::write(&path, name.strip_suffix("-EMPTY.txt").map_or(name, |_| "")).unwrap();
            path
        });
        let missing = dir.path().join("MARKER-MISSING.txt");

        add(&library, &paths[..1]);
        add(&library, &paths);
        add(&library, &paths[2..]);
        add(&library, &[missing]);
        library.close();
        add(&library, &paths);

        let log = fs::read_to_string(logs.path().join("moon-page.log")).unwrap();
        for private in ["MARKER", folder, ".txt"] {
            assert!(!log.contains(private), "로그에 {private}가 남았다:\n{log}");
        }
        for kept in [
            "파일 1개를 넣었다",
            "파일 3개를 넣었다",
            "파일 1개를 넣지 못했다: EmptyFile",
            "파일 1개를 넣지 못했다: FileNotFound",
            "파일 3개를 넣지 못했다: Internal",
        ] {
            assert!(log.contains(kept), "로그에 {kept:?}가 없다:\n{log}");
        }
    }

    #[test]
    fn dropped_files_are_opened_and_the_target_shows_only_while_dragging_files() {
        let position = PhysicalPosition::new(0.0, 0.0);
        let paths = vec![PathBuf::from("달.txt"), PathBuf::from("별.txt")];
        let enter = |paths: &[PathBuf]| DragDropEvent::Enter {
            paths: paths.to_vec(),
            position,
        };
        let target = |over| {
            Some(Drag {
                over,
                dropped: Vec::new(),
            })
        };

        assert_eq!(drag(&enter(&paths)), target(true));
        assert_eq!(drag(&enter(&[])), target(false), "글을 끄는 중이다");
        assert_eq!(drag(&DragDropEvent::Over { position }), None);
        assert_eq!(drag(&DragDropEvent::Leave), target(false));
        let dropped = DragDropEvent::Drop {
            paths: paths.clone(),
            position,
        };
        let expected = Drag {
            over: false,
            dropped: paths,
        };
        assert_eq!(drag(&dropped), Some(expected));
    }

    #[test]
    fn only_files_are_taken_from_the_arguments() {
        let dir = tempfile::tempdir().unwrap();
        let cwd = std::path::absolute(dir.path()).unwrap();
        fs::write(cwd.join("달.txt"), "").unwrap();
        let missing = cwd.join("없음.txt");
        let args = [
            "달.txt",
            "달.txt",
            "",
            "--remote-debugging-port=0",
            "data:,",
            "없음.txt",
            missing.to_str().unwrap(),
        ];

        assert_eq!(
            from_args(args.map(Into::into), &cwd),
            [cwd.join("달.txt"), missing],
            "실행 파일, 빈 인자, 플래그, 없는 상대 경로는 뺀다"
        );
        assert!(from_args([], &cwd).is_empty());
    }

    /// `fileAssociations`를 적으면 설치기가 `.txt`의 기본 앱을 바꾼다(OPEN-05). "연결 프로그램"
    /// 목록에만 넣는 등록은 설치기를 만드는 #12가 한다.
    #[test]
    fn installer_does_not_take_over_txt() {
        let conf = Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json");
        let conf: Value = serde_json::from_str(&fs::read_to_string(conf).unwrap()).unwrap();
        assert!(conf["bundle"].is_object());
        assert_eq!(conf["bundle"]["fileAssociations"], Value::Null);
    }
}
