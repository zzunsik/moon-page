//! 이름이 바뀌거나 옮겨진 폴더를 찾고, 사용자의 답을 서재에 적는다(LIB-13).
//!
//! 새 자리의 경로는 여기에만 둔다. 웹뷰는 번호와 폴더 이름만 받고 고른 번호를 돌려준다.

use std::collections::HashSet;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use moon_library::intake::{self, PickedFolder, check_folders};
use moon_library::jobs::{JobGroup, JobRunner};
use moon_library::store::GroupId;
use tauri::{AppHandle, Manager};

use super::reader::{log_failure, with_books};
use crate::ipc::{AppError, ErrorCode, FolderAnswer, FolderCheck, MovedFolder};
use crate::library::{Books, Library, SharedLibrary};
use crate::os;

/// 등록한 폴더가 제자리에 있는지 본다. 이미 보는 중이거나, 보는 동안 책을 열어 그만두었으면 `null`이다.
#[tauri::command]
pub async fn library_check_folders(app: AppHandle) -> Result<Option<FolderCheck>, AppError> {
    let handle = app.clone();
    with_books(app, move |_, jobs| {
        let library = handle
            .try_state::<Arc<Library>>()
            .ok_or(ErrorCode::Internal)?;
        check(&library, jobs, &handle.state::<Arc<MovedFolders>>())
    })
    .await
}

/// 바뀐 폴더마다 고른 답을 서재에 적고, 적은 폴더의 수를 돌려준다. 그사이 또 바뀐 폴더는 적지 않는다.
#[tauri::command]
pub async fn library_resolve_folders(
    app: AppHandle,
    answers: Vec<FolderAnswer>,
) -> Result<usize, AppError> {
    let handle = app.clone();
    with_books(app, move |books, _| {
        resolve(books, &handle.state::<Arc<MovedFolders>>(), &answers)
    })
    .await
}

/// 묶음의 폴더를 고르게 하고 견준다. 고르지 않으면 `cancelled`고, 폴더가 제자리에 있으면 `null`이다.
#[tauri::command]
pub async fn library_find_folder(
    app: AppHandle,
    group: i64,
) -> Result<Option<MovedFolder>, AppError> {
    let handle = app.clone();
    // 블로킹 스레드에서 대화 상자를 기다린다. 경로는 웹뷰로 보내지 않는다.
    with_books(app, move |books, _| {
        let folder = os::pick_folder(&handle).ok_or(ErrorCode::Cancelled)?;
        let moved = handle.state::<Arc<MovedFolders>>();
        find(books, &moved, GroupId(group), &folder)
    })
    .await
}

/// 돌고 있는 찾기와, 지금까지 웹뷰에 알린 새 자리.
#[derive(Default)]
pub struct MovedFolders {
    search: Mutex<Search>,
    /// 웹뷰가 아는 번호는 이 차례다. 앱을 끌 때까지 지우지 않아 번호가 다른 폴더를 가리키지 않는다.
    known: Mutex<Vec<intake::MovedFolder>>,
}

#[derive(Default)]
struct Search {
    /// 버리면 취소된다.
    group: Option<JobGroup>,
    /// 취소해도 끊긴 드라이브의 답을 기다리는 동안은 돌고 있다. 겹쳐 돌면 작업 스레드를 모두 붙잡는다.
    running: bool,
}

impl MovedFolders {
    /// 찾기를 그만둔다. 책을 열 때 부른다.
    pub fn cancel(&self) {
        lock(&self.search).group = None;
    }

    /// 웹뷰에 보낼 번호를 붙인다. 앞에 알린 것과 같으면 번호도 같다.
    fn tell(&self, moved: intake::MovedFolder) -> MovedFolder {
        let mut known = lock(&self.known);
        let change = known
            .iter()
            .position(|each| *each == moved)
            .unwrap_or_else(|| {
                known.push(moved.clone());
                known.len() - 1
            });
        MovedFolder::new(change, &moved)
    }
}

/// 찾기가 끝나거나 패닉하면 다음 찾기를 받는다.
struct Running(Arc<MovedFolders>);

impl Drop for Running {
    fn drop(&mut self) {
        lock(&self.0.search).running = false;
    }
}

fn lock<T>(value: &Mutex<T>) -> MutexGuard<'_, T> {
    value.lock().unwrap_or_else(PoisonError::into_inner)
}

