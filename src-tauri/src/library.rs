//! 앱이 쓰는 저장소. 시작할 때 열고 종료할 때 닫는다(docs/architecture.md 2.3절, 2.5절).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use moon_library::jobs::JobRunner;
use moon_library::store::{Cache, Day, Store, StoreError};
use tauri::{AppHandle, Manager};

use crate::ipc::{AppError, ErrorCode};

/// 장 규칙의 판. 장 색인을 저장하는 이슈(#27)가 `moon-text`의 값으로 바꾼다.
const RULES_VERSION: u32 = 1;

/// 데이터 폴더의 저장소.
pub struct Library {
    data_dir: PathBuf,
    /// 아직 열지 않았으면 `None`. 열지 못했으면 그 오류를 두고 다시 열지 않는다.
    store: Mutex<Option<Result<Store, AppError>>>,
}

impl Library {
    /// 앱을 시작할 때 저장소를 뒤 작업으로 준비한다. 창이 멈추지 않게 기다리지 않고 돌아온다.
    pub fn start(data_dir: &Path, runner: &JobRunner) -> Arc<Self> {
        let library = Arc::new(Self::new(data_dir));
        let job = Arc::clone(&library);
        runner.spawn(move || job.prepare());
        library
    }

    /// 저장소를 열지는 않는다. [`Library::prepare`]나 첫 [`Library::with`]가 연다.
    pub fn new(data_dir: &Path) -> Self {
        Self {
            data_dir: data_dir.to_owned(),
            store: Mutex::new(None),
        }
    }

    /// 저장소를 열고 `cache.db`와 하루 사본을 준비한다.
    ///
    /// 실패는 로그에 남긴다. 저장소를 열지 못한 것은 [`Library::with`]가 부르는 쪽에 알린다.
    fn prepare(&self) {
        // 사본을 만드는 동안에는 잠그지 않아 명령이 기다리지 않는다.
        let Ok(daily_backup) = self.with(|store| Ok(store.daily_backup())) else {
            return;
        };
        if let Err(error) = Cache::open(&self.data_dir, RULES_VERSION) {
            log_error("cache.db를 준비하지 못했다", &error);
        }
        if let Err(error) = Day::today().and_then(|today| daily_backup.run(&today)) {
            log_error("하루 사본을 만들지 못했다", &error);
        }
    }

    /// 저장소로 일을 한다. 아직 열지 않았으면 먼저 열고, 여는 중이면 끝나기를 기다린다.
    ///
    /// 메인 스레드에서 부르지 않는다.
    pub fn with<T>(
        &self,
        work: impl FnOnce(&mut Store) -> Result<T, StoreError>,
    ) -> Result<T, AppError> {
        let mut slot = self.lock();
        let store = slot
            .get_or_insert_with(|| {
                Day::today()
                    .and_then(|today| Store::open(&self.data_dir, &today))
                    .map_err(|error| log_error("저장소를 열지 못했다", &error))
            })
            .as_mut()
            .map_err(|error| error.clone())?;
        work(store).map_err(|error| log_error("저장소 작업에 실패했다", &error))
    }

    /// 저장소를 닫아 WAL을 `library.db`에 합친다. 여는 중이면 끝나기를 기다린다. 다시 열지 않는다.
    pub fn close(&self) {
        *self.lock() = Some(Err(ErrorCode::Internal.into()));
    }

    /// 쥔 채로 패닉해도 하던 트랜잭션은 되돌아가므로 저장소를 계속 쓴다.
    fn lock(&self) -> MutexGuard<'_, Option<Result<Store, AppError>>> {
        self.store.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// 명령에서 저장소로 일을 한다. 창이 멈추지 않게 블로킹 스레드에서 돈다.
pub async fn with_store<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&mut Store) -> Result<T, StoreError> + Send + 'static,
) -> Result<T, AppError> {
    let result = tauri::async_runtime::spawn_blocking(move || {
        // 데이터 폴더를 찾지 못한 실행에는 Library가 없다.
        app.try_state::<Arc<Library>>()
            .ok_or_else(|| ErrorCode::Internal.into())
            .and_then(|library| library.with(work))
    });
    result
        .await
        .unwrap_or_else(|_| Err(ErrorCode::Internal.into()))
}

