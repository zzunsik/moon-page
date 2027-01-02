//! 앱이 쓰는 저장소. 시작할 때 열고 종료할 때 닫는다(docs/architecture.md 2.3절, 2.5절).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use moon_library::jobs::JobRunner;
use moon_library::open::{Databases, Reader};
use moon_library::store::{Cache, Day, Store, StoreError};
use moon_text::chapter::RULES_VERSION;
use tauri::{AppHandle, Manager};

use crate::ipc::{AppError, ErrorCode};

/// 아직 열지 않았으면 `None`. 열지 못했으면 그 오류를 두고 다시 열지 않는다.
type Slot<T> = Mutex<Option<Result<T, AppError>>>;

/// 데이터 폴더의 저장소.
pub struct Library {
    data_dir: PathBuf,
    store: Slot<Store>,
    /// 장 색인. 저장소와 따로 잠가, 색인을 쓰는 동안에도 위치를 저장할 수 있다.
    cache: Slot<Cache>,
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
            cache: Mutex::new(None),
        }
    }

    /// 앱 데이터 폴더.
    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    /// 저장소를 열고 `cache.db`와 하루 사본을 준비한다.
    ///
    /// 실패는 로그에 남긴다. 저장소를 열지 못한 것은 [`Library::with`]가 부르는 쪽에 알린다.
    fn prepare(&self) {
        // 사본을 만드는 동안에는 잠그지 않아 명령이 기다리지 않는다.
        let Ok(daily_backup) = self.with(|store| Ok(store.daily_backup())) else {
            return;
        };
        // 실패는 여는 쪽이 로그에 남겼다. 색인을 저장하지 못할 뿐이라 계속한다.
        let _ = self.with_cache(|_| Ok(()));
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
        let version = crate::app_version();
        let open =
            || Day::today().and_then(|today| Store::open_in_app(&self.data_dir, &today, version));
        with_slot(&mut self.lock(), "저장소", open, work)
    }

    /// 장 색인(`cache.db`)으로 일을 한다. 열고 기다리는 방식은 [`Library::with`]와 같다.
    pub fn with_cache<T>(
        &self,
        work: impl FnOnce(&mut Cache) -> Result<T, StoreError>,
    ) -> Result<T, AppError> {
        let open = || Cache::open(&self.data_dir, RULES_VERSION);
        with_slot(&mut lock(&self.cache), "cache.db", open, work)
    }

    /// 두 DB를 닫아 WAL을 본 파일에 합친다. 여는 중이면 끝나기를 기다린다. 다시 열지 않는다.
    pub fn close(&self) {
        *self.lock() = Some(Err(ErrorCode::Internal.into()));
        *lock(&self.cache) = Some(Err(ErrorCode::Internal.into()));
    }

    fn lock(&self) -> MutexGuard<'_, Option<Result<Store, AppError>>> {
        lock(&self.store)
    }
}

/// 열린 책들. 앱에 하나다.
pub type Books = Reader<SharedLibrary>;

/// 열린 책과 뒤 작업이 함께 쓰는 저장소.
pub struct SharedLibrary(pub Arc<Library>);

impl Databases for SharedLibrary {
    type Error = AppError;

    fn with_store<T>(
        &self,
        work: impl FnOnce(&mut Store) -> Result<T, StoreError>,
    ) -> Result<T, AppError> {
        self.0.with(work)
    }

    fn with_cache<T>(
        &self,
        work: impl FnOnce(&mut Cache) -> Result<T, StoreError>,
    ) -> Result<T, AppError> {
        self.0.with_cache(work)
    }
}

/// 앱을 끝낼 때 읽던 위치를 쓰고, 다 썼으면 `save_rest`를 부른다.
///
/// 다른 프로그램이 DB를 잠그고 있으면 쓸 때마다 5초씩 기다린다. 위치도 쓰지 못한 때에 덜 중요한 것까지
/// 쓰려고 하면 끄는 시간만 길어진다.
pub fn save_position_then(books: &Books, save_rest: impl FnOnce()) {
    // 쓰지 못한 것은 저장소가 로그에 남겼다. 닫을 때 한 번 더 쓴다.
    if books.flush().is_ok() {
        save_rest();
    }
}

/// 앱을 끝낼 때 읽던 위치를 쓰고 저장소를 닫는다.
pub fn close(books: &Books) {
    // 쓰지 못한 것은 저장소가 로그에 남겼다.
    if books.flush().is_ok() {
        books.leave_all();
    }
    books.databases().0.close();
}

/// 쥔 채로 패닉해도 하던 트랜잭션은 되돌아가므로 DB를 계속 쓴다.
fn lock<T>(slot: &Slot<T>) -> MutexGuard<'_, Option<Result<T, AppError>>> {
    slot.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 아직 열지 않았으면 열고 일을 한다. `name`은 로그에 쓴다.
fn with_slot<D, T>(
    slot: &mut Option<Result<D, AppError>>,
    name: &str,
    open: impl FnOnce() -> Result<D, StoreError>,
    work: impl FnOnce(&mut D) -> Result<T, StoreError>,
) -> Result<T, AppError> {
    let opened = slot
        .get_or_insert_with(|| {
            open().map_err(|error| log_error(&format!("{name}를 열지 못했다"), &error))
        })
        .as_mut()
        .map_err(|error| error.clone())?;
    work(opened).map_err(|error| log_error(&format!("{name} 작업에 실패했다"), &error))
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
    use moon_library::store::IndexKey;
    use moon_text::chapter::{Entry, Toc, TocKind};
    use serde_json::to_string;

    use super::Library;
    use crate::ipc::ErrorCode;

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

    /// 되돌린 DB나 반쯤 고친 DB를 앱이 도는 중에 다시 열지 않는다.
    #[test]
    fn failed_opening_is_not_tried_again_until_the_next_start() {
        let dir = tempfile::tempdir().unwrap();
        let _first = run_once(dir.path());
        let path = dir.path().join("library.db");
        let good = fs::read(&path).unwrap();
        fs::write(&path, "DB가 아니다. ".repeat(100)).unwrap();
        let library = Library::new(dir.path());
        let answer = |library: &Library| library.with(|_| Ok(())).map_err(|error| error.code);
        assert_eq!(answer(&library), Err(ErrorCode::DbCorrupt));

        fs::write(&path, good).unwrap();

        assert_eq!(answer(&library), Err(ErrorCode::DbCorrupt));
        assert_eq!(answer(&Library::new(dir.path())), Ok(()), "다시 켰다");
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

    #[test]
    fn chapter_index_is_kept_until_the_next_start() {
        let dir = tempfile::tempdir().unwrap();
        let key = IndexKey {
            file_id: &[7; 32],
            encoding: "UTF-8",
            unwrap: true,
        };
        let toc = Toc {
            kind: TocKind::Chapters,
            entries: vec![Entry {
                offset: 3,
                title: "제1화 등대".to_owned(),
            }],
        };
        let library = Library::new(dir.path());
        library.prepare();
        library
            .with_cache(|cache| cache.save_index(key, &toc))
            .unwrap();
        library.close();
        assert!(
            library.with_cache(|cache| cache.index(key)).is_err(),
            "닫은 뒤에 다시 열었다"
        );
        assert_eq!(names(dir.path()), ["backups", "cache.db", "library.db"]);

        let library = Library::new(dir.path());
        assert_eq!(library.with_cache(|cache| cache.index(key)), Ok(Some(toc)));
    }
}