fn check(
    library: &Arc<Library>,
    jobs: &JobRunner,
    moved: &Arc<MovedFolders>,
) -> Result<Option<FolderCheck>, AppError> {
    let searching = {
        let mut search = lock(&moved.search);
        if search.running {
            return Ok(None);
        }
        search.running = true;
        let running = Running(Arc::clone(moved));
        let dbs = SharedLibrary(Arc::clone(library));
        let group = jobs.group();
        let searching = group.spawn(move |cancel| {
            let _running = running;
            check_folders(&dbs, cancel)
        });
        search.group = Some(group);
        searching
    };
    let found = searching
        .join()
        .unwrap_or_else(|_| Err(ErrorCode::Internal.into()))
        .map_err(|error| log_failure("폴더가 제자리에 있는지 보지 못했다", error))?;
    let Some(found) = found else {
        return Ok(None);
    };
    if !found.lost.is_empty() {
        let (lost, known) = (found.lost.len(), found.moved.len());
        log::info!("제자리에 없는 폴더 {lost}개, 새 자리를 알아낸 폴더 {known}개");
    }
    Ok(Some(FolderCheck {
        moved: found
            .moved
            .into_iter()
            .map(|each| moved.tell(each))
            .collect(),
        lost: found.lost.into_iter().map(|group| group.0).collect(),
    }))
}

fn resolve(
    books: &Books,
    moved: &MovedFolders,
    answers: &[FolderAnswer],
) -> Result<usize, AppError> {
    let mut groups = HashSet::new();
    let answers: Option<Vec<_>> = {
        let known = lock(&moved.known);
        let answer = |answer: &FolderAnswer| {
            let moved = known.get(answer.change)?.clone();
            groups.insert(moved.group).then_some((moved, answer.keep))
        };
        answers.iter().map(answer).collect()
    };
    // 모르는 번호거나 한 폴더에 답이 둘이다.
    let answers = answers.ok_or(ErrorCode::InvalidInput)?;
    let changed = books
        .move_folders(&answers)
        .map_err(|error| log_failure("폴더의 새 자리를 적지 못했다", error.into()))?;
    log::info!(
        "폴더 {}개 가운데 {}개의 새 자리를 적었다",
        answers.len(),
        changed.len()
    );
    Ok(changed.len())
}

