//! 등록한 폴더의 이름이 바뀌거나 옮겨진 것을 알아챈다(LIB-13, NF-SEC-05).
//!
//! 등록한 폴더가 사라졌을 때만 가까운 폴더의 이름과 그 안의 파일 크기, 수정 시각을 본다. 파일은 열지 않는다.
//! 확실하지 않으면 알리지 않는다. 잘못 짚어 책의 경로를 바꾸는 것이 알리지 못하는 것보다 나쁘다.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use moon_text::ident::{Digest, FileHasher};

use super::folder::is_hidden;
use crate::jobs::Cancel;
use crate::open::Databases;
use crate::redact::Redacted;
use crate::store::{
    FolderRow, GroupId, Overlap, PathId, SameFiles, ShelfFile, Stamp, folder_key, folder_name,
    relative,
};

/// 남아 있는 가까운 위 폴더와 등록한 폴더의 아래로 이만큼 찾는다.
const DEPTH: usize = 2;
const MAX_FOLDERS: usize = 2_000;
const MAX_TIME: Duration = Duration::from_secs(5);

/// 파일의 해시를 구할 때 한 번에 읽는 크기.
const READ_SIZE: usize = 64 * 1024;

/// 폴더마다 견주는 책의 상한.
const MAX_SAMPLES: usize = 20;

/// 등록한 폴더를 살펴본 결과.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct FolderCheck {
    /// 새 자리를 알아낸 폴더. 위 폴더와 아래 폴더가 함께 바뀌었으면 맨 위의 것만 있다.
    pub moved: Vec<MovedFolder>,
    /// 제자리에 없는 폴더의 묶음. `moved`의 것도 있다. 드라이브가 빠졌거나 연결이 끊긴 것은 없다.
    pub lost: Vec<GroupId>,
}

/// 새 자리를 알아낸 폴더.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MovedFolder {
    pub group: GroupId,
    /// 서재에 보이는 이름.
    pub title: Redacted<String>,
    /// 새 폴더의 이름.
    pub name: Redacted<String>,
    /// 옮겨진 곳의 위 폴더의 이름. 이름만 바뀌었으면 `None`이다.
    pub into: Option<Redacted<String>>,
    /// 크기나 수정 시각이 맞지 않아 상대 경로로만 이은 책의 수. 사용자가 고른 폴더에만 있다.
    pub loose: Option<Loose>,
    /// 새 폴더가 이미 서재에 있어 그 묶음과 하나가 된다.
    pub joined: bool,
    /// 사용자가 직접 고른 폴더다.
    pub(crate) picked: bool,
    pub(crate) from: Redacted<PathBuf>,
    pub(crate) to: Redacted<PathBuf>,
}

/// 상대 경로로만 이은 책의 수.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Loose {
    pub linked: usize,
    pub total: usize,
}

/// 사용자가 고른 폴더를 견준 결과.
#[derive(Debug, PartialEq, Eq)]
pub enum PickedFolder {
    /// 폴더가 제자리에 있다. 할 일이 없다.
    InPlace,
    /// 묶음의 책이 하나도 없는 폴더다.
    NoBooks,
    Found(MovedFolder),
}

/// 어디까지 찾을지. 시험이 바꿔 넣는다.
pub(crate) struct Limits<'a> {
    pub folders: usize,
    pub time_is_up: &'a dyn Fn() -> bool,
    pub same_drive: SameDrive,
}

/// 두 폴더가 한 드라이브에 있는지.
pub(crate) type SameDrive = fn(&Path, &Path) -> bool;

pub(crate) fn same_drive(one: &Path, other: &Path) -> bool {
    one.ancestors().last() == other.ancestors().last()
}

/// 등록한 폴더가 제자리에 있는지 보고, 없으면 가까운 곳에서 찾는다. 취소하면 `None`이다.
///
/// 폴더가 모두 있으면 책은 보지 않는다. 폴더 2,000개나 5초에서 멈추고, 멈추면 후보가 더 있을 수 있어
/// 새 자리를 알리지 않는다.
///
/// # Errors
///
/// 저장소를 읽지 못하면 오류다.
pub fn check_folders<D: Databases>(
    dbs: &D,
    cancel: &Cancel,
) -> Result<Option<FolderCheck>, D::Error> {
    let started = Instant::now();
    let limits = Limits {
        folders: MAX_FOLDERS,
        time_is_up: &|| started.elapsed() >= MAX_TIME,
        same_drive,
    };
    check_within(dbs, cancel, &limits)
}