/// 오류를 로그에 남기고 웹뷰에 줄 값으로 바꾼다. 원인에는 경로가 섞일 수 있어 종류만 적는다.
fn log_error(what: &str, error: &StoreError) -> AppError {
    match error {
        StoreError::Sqlite(cause) => {
            log::error!("{what}: {error} {:?}", cause.sqlite_error_code());
        }
        StoreError::Io(cause) => log::error!("{what}: {error} {:?}", cause.kind()),
        _ => log::error!("{what}: {error}"),
    }
    error.into()
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;
    use std::sync::{Arc, mpsc};
    use std::time::Duration;

    use moon_library::jobs::JobRunner;
    use serde_json::to_string;

    use super::Library;

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    /// 앱을 켰다가 정상 종료한다. 앱은 끝날 때 상태를 버리지 않으므로 여기서도 버리지 않고 돌려준다.
    fn run_once(data_dir: &Path) -> Library {
        let library = Library::new(data_dir);
        library.prepare();
        library.close();
        library
    }

    #[test]
    fn first_start_makes_both_databases_and_one_daily_copy() {
        let dir = tempfile::tempdir().unwrap();
        let data_dir = dir.path().join("처음 만드는 폴더");

        let _first = run_once(&data_dir);

        assert_eq!(
            names(&data_dir),
            ["backups", "cache.db", "library.db"],
            "정상 종료하면 WAL이 남지 않는다"
        );
        let copies = names(&data_dir.join("backups"));
        assert_eq!(copies.len(), 1, "{copies:?}");
        assert!(copies[0].starts_with("library-daily-"), "{copies:?}");

        let _second = run_once(&data_dir);
        assert_eq!(
            names(&data_dir.join("backups")),
            copies,
            "같은 날 다시 켰다"
        );
    }

    #[test]
    fn newer_database_is_reported_and_left_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let _first = run_once(dir.path());
        let path = dir.path().join("library.db");
        let mut bytes = fs::read(&path).unwrap();
        // 머리말의 user_version. https://sqlite.org/fileformat2.html#user_version_number
        bytes[60..64].copy_from_slice(&99_u32.to_be_bytes());
        fs::write(&path, &bytes).unwrap();
        let copies = names(&dir.path().join("backups"));

        let library = Library::new(dir.path());
        library.prepare();
        // 웹뷰가 여러 번 물어도 같은 답을 받는다.
        for _ in 0..2 {
            let error = library.with(|_| Ok(())).unwrap_err();
            assert_eq!(
                to_string(&error).unwrap(),
                r#"{"code":"db_newer","retry":false}"#
            );
        }
        library.close();

        assert!(fs::read(&path).unwrap() == bytes, "DB를 건드렸다");
        assert_eq!(names(&dir.path().join("backups")), copies);
    }

    #[test]
    fn start_does_not_wait_for_the_store() {
        let dir = tempfile::tempdir().unwrap();
        let runner = JobRunner::new().unwrap();
        // 작업 스레드 둘을 모두 붙잡아 저장소를 여는 작업이 시작하지 못하게 한다.
        let (release, blocked): (Vec<_>, Vec<_>) = (0..2).map(|_| mpsc::channel::<()>()).unzip();
        let busy: Vec<_> = blocked
            .into_iter()
            .map(|blocked| runner.spawn(move || blocked.recv().is_err()))
            .collect();

        let library = Library::start(dir.path(), &runner);
        assert_eq!(
            names(dir.path()),
            [""; 0],
            "부른 스레드에서 저장소를 열었다"
        );

        drop(release);
        for job in busy {
            job.join().unwrap();
        }
        let opened = library.with(|store| store.settings());
        assert_eq!(opened.unwrap().settings.typo_size, 19);
    }

    #[test]
    fn command_waits_for_the_opening_job() {
        let dir = tempfile::tempdir().unwrap();
        let library = Arc::new(Library::new(dir.path()));
        let slot = library.lock();
        let (sender, answer) = mpsc::channel();
        let command = Arc::clone(&library);
        let job = JobRunner::new().unwrap().spawn(move || {
            sender.send(command.with(|store| store.settings())).unwrap();
        });

        assert!(
            answer.recv_timeout(Duration::from_millis(200)).is_err(),
            "저장소를 여는 중인데 답했다"
        );
        drop(slot);

        let settings = answer.recv_timeout(Duration::from_secs(30)).unwrap();
        assert_eq!(settings.unwrap().settings.typo_size, 19);
        job.join().unwrap();
    }

    #[test]
    fn closed_library_does_not_open_again() {
        let dir = tempfile::tempdir().unwrap();
        let library = Library::new(dir.path());
        library.close();

        library.prepare();

        assert_eq!(names(dir.path()), [""; 0], "닫은 뒤에 파일을 만들었다");
    }
}
