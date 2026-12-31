//! 폴더 아래의 TXT를 한 번에 넣는다(LIB-04, LIB-12).

use std::collections::{HashSet, VecDeque};
use std::fs::{self, DirEntry};
use std::io;
use std::path::{Path, PathBuf};

use super::path_text;
use crate::jobs::Cancel;
use crate::open::Databases;
use crate::store::{BookId, Stamp};

/// 훑는 깊이의 상한. 고른 폴더 바로 아래가 1단계다(docs/architecture.md 12.6절).
const MAX_DEPTH: usize = 8;

/// 한 번에 새로 넣는 책의 상한. 이미 있는 책은 세지 않는다. 세면 큰 폴더를 다시 추가해도 나머지를
/// 넣을 수 없다.
const MAX_ADDED: usize = 10_000;

/// 파일을 이만큼 볼 때마다 서재에 넣고 진행을 알린다. 저장소를 오래 잠그지 않는다.
const BATCH: usize = 100;

/// Windows가 드라이브마다 두는 폴더. 휴지통에는 지운 `.txt`가 남아 있다.
const SYSTEM_FOLDERS: [&str; 2] = ["$RECYCLE.BIN", "System Volume Information"];

/// 폴더에서 넣은 결과.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct FolderIntake {
    /// 새로 넣은 책의 수. 서재에서 뺐다가 다시 넣은 책도 센다.
    pub added: usize,
    /// 이미 서재에 있던 책의 수.
    pub existing: usize,
    /// 건너뛴 파일과 폴더의 수. 비었거나, 읽을 수 없거나, 훑는 중에 사라졌다.
    pub unreadable: usize,
    pub limit: Option<FolderLimit>,
    /// 다 훑기 전에 취소했다. 그때까지 넣은 책은 서재에 남는다.
    pub cancelled: bool,
}

/// 다 넣지 못하게 한 상한. 둘 다면 `Count`다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FolderLimit {
    /// 8단계보다 깊은 폴더를 건너뛰었다.
    Depth,
    /// 새 책 10,000권에서 멈췄다.
    Count,
}

/// 폴더를 어디까지 훑었는지.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct FolderProgress {
    /// 본 파일의 수. TXT가 아닌 것도 센다.
    pub scanned: usize,
    pub added: usize,
    /// 이미 있거나 읽을 수 없어 넣지 않은 수.
    pub skipped: usize,
}

/// `folder` 아래의 `.txt`를 서재에 넣는다. 경로, 크기, 수정 시각만 적고 파일은 열지 않는다.
///
/// 얕은 폴더부터, 한 폴더에서는 이름 차례로 넣는다. 심볼릭 링크와 정션은 따라가지 않고 세지도 않는다.
/// 숨김 파일과 폴더도 그렇다. `folder` 자신은 숨김이어도 훑는다.
/// 텍스트인지는 책으로 열 때 안다. 내용을 읽으면 클라우드에만 있는 파일을 모두 내려받게 된다.
///
/// 다 훑으면 폴더를 묶음으로 등록하고 이미 있던 책까지 넣는다(LIB-13). 상한에 걸렸거나 읽지 못한 것이 있으면
/// 넣은 책만으로 등록한다. 취소하면 등록하지 않는다.
///
/// # Errors
///
/// 저장소를 쓸 수 없으면 오류다. 그 앞의 파일은 이미 넣었을 수 있다. 폴더는 등록하지 않는다.
pub fn add_folder<D: Databases>(
    dbs: &D,
    folder: &Path,
    cancel: &Cancel,
    mut on_progress: impl FnMut(FolderProgress),
) -> Result<FolderIntake, D::Error> {
    // 끝의 구분자와 겹친 구분자를 뺀다. 남으면 같은 파일의 경로가 달라져 책이 둘이 된다.
    let root: PathBuf = folder.components().collect();
    let mut adding = Adding {
        dbs,
        intake: FolderIntake::default(),
        seen: HashSet::new(),
        waiting: Vec::with_capacity(BATCH),
        found: Vec::new(),
    };
    let mut scanned = 0;
    let mut too_deep = false;
    let mut folders = VecDeque::from([(root.clone(), 1)]);
    while let Some((folder, depth)) = folders.pop_front() {
        for entry in adding.list(&folder, cancel) {
            if cancel.is_cancelled() {
                break;
            }
            if is_hidden(&entry) {
                continue;
            }
            // 링크는 폴더도 파일도 아니다. Windows의 정션도 그렇다.
            let Ok(kind) = entry.file_type() else {
                adding.intake.unreadable += 1;
                continue;
            };
            if kind.is_dir() {
                if depth < MAX_DEPTH {
                    folders.push_back((entry.path(), depth + 1));
                } else {
                    too_deep = true;
                }
            } else if kind.is_file() {
                adding.take(&entry.path());
                scanned += 1;
                if scanned % BATCH == 0 {
                    if !adding.flush()? {
                        adding.register(&root)?;
                        return Ok(adding.intake);
                    }
                    on_progress(adding.progress(scanned));
                }
            }
        }
        if cancel.is_cancelled() {
            adding.intake.cancelled = true;
            return Ok(adding.intake);
        }
    }
    if adding.flush()? && too_deep {
        adding.intake.limit = Some(FolderLimit::Depth);
    }
    adding.register(&root)?;
    Ok(adding.intake)
}

