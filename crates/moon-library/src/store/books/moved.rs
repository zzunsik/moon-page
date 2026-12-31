//! 이름이 바뀌거나 옮겨진 폴더를 따라 책과 묶음의 경로를 바꾼다(LIB-13).
//!
//! 저장소의 줄만 바꾼다. 어느 폴더가 어디로 갔는지는 `intake/moved_folder.rs`가 알아낸다.

use std::collections::{HashMap, HashSet};
use std::path::{Component, MAIN_SEPARATOR, Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};

use super::folders::{join_to_upper_folders, key_of, name_of, pairs, text_of};
use super::shelf::{has_record, take_file};
use super::{
    BookId, GroupId, PathId, Stamp, delete_book, find_book, find_file, groups, hand_over_work,
    make_primary, work_of,
};
use crate::redact::Redacted;
use crate::store::{Store, StoreError};

/// 등록한 폴더.
pub(crate) struct FolderRow {
    pub group: GroupId,
    /// 서재에 보이는 이름. [유지]를 고른 폴더는 실제 이름과 다르다.
    pub title: Redacted<String>,
    pub path: PathBuf,
}

/// 서재에 보이는 책의 경로 하나.
pub(crate) struct ShelfFile {
    pub id: PathId,
    pub book: BookId,
    pub path: PathBuf,
    /// 마지막으로 확인한 파일의 크기와 수정 시각.
    pub stamp: Option<Stamp>,
}

/// 폴더 하나를 새 자리로 바꾸는 일.
pub(crate) struct FolderMove<'a> {
    pub group: GroupId,
    /// 알아챌 때 등록돼 있던 자리.
    pub from: &'a Path,
    pub to: &'a Path,
    /// [유지]를 골랐다. 서재에 보이는 이름과 자리는 그대로 둔다.
    pub keep: bool,
}

/// 옮긴 책의 새 자리에 이미 있는 다른 책. 두 책이 같은 파일인지는 `intake/moved_folder.rs`가 정한다.
pub(crate) struct Overlap {
    pub file: PathId,
    pub there: PathId,
    /// 새 자리.
    pub to: PathBuf,
    /// 옮긴 책의 파일을 마지막으로 확인한 크기와 수정 시각.
    pub stamp: Option<Stamp>,
    /// 새 자리의 책의 것.
    pub other: Option<Stamp>,
    /// 옮긴 책의 전체 해시. 끝까지 확인한 적이 없으면 `None`이다.
    pub file_id: Option<Vec<u8>>,
    /// 옮긴 책을 열어 본 적이 있다.
    pub read: bool,
    /// 같은 파일이면 하나로 합칠 수 있다. 둘 다 열어 봤거나 둘 다 작품에 들었으면 아니다.
    pub can_join: bool,
}

/// 같은 파일로 확인한 [`Overlap`]의 `file`과 `there`.
pub(crate) type SameFiles = HashSet<(PathId, PathId)>;

/// [`Store::move_folders`]가 바꾼 것.
#[derive(Default)]
pub(crate) struct MovedRows {
    /// 새 자리로 바꾼 폴더. 그사이 묶음이 풀렸거나 자리가 달라진 것은 빠진다.
    pub groups: Vec<GroupId>,
    pub files: HashMap<PathId, PathBuf>,
    /// 겹쳐서 지운 책과 그 파일.
    pub merged: Vec<MergedBook>,
}

/// `book`의 `file`을 `into`의 `kept`로 합쳤다. 두 줄은 같은 파일이다.
pub(crate) struct MergedBook {
    pub book: BookId,
    pub file: PathId,
    pub into: BookId,
    pub kept: PathId,
}

/// 새 자리로 바꿀 경로 줄.
struct MovingFile {
    id: PathId,
    from: String,
    to: PathBuf,
}

impl Store {
    pub(crate) fn folders(&self) -> Result<Vec<FolderRow>, StoreError> {
        folders(&self.conn)
    }