pub(crate) fn check_within<D: Databases>(
    dbs: &D,
    cancel: &Cancel,
    limits: &Limits<'_>,
) -> Result<Option<FolderCheck>, D::Error> {
    let folders = dbs.with_store(|store| store.folders())?;
    let stopped = || cancel.is_cancelled() || (limits.time_is_up)();
    let (missing, existing) = split(&folders, stopped);
    let mut check = FolderCheck {
        moved: Vec::new(),
        lost: missing.iter().map(|row| row.group).collect(),
    };
    if !missing.is_empty() && !stopped() {
        let files = dbs.with_store(|store| store.shelf_files())?;
        let tops = tops(&missing);
        let starts = tops
            .iter()
            .filter_map(|row| nearest_upper(&row.path))
            .chain(existing.iter().map(|row| row.path.clone()));
        if let Some(near) = folders_near(starts, limits.folders, stopped) {
            check.moved = find(&tops, &near, (&folders, &files), limits.same_drive, stopped);
        }
    }
    Ok((!cancel.is_cancelled()).then_some(check))
}

/// 사용자가 고른 `picked`가 `group`의 폴더인지 견준다.
///
/// # Errors
///
/// 저장소를 읽지 못하면 오류다.
pub fn find_folder<D: Databases>(
    dbs: &D,
    group: GroupId,
    picked: &Path,
) -> Result<PickedFolder, D::Error> {
    let (folders, files) = dbs.with_store(|store| Ok((store.folders()?, store.shelf_files()?)))?;
    let Some(row) = folders.iter().find(|row| row.group == group) else {
        return Ok(PickedFolder::InPlace);
    };
    if !is_missing(&row.path) {
        return Ok(PickedFolder::InPlace);
    }
    // 끝의 구분자를 뺀다(`add_folder`와 같다).
    let to: PathBuf = picked.components().collect();
    let samples = samples(&row.path, &files);
    let loose = if !samples.is_empty() && matches(&samples, &to) {
        None
    } else {
        let joins = joins(dbs, &row.path, &to)?;
        let loose = link_by_name(&row.path, &to, &files, &joins);
        if loose.linked == 0 {
            return Ok(PickedFolder::NoBooks);
        }
        Some(loose)
    };
    Ok(PickedFolder::Found(MovedFolder {
        loose,
        picked: true,
        ..moved(row, to, &folders)
    }))
}

/// 적용하기 직전에 다시 견준다. 묻는 동안 폴더가 돌아왔거나 또 바뀌었으면 `false`다.
///
/// 사용자가 고른 폴더는 이미 등록한 것이어도 책만 맞으면 따른다. 어느 폴더인지 사용자가 정했다.
pub(crate) fn still_moved(
    moved: &MovedFolder,
    folders: &[FolderRow],
    files: &[ShelfFile],
    joins: &Joins,
    same_drive: SameDrive,
) -> bool {
    let (from, to) = (moved.from.expose(), moved.to.expose());
    if !is_missing(from) {
        return false;
    }
    match moved.loose {
        Some(shown) => link_by_name(from, to, files, joins) == shown,
        None => {
            let samples = samples(from, files);
            !samples.is_empty()
                && matches(&samples, to)
                && (moved.picked || can_take_over(from, to, (folders, files), same_drive))
        }
    }
}

/// 옮긴 책의 새 자리에 이미 다른 책이 있을 때, 어느 것을 합칠지.
#[derive(Default)]
pub(crate) struct Joins {
    /// 같은 파일이라 합칠 것.
    pub same: SameFiles,
    /// 합치지 않아 "파일 없음"으로 남을 경로.
    apart: HashSet<PathId>,
}

/// 새 자리에서 겹치는 책이 같은 파일인지 견준다. 읽던 책과 겹친 파일만 끝까지 읽는다.
///
/// # Errors
///
/// 저장소를 읽지 못하면 오류다. 파일을 읽지 못하면 다른 파일로 본다.
pub(crate) fn joins<D: Databases>(dbs: &D, from: &Path, to: &Path) -> Result<Joins, D::Error> {
    let mut joins = Joins::default();
    for overlap in dbs.with_store(|store| store.overlaps(from, to))? {
        if overlap.can_join && is_same_file(&overlap) {
            joins.same.insert((overlap.file, overlap.there));
        } else {
            joins.apart.insert(overlap.file);
        }
    }
    Ok(joins)
}

/// 읽던 책은 전체 해시가 같아야 한다. 다른 글과 합치면 그 글을 여는 책이 서재에서 사라진다. 크기와 수정 시각이
/// 같아도 다른 글일 수 있다.
///
/// 연 적 없는 옮긴 책은 해시가 없어 크기와 수정 시각으로 본다. 틀려도 새 자리의 글은 남은 책이 열고, 옮긴 책은
/// 그 폴더를 추가하면 돌아온다.
fn is_same_file(overlap: &Overlap) -> bool {
    if !overlap.read {
        return overlap.stamp.is_some() && overlap.stamp == overlap.other;
    }
    // 새 자리의 책이 적힌 뒤에 파일이 바뀌었으면 그 책의 파일이 아니다.
    let unchanged = || overlap.other.is_some() && Stamp::read(&overlap.to).ok() == overlap.other;
    overlap.file_id.as_ref().is_some_and(|file_id| {
        unchanged()
            && file_hash(&overlap.to).is_ok_and(|now| now.as_bytes() == file_id)
            && unchanged()
    })
}