struct Adding<'a, D> {
    dbs: &'a D,
    intake: FolderIntake,
    /// 이미 센 책. 경로가 여럿인 책을 한 번만 센다.
    seen: HashSet<BookId>,
    /// 아직 저장소에 넣지 않은 파일.
    waiting: Vec<(String, Stamp)>,
    /// 서재에 있는 파일과 그 책. 다 훑은 뒤 폴더를 등록할 때 쓴다.
    found: Vec<(String, BookId)>,
}

impl<D: Databases> Adding<'_, D> {
    /// 폴더에 든 것을 이름 차례로 돌려준다. 읽지 못하면 센다.
    fn list(&mut self, folder: &Path, cancel: &Cancel) -> Vec<DirEntry> {
        let mut entries = Vec::new();
        let Ok(listing) = fs::read_dir(folder) else {
            self.intake.unreadable += 1;
            return entries;
        };
        for entry in listing {
            match entry {
                _ if cancel.is_cancelled() => break,
                Ok(entry) => entries.push(entry),
                // 읽던 폴더가 사라졌거나 연결이 끊겼다. 이어 읽으면 같은 오류가 끝없이 올 수 있다.
                Err(_) => {
                    self.intake.unreadable += 1;
                    break;
                }
            }
        }
        entries.sort_by_cached_key(DirEntry::file_name);
        entries
    }

    /// TXT면 넣을 차례를 기다리게 한다.
    fn take(&mut self, path: &Path) {
        if !is_txt(path) {
            return;
        }
        match stamped(path) {
            Ok(file) => self.waiting.push(file),
            Err(_) => self.intake.unreadable += 1,
        }
    }

    /// 기다리던 파일을 저장소에 넣는다. 상한에 걸려 남은 것이 있으면 `false`다.
    fn flush(&mut self) -> Result<bool, D::Error> {
        if self.waiting.is_empty() {
            return Ok(true);
        }
        let room = MAX_ADDED - self.intake.added;
        let files = std::mem::take(&mut self.waiting);
        let books = self
            .dbs
            .with_store(|store| store.add_folder_files(&files, room))?;
        for (book, added) in &books {
            let first = self.seen.insert(*book);
            self.intake.added += usize::from(*added);
            self.intake.existing += usize::from(first && !added);
        }
        let all = books.len() == files.len();
        if !all {
            self.intake.limit = Some(FolderLimit::Count);
        }
        let paths = files.into_iter().map(|(path, _)| path);
        self.found
            .extend(paths.zip(books).map(|(path, (book, _))| (path, book)));
        Ok(all)
    }

    fn register(&self, root: &Path) -> Result<(), D::Error> {
        self.dbs
            .with_store(|store| store.register_folder(root, &self.found))
    }

    fn progress(&self, scanned: usize) -> FolderProgress {
        FolderProgress {
            scanned,
            added: self.intake.added,
            skipped: self.intake.existing + self.intake.unreadable,
        }
    }
}

pub(super) fn is_hidden(entry: &DirEntry) -> bool {
    let name = entry.file_name();
    let name = name.to_string_lossy();
    // Windows에서 점은 숨김 표시가 아니다. 탐색기에도 보인다.
    (cfg!(not(windows)) && name.starts_with('.'))
        || SYSTEM_FOLDERS
            .iter()
            .any(|system| name.eq_ignore_ascii_case(system))
        || has_hidden_attribute(entry)
}

/// 시스템 속성은 보지 않는다. 아이콘을 바꾼 보통 폴더에도 붙는다.
#[cfg(windows)]
fn has_hidden_attribute(entry: &DirEntry) -> bool {
    use std::os::windows::fs::MetadataExt;
    // https://learn.microsoft.com/en-us/windows/win32/fileio/file-attribute-constants
    const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
    entry
        .metadata()
        .is_ok_and(|metadata| metadata.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0)
}

#[cfg(not(windows))]
fn has_hidden_attribute(_: &DirEntry) -> bool {
    false
}

fn is_txt(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("txt"))
}

/// 빈 파일은 책으로 열 수 없으므로 읽지 못한 것으로 친다.
fn stamped(path: &Path) -> io::Result<(String, Stamp)> {
    let text = path_text(path)?.to_owned();
    let stamp = Stamp::read(path)?;
    if stamp.size == 0 {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    Ok((text, stamp))
}