    /// 서재에 보이는 책의 모든 경로.
    pub(crate) fn shelf_files(&self) -> Result<Vec<ShelfFile>, StoreError> {
        let mut statement = self.conn.prepare(
            "SELECT book_id, path, size, mtime_ns, book_path.id FROM book_path
             JOIN book ON book.id = book_id
             WHERE removed_at IS NULL ORDER BY path_key",
        )?;
        let rows = statement.query_map([], |row| {
            let size: Option<i64> = row.get(2)?;
            Ok(ShelfFile {
                id: PathId(row.get(4)?),
                book: BookId(row.get(0)?),
                path: row.get::<_, String>(1)?.into(),
                stamp: size
                    .zip(row.get(3)?)
                    .map(|(size, mtime_ns)| Stamp { size, mtime_ns }),
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// `from` 아래의 책 가운데 `to`의 같은 자리에 다른 책이 있는 것.
    pub(crate) fn overlaps(&self, from: &Path, to: &Path) -> Result<Vec<Overlap>, StoreError> {
        let conn = &self.conn;
        let mut same_place = conn.prepare("SELECT id FROM book_path WHERE path_key = ?1")?;
        let files = moving_files(conn, |path| Some(new_path(to, &relative(from, path)?)))?;
        let mut overlaps = Vec::new();
        for file in files {
            let there = same_place
                .query_row([key_of(&file.to)?], |row| row.get(0).map(PathId))
                .optional()?;
            let Some(there) = there else { continue };
            let (Some((book, stamp)), Some((owner, other))) =
                (find_file(conn, file.id)?, find_file(conn, there)?)
            else {
                continue;
            };
            if owner == book {
                continue;
            }
            overlaps.push(Overlap {
                file: file.id,
                there,
                to: file.to,
                stamp,
                other,
                file_id: find_book(conn, book)?.and_then(|row| row.file_id),
                read: is_read(conn, book)?,
                can_join: can_join(conn, book, owner)?,
            });
        }
        Ok(overlaps)
    }

    /// 폴더와 그 아래의 묶음, 책의 경로를 새 자리로 바꾼다. 서재에서 뺀 책도 바꾼다.
    ///
    /// 크기와 수정 시각을 남겨, 다음에 열 때 어느 책인지 묻지 않는다. 책이 든 묶음은 바꾸지 않는다.
    /// 새 자리에 다른 책이 있으면 `same`에 있는 것만 합친다. 모두 한 트랜잭션이라 반만 바뀌지 않는다.
    pub(crate) fn move_folders(
        &mut self,
        moves: &[FolderMove<'_>],
        same: &SameFiles,
    ) -> Result<MovedRows, StoreError> {
        let tx = self.conn.transaction()?;
        let rows = move_folders(&tx, moves, same)?;
        tx.commit()?;
        Ok(rows)
    }
}

/// `folder` 아래에 있는 `path`의 상대 경로. 같은 폴더면 비었고, 아래에 없으면 `None`이다.
///
/// 대소문자 규칙은 `path_key`를 따르고 `가`와 `가나`를 섞지 않는다.
pub(crate) fn relative(folder: &Path, path: &Path) -> Option<PathBuf> {
    let (folder_key, key) = (key_of(folder).ok()?, key_of(path).ok()?);
    let rest = key.strip_prefix(&folder_key)?;
    let inside =
        rest.is_empty() || rest.starts_with(MAIN_SEPARATOR) || folder_key.ends_with(MAIN_SEPARATOR);
    if !inside || path.components().any(|part| part == Component::ParentDir) {
        return None;
    }
    let names = |path: &Path| {
        path.components()
            .filter(|part| matches!(part, Component::Normal(_)))
            .count()
    };
    let normal = path
        .components()
        .filter(|part| matches!(part, Component::Normal(_)));
    Some(normal.skip(names(folder)).collect())
}

fn folders(conn: &Connection) -> Result<Vec<FolderRow>, StoreError> {
    let mut statement = conn.prepare(
        "SELECT id, title, path FROM shelf_group WHERE path IS NOT NULL ORDER BY path_key",
    )?;
    let rows = statement.query_map([], |row| {
        Ok(FolderRow {
            group: GroupId(row.get(0)?),
            title: Redacted::new(row.get(1)?),
            path: row.get::<_, String>(2)?.into(),
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// `folder` 아래의 `inside`.
fn new_path(folder: &Path, inside: &Path) -> PathBuf {
    if inside.as_os_str().is_empty() {
        folder.to_owned()
    } else {
        folder.join(inside)
    }
}

fn move_folders(
    tx: &Connection,
    moves: &[FolderMove<'_>],
    same: &SameFiles,
) -> Result<MovedRows, StoreError> {
    let folders = folders(tx)?;
    let mut valid = Vec::new();
    for each in moves {
        let now = folders.iter().find(|row| row.group == each.group);
        if let Some(now) = now
            && key_of(&now.path)? == key_of(each.from)?
        {
            valid.push(each);
        }
    }
    let new_place = |path: &Path| {
        // 바꿀 폴더가 다른 바꿀 폴더의 아래에 있었으면 가까운 쪽을 따른다.
        valid
            .iter()
            .filter_map(|each| Some((each, relative(each.from, path)?)))
            .min_by_key(|(_, inside)| inside.components().count())
            .map(|(each, inside)| new_path(each.to, &inside))
    };
    let moving: Vec<(GroupId, PathBuf)> = folders
        .iter()
        .filter_map(|row| Some((row.group, new_place(&row.path)?)))
        .collect();
    let files = moving_files(tx, new_place)?;

    // 두 폴더의 이름을 맞바꿨으면 새 자리가 다른 줄의 옛 자리다. 모두 비운 뒤에 쓴다.
    for (group, _) in &moving {
        tx.execute(
            "UPDATE shelf_group SET path = NULL, path_key = NULL WHERE id = ?1",
            [group.0],
        )?;
    }
    for file in &files {
        // 절대 경로와 겹치지 않는 값이다.
        tx.execute(
            "UPDATE book_path SET path_key = '*' || id WHERE id = ?1",
            [file.id.0],
        )?;
    }

    for (group, path) in &moving {
        write_folder(tx, *group, path)?;
    }
    for each in &valid {
        if each.keep {
            tx.execute(
                "UPDATE shelf_group SET kept = 1 WHERE id = ?1",
                [each.group.0],
            )?;
        } else {
            tx.execute(
                "UPDATE shelf_group SET kept = 0, parent_id = NULL, title = ?2 WHERE id = ?1",
                params![each.group.0, name_of(each.to)],
            )?;
        }
    }
    join_to_upper_folders(tx)?;
    untangle(tx)?;

    let mut rows = MovedRows {
        groups: valid.iter().map(|each| each.group).collect(),
        ..MovedRows::default()
    };
    write_files(tx, files, same, &mut rows)?;
    Ok(rows)
}

/// 옛 자리 아래에 있는 경로 줄과 새 자리.
fn moving_files(
    tx: &Connection,
    new_place: impl Fn(&Path) -> Option<PathBuf>,
) -> Result<Vec<MovingFile>, StoreError> {
    let mut statement = tx.prepare("SELECT id, path FROM book_path ORDER BY id")?;
    let mut rows = statement.query([])?;
    let mut files = Vec::new();
    while let Some(row) = rows.next()? {
        let from: String = row.get(1)?;
        if let Some(to) = new_place(Path::new(&from)) {
            files.push(MovingFile {
                id: PathId(row.get(0)?),
                from,
                to,
            });
        }
    }
    Ok(files)
}

/// 폴더의 새 자리를 적는다. 그 자리가 이미 다른 묶음이면(이름을 바꾼 뒤 다시 추가했다) 그 묶음을 합친다.
fn write_folder(tx: &Connection, group: GroupId, path: &Path) -> Result<(), StoreError> {
    let key = key_of(path)?;
    let same: Option<i64> = tx
        .query_row(
            "SELECT id FROM shelf_group WHERE path_key = ?1",
            [&key],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(same) = same {
        absorb_group(tx, GroupId(same), group)?;
    }
    tx.execute(
        "UPDATE shelf_group SET path = ?2, path_key = ?3 WHERE id = ?1",
        params![group.0, text_of(path)?, key],
    )?;
    Ok(())
}

/// `from`에 든 것을 `into`로 옮기고 `from`을 지운다.
fn absorb_group(tx: &Connection, from: GroupId, into: GroupId) -> Result<(), StoreError> {
    for table in ["book", "work"] {
        tx.execute(
            &format!("UPDATE {table} SET group_id = ?2 WHERE group_id = ?1"),
            [from.0, into.0],
        )?;
    }
    // 외래 키가 아래의 묶음을 함께 지우므로 먼저 옮긴다. `into`와 그 위에 있는 것은 `from`의 위로 올린다.
    let parents = pairs(tx, "SELECT id, parent_id FROM shelf_group")?;
    let above: HashSet<i64> = upward(into.0, &parents).collect();
    let upper = parents.get(&from.0).copied().flatten();
    for (child, _) in parents
        .iter()
        .filter(|(_, parent)| **parent == Some(from.0))
    {
        let parent = if above.contains(child) {
            upper
        } else {
            Some(into.0)
        };
        tx.execute(
            "UPDATE shelf_group SET parent_id = ?2 WHERE id = ?1",
            params![child, parent],
        )?;
    }
    tx.execute("DELETE FROM shelf_group WHERE id = ?1", [from.0])?;
    Ok(())
}

/// 서로의 아래에 놓인 묶음을 푼다.
///
/// [유지]를 고른 폴더는 보이는 자리와 실제 자리가 다르다. 전에 위에 있던 폴더를 그 안으로 옮기면 둘이 서로의
/// 아래가 되어 서재에서 사라진다. 이때는 [유지]를 고른 폴더를 맨 위에 둔다.
pub(super) fn untangle(tx: &Connection) -> Result<(), StoreError> {
    let kept = pairs(
        tx,
        "SELECT id, parent_id FROM shelf_group WHERE kept = 1 AND parent_id IS NOT NULL",
    )?;
    for group in kept.keys() {
        let parents = pairs(tx, "SELECT id, parent_id FROM shelf_group")?;
        let mut seen = HashSet::new();
        let tangled = upward(*group, &parents)
            .skip(1)
            .take_while(|each| seen.insert(*each))
            .any(|each| each == *group);
        if tangled {
            tx.execute(
                "UPDATE shelf_group SET parent_id = NULL WHERE id = ?1",
                [group],
            )?;
        }
    }
    Ok(())
}

/// 자신과 그 위의 묶음.
fn upward(group: i64, parents: &HashMap<i64, Option<i64>>) -> impl Iterator<Item = i64> {
    std::iter::successors(Some(group), |group| parents.get(group).copied().flatten())
}

/// 경로 줄을 새 자리로 바꾼다. 새 자리의 파일이 이미 다른 책이면 [`make_room`]을 따른다.
fn write_files(
    tx: &Connection,
    files: Vec<MovingFile>,
    same: &SameFiles,
    rows: &mut MovedRows,
) -> Result<(), StoreError> {
    let mut blocked = Vec::new();
    for file in files {
        // 앞에서 겹쳐 지운 책의 줄이다.
        let Some((book, _)) = find_file(tx, file.id)? else {
            continue;
        };
        let key = key_of(&file.to)?;
        let there = tx.query_row(
            "SELECT id FROM book_path WHERE path_key = ?1",
            [&key],
            |row| row.get(0).map(PathId),
        );
        if let Some(there) = there.optional()?
            && !make_room(tx, (file.id, book), there, same, rows)?
        {
            blocked.push(file);
            continue;
        }
        let changed = tx.execute(
            "UPDATE book_path SET path = ?2, path_key = ?3 WHERE id = ?1",
            params![file.id.0, text_of(&file.to)?, key],
        )?;
        // 옮긴 책을 새 자리의 책에 합쳤으면 그 책의 줄이 남았다.
        let kept = if changed > 0 {
            Some(file.id)
        } else {
            let merged = rows.merged.iter().find(|each| each.file == file.id);
            merged.map(|each| each.kept)
        };
        if let Some(kept) = kept {
            rows.files.insert(kept, file.to);
        }
    }
    for file in blocked {
        // 옛 자리로 되돌린다. 그 자리에 다른 파일이 왔으면 비워 둔 값으로 남고, 책은 "파일 없음"으로 보인다.
        tx.execute(
            "UPDATE OR IGNORE book_path SET path_key = ?2 WHERE id = ?1",
            params![file.id.0, key_of(Path::new(&file.from))?],
        )?;
    }
    Ok(())
}

/// 새 자리에 이미 있는 줄 `there`를 치운다. 두 책을 모두 남겨야 하면 아무것도 바꾸지 않고 `false`다.
///
/// 파일을 다시 찾을 때([`take_file`])와 같은 규칙이다. 넣어 두기만 한 책은 읽던 책에 합치고, 둘 다 읽었으면
/// 건드리지 않는다. 옮긴 책이 읽은 적 없고 새 자리의 책을 읽었으면 옮긴 책을 합친다.
fn make_room(
    tx: &Connection,
    (file, book): (PathId, BookId),
    there: PathId,
    same: &SameFiles,
    rows: &mut MovedRows,
) -> Result<bool, StoreError> {
    let Some((owner, _)) = find_file(tx, there)? else {
        return Ok(true);
    };
    if owner == book {
        // 한 책의 두 경로가 같아졌다.
        let primary: bool = tx.query_row(
            "SELECT is_primary FROM book_path WHERE id = ?1",
            [there.0],
            |row| row.get(0),
        )?;
        drop_file(tx, there)?;
        if primary {
            make_primary(tx, book, file)?;
        }
        return Ok(true);
    }
    // 같은 파일인지 모르면 둘 다 남긴다. 합치면 새 자리의 글을 여는 책이 서재에서 사라질 수 있다.
    if !same.contains(&(file, there)) || !can_join(tx, book, owner)? {
        return Ok(false);
    }
    let shown = is_shown(tx, owner)?;
    let place = groups::of_book(tx, owner)?;
    match take_file(tx, there, owner, book) {
        Ok(absorbed) => {
            drop_file(tx, there)?;
            if absorbed {
                rows.merged.push(MergedBook {
                    book: owner,
                    file: there,
                    into: book,
                    kept: file,
                });
                if shown {
                    // 서재에서 뺀 책의 파일을 다시 넣은 것이다. 합쳐도 서재에 보여야 한다.
                    tx.execute("UPDATE book SET removed_at = NULL WHERE id = ?1", [book.0])?;
                    groups::hand_over_by_user(tx, place, book)?;
                }
            }
            Ok(true)
        }
        Err(StoreError::FileInLibrary) => {
            let place = groups::of_book(tx, book)?;
            groups::hand_over(tx, place, owner)?;
            groups::hand_over_by_user(tx, place, owner)?;
            hand_over_work(tx, book, owner)?;
            delete_book(tx, book)?;
            rows.merged.push(MergedBook {
                book,
                file,
                into: owner,
                kept: there,
            });
            Ok(true)
        }
        Err(error) => Err(error),
    }
}

/// 옮긴 `book`과 새 자리의 `owner`를 하나로 합칠 수 있는지. [`take_file`]이 `owner`를 남기는 때에는 `book`을
/// 지워야 하므로 더 본다.
fn can_join(conn: &Connection, book: BookId, owner: BookId) -> Result<bool, StoreError> {
    let owner_in_work = work_of(conn, owner)?.is_some();
    let owner_stays = is_shown(conn, owner)? && (is_read(conn, owner)? || owner_in_work);
    let both_in_works = owner_in_work && work_of(conn, book)?.is_some();
    Ok(!owner_stays || !(is_read(conn, book)? || both_in_works || !is_shown(conn, book)?))
}

fn is_read(conn: &Connection, book: BookId) -> Result<bool, StoreError> {
    let has_id = find_book(conn, book)?.is_some_and(|row| row.file_id.is_some());
    has_record(conn, book, has_id)
}

fn drop_file(tx: &Connection, file: PathId) -> Result<(), StoreError> {
    tx.execute("DELETE FROM book_path WHERE id = ?1", [file.0])?;
    Ok(())
}

fn is_shown(tx: &Connection, book: BookId) -> Result<bool, StoreError> {
    Ok(tx.query_row(
        "SELECT removed_at IS NULL FROM book WHERE id = ?1",
        [book.0],
        |row| row.get(0),
    )?)
}