fn file_hash(path: &Path) -> io::Result<Digest> {
    let mut file = fs::File::open(path)?;
    let mut hasher = FileHasher::default();
    let mut buffer = vec![0; READ_SIZE];
    loop {
        match file.read(&mut buffer) {
            Ok(0) => return Ok(hasher.finish()),
            Ok(count) => hasher.update(&buffer[..count]),
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) => return Err(error),
        }
    }
}

/// 제자리에 없는 폴더와 있는 폴더. 있는지 알 수 없는 것은 어느 쪽에도 없다.
fn split(folders: &[FolderRow], stopped: impl Fn() -> bool) -> (Vec<&FolderRow>, Vec<&FolderRow>) {
    let (mut missing, mut existing) = (Vec::new(), Vec::new());
    // 끊긴 네트워크 드라이브는 물을 때마다 오래 걸릴 수 있어 맨 위를 한 번만 본다.
    let mut roots: HashMap<&Path, bool> = HashMap::new();
    for row in folders {
        if stopped() {
            break;
        }
        let Some(root) = row.path.ancestors().last() else {
            continue;
        };
        if !*roots.entry(root).or_insert_with(|| root.is_dir()) {
            continue;
        }
        match fs::metadata(&row.path) {
            Ok(_) => existing.push(row),
            Err(error) if error.kind() == io::ErrorKind::NotFound => missing.push(row),
            // 권한이 없거나 장치가 준비되지 않았다. 옮긴 것으로 보지 않는다.
            Err(_) => {}
        }
    }
    (missing, existing)
}

/// 폴더가 없고, 드라이브나 공유 폴더의 맨 위는 있다.
fn is_missing(folder: &Path) -> bool {
    let gone = fs::metadata(folder).is_err_and(|error| error.kind() == io::ErrorKind::NotFound);
    gone && folder.ancestors().last().is_some_and(Path::is_dir)
}

/// 다른 사라진 폴더의 아래에 있지 않은 것. [유지]를 고른 폴더는 보이는 자리와 실제 자리가 달라 경로로 고른다.
fn tops<'a>(missing: &[&'a FolderRow]) -> Vec<&'a FolderRow> {
    let below = |row: &FolderRow| {
        missing
            .iter()
            .any(|upper| upper.group != row.group && relative(&upper.path, &row.path).is_some())
    };
    missing.iter().copied().filter(|row| !below(row)).collect()
}