fn find(
    books: &Books,
    moved: &MovedFolders,
    group: GroupId,
    folder: &Path,
) -> Result<Option<MovedFolder>, AppError> {
    let picked = intake::find_folder(books.databases(), group, folder)
        .map_err(|error| log_failure("고른 폴더를 견주지 못했다", error))?;
    match picked {
        PickedFolder::InPlace => Ok(None),
        PickedFolder::NoBooks => Err(ErrorCode::FolderWithoutBooks.into()),
        PickedFolder::Found(found) => Ok(Some(moved.tell(found))),
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;
    use std::sync::{Arc, mpsc};

    use moon_library::intake::add_folder;
    use moon_library::jobs::{Cancel, JobRunner};
    use moon_library::open::Reader;
    use moon_library::store::GroupId;
    use serde_json::{json, to_value};
    use tempfile::TempDir;

    use super::{MovedFolders, check, find, resolve};
    use crate::ipc::{ErrorCode, FolderAnswer};
    use crate::library::{Books, Library, SharedLibrary};

    struct World {
        dir: TempDir,
        library: Arc<Library>,
        books: Books,
        jobs: JobRunner,
        moved: Arc<MovedFolders>,
    }

    impl World {
        /// `소설` 폴더에 책 두 권을 넣어 둔 서재.
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let library = Arc::new(Library::new(&dir.path().join("data")));
            let world = Self {
                books: Reader::new(SharedLibrary(Arc::clone(&library))),
                library,
                jobs: JobRunner::new().unwrap(),
                moved: Arc::default(),
                dir,
            };
            fs::create_dir(world.path("소설")).unwrap();
            for name in ["달", "별"] {
                fs::write(world.path(&format!("소설/{name}.txt")), name).unwrap();
            }
            let shared = SharedLibrary(Arc::clone(&world.library));
            add_folder(&shared, &world.path("소설"), &Cancel::default(), |_| {}).unwrap();
            world
        }

        fn path(&self, name: &str) -> PathBuf {
            self.dir.path().join(name)
        }

        fn rename(&self, from: &str, to: &str) {
            fs::rename(self.path(from), self.path(to)).unwrap();
        }

        fn check(&self) -> serde_json::Value {
            to_value(check(&self.library, &self.jobs, &self.moved).unwrap()).unwrap()
        }

        fn resolve(&self, answers: &[(usize, bool)]) -> Result<usize, ErrorCode> {
            let answers: Vec<_> = answers
                .iter()
                .map(|(change, keep)| FolderAnswer {
                    change: *change,
                    keep: *keep,
                })
                .collect();
            resolve(&self.books, &self.moved, &answers).map_err(|error| error.code)
        }
    }

    /// 케이스 29. 웹뷰는 번호와 폴더 이름만 받는다.
    #[test]
    fn only_numbers_and_folder_names_reach_the_webview() {
        let world = World::new();
        assert_eq!(world.check(), json!({ "moved": [], "lost": [] }));
        fs::create_dir(world.path("서고")).unwrap();
        world.rename("소설", "장편");
        let renamed = json!({
            "moved": [{ "change": 0, "group": 1, "title": "소설", "name": "장편" }],
            "lost": [1],
        });
        assert_eq!(world.check(), renamed);
        assert_eq!(world.check(), renamed, "같은 변경은 번호도 같다");

        world.rename("장편", "서고/소설");
        assert_eq!(
            world.check(),
            json!({
                "moved": [
                    { "change": 1, "group": 1, "title": "소설", "name": "소설", "into": "서고" },
                ],
                "lost": [1],
            })
        );
        assert_eq!(
            world.resolve(&[(0, false)]),
            Ok(0),
            "앞의 번호는 없어진 자리다"
        );
        for wrong in [&[(2, false)][..], &[(0, false), (1, false)]] {
            assert_eq!(world.resolve(wrong), Err(ErrorCode::InvalidInput));
        }
        assert_eq!(world.resolve(&[(1, false)]), Ok(1));
        assert_eq!(world.check(), json!({ "moved": [], "lost": [] }));
    }

    #[test]
    fn picked_folder_reaches_the_webview_without_its_path() {
        let world = World::new();
        fs::create_dir(world.path("옆")).unwrap();
        let find = |folder| {
            let found = find(&world.books, &world.moved, GroupId(1), &world.path(folder));
            found
                .map(|found| to_value(found).unwrap())
                .map_err(|error| error.code)
        };
        assert_eq!(find("옆"), Ok(json!(null)), "폴더가 제자리에 있다");
        world.rename("소설", "장편");
        assert_eq!(find("옆"), Err(ErrorCode::FolderWithoutBooks));

        fs::write(world.path("장편/달.txt"), "고쳐 썼다").unwrap();
        fs::remove_file(world.path("장편/별.txt")).unwrap();
        assert_eq!(
            find("장편"),
            Ok(json!({
                "change": 0, "group": 1, "title": "소설", "name": "장편",
                "loose": { "linked": 1, "total": 2 },
            }))
        );
        assert_eq!(world.resolve(&[(0, true)]), Ok(1));
        assert_eq!(world.check(), json!({ "moved": [], "lost": [] }));
    }

    /// 케이스 27. 한 번에 하나만 돌고, 책을 열면 그만둔다.
    #[test]
    fn only_one_search_runs_and_opening_a_book_stops_it() {
        let world = World::new();
        world.rename("소설", "장편");
        // 작업 스레드를 모두 붙잡아 찾기가 시작하지 못하게 한다.
        let held: Vec<_> = (0..2)
            .map(|_| {
                let (release, wait) = mpsc::channel::<()>();
                world.jobs.spawn(move || wait.recv().is_err());
                release
            })
            .collect();
        std::thread::scope(|scope| {
            let first = scope.spawn(|| world.check());
            while !super::lock(&world.moved.search).running {
                std::thread::yield_now();
            }
            assert_eq!(world.check(), json!(null), "이미 찾는 중이다");
            world.moved.cancel();
            assert_eq!(world.check(), json!(null), "그만두는 중이다");
            drop(held);
            assert_eq!(first.join().unwrap(), json!(null));
        });
        assert_eq!(world.check()["lost"], json!([1]), "다시 찾을 수 있다");
    }

    #[test]
    fn failed_search_does_not_block_the_next_one() {
        let world = World::new();
        world.library.close();
        for _ in 0..2 {
            let error = check(&world.library, &world.jobs, &world.moved).unwrap_err();
            assert_eq!(error, ErrorCode::Internal.into());
        }
    }
}