/// 남아 있는 가장 가까운 위 폴더. 없음이 아닌 오류를 만나면 `None`이다.
fn nearest_upper(folder: &Path) -> Option<PathBuf> {
    for upper in folder.ancestors().skip(1) {
        match fs::metadata(upper) {
            Ok(_) => return Some(upper.to_owned()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(_) => return None,
        }
    }
    None
}

/// `starts`의 아래 2단계에 있는 폴더. 다 보지 못하고 멈췄으면 `None`이다.
///
/// 폴더를 추가할 때처럼 숨김 폴더와 링크는 건너뛴다. 읽을 수 없는 폴더도 건너뛴다.
fn folders_near(
    starts: impl Iterator<Item = PathBuf>,
    limit: usize,
    stopped: impl Fn() -> bool,
) -> Option<Vec<PathBuf>> {
    let mut near = Vec::new();
    let mut seen = HashSet::new();
    let mut listed = HashSet::new();
    let mut waiting: VecDeque<(PathBuf, usize)> = starts.map(|start| (start, 1)).collect();
    while let Some((folder, depth)) = waiting.pop_front() {
        // 시작 폴더를 먼저 모두 보므로, 이미 본 폴더는 같거나 더 깊이 본 것이다.
        if !folder_key(&folder).is_ok_and(|key| listed.insert(key)) {
            continue;
        }
        let Ok(entries) = fs::read_dir(&folder) else {
            continue;
        };
        for entry in entries {
            if stopped() {
                return None;
            }
            // 읽던 폴더가 사라졌거나 연결이 끊겼다.
            let Ok(entry) = entry else { break };
            if !entry.file_type().is_ok_and(|kind| kind.is_dir()) || is_hidden(&entry) {
                continue;
            }
            let path = entry.path();
            if depth < DEPTH {
                waiting.push_back((path.clone(), depth + 1));
            }
            if folder_key(&path).is_ok_and(|key| seen.insert(key)) {
                if near.len() == limit {
                    return None;
                }
                near.push(path);
            }
        }
    }
    Some(near)
}

/// 책이 맞는 폴더가 하나뿐인 것만 돌려준다.
fn find(
    tops: &[&FolderRow],
    near: &[PathBuf],
    (folders, files): (&[FolderRow], &[ShelfFile]),
    same_drive: SameDrive,
    stopped: impl Fn() -> bool,
) -> Vec<MovedFolder> {
    let mut found = Vec::new();
    for row in tops {
        let samples = samples(&row.path, files);
        if samples.is_empty() {
            continue;
        }
        let mut same = Vec::new();
        for folder in near {
            if stopped() {
                return Vec::new();
            }
            if matches(&samples, folder) {
                same.push(folder);
            }
        }
        if let [to] = same[..]
            && can_take_over(&row.path, to, (folders, files), same_drive)
        {
            found.push(moved(row, to.clone(), folders));
        }
    }
    // 두 폴더가 한 곳으로 갈 수는 없다. 어느 것이 갔는지 모른다.
    let mut count: HashMap<PathBuf, usize> = HashMap::new();
    for each in &found {
        *count.entry(each.to.expose().clone()).or_default() += 1;
    }
    found.retain(|each| count[each.to.expose()] == 1);
    found
}

/// 견줄 책의 상대 경로, 크기, 수정 시각. 책이 많으면 고르게 뽑는다.
fn samples(folder: &Path, files: &[ShelfFile]) -> Vec<(PathBuf, Stamp)> {
    let inside: Vec<(PathBuf, Stamp)> = files
        .iter()
        .filter_map(|file| Some((relative(folder, &file.path)?, file.stamp?)))
        .collect();
    let count = inside.len().min(MAX_SAMPLES);
    (0..count)
        .map(|number| inside[number * inside.len() / count].clone())
        .collect()
}

/// 80% 넘게 맞는지. 다섯 권까지는 모두 맞아야 한다.
fn matches(samples: &[(PathBuf, Stamp)], folder: &Path) -> bool {
    let allowed = samples.len().saturating_sub(1) / 5;
    let differs = |(path, stamp): &&(PathBuf, Stamp)| {
        !Stamp::read(&folder.join(path)).is_ok_and(|now| now == *stamp)
    };
    samples.iter().filter(differs).take(allowed + 1).count() <= allowed
}

/// `to`가 이미 등록한 폴더일 때, 옮긴 뒤에 다시 추가한 것으로 볼 수 있는지.
///
/// 그 묶음의 책이 거기에 없으면 폴더의 이름을 돌려 쓴 것이다. 다른 드라이브면 전부터 있던 사본일 수 있다.
fn can_take_over(
    from: &Path,
    to: &Path,
    (folders, files): (&[FolderRow], &[ShelfFile]),
    same_drive: SameDrive,
) -> bool {
    folder_at(to, folders)
        .is_none_or(|row| same_drive(from, to) && matches(&samples(&row.path, files), to))
}

/// `path`에 등록한 폴더.
fn folder_at<'a>(path: &Path, folders: &'a [FolderRow]) -> Option<&'a FolderRow> {
    let key = folder_key(path).ok();
    folders
        .iter()
        .find(|row| key.is_some() && folder_key(&row.path).ok() == key)
}

/// `from`에 있던 책 가운데 `to`의 같은 자리의 파일로 열 수 있는 것.
///
/// 거기에 이미 다른 책이 있고 합치지 않으면 열 수 없으므로 세지 않는다.
fn link_by_name(from: &Path, to: &Path, files: &[ShelfFile], joins: &Joins) -> Loose {
    let inside = files
        .iter()
        .filter_map(|file| Some((file, relative(from, &file.path)?)));
    let (mut linked, mut total) = (HashSet::new(), HashSet::new());
    for (file, path) in inside {
        total.insert(file.book);
        if !joins.apart.contains(&file.id) && to.join(path).is_file() {
            linked.insert(file.book);
        }
    }
    Loose {
        linked: linked.len(),
        total: total.len(),
    }
}

fn moved(row: &FolderRow, to: PathBuf, folders: &[FolderRow]) -> MovedFolder {
    let upper = |path: &Path| path.parent().and_then(|upper| folder_key(upper).ok());
    let renamed = upper(&row.path) == upper(&to);
    MovedFolder {
        group: row.group,
        title: row.title.clone(),
        name: Redacted::new(folder_name(&to)),
        into: to
            .parent()
            .filter(|_| !renamed)
            .map(|upper| Redacted::new(folder_name(upper))),
        loose: None,
        joined: folder_at(&to, folders).is_some(),
        picked: false,
        from: Redacted::new(row.path.clone()),
        to: Redacted::new(to),
    }
}
