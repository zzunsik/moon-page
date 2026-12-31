//! 추가한 폴더를 묶음으로 등록하고, 책이 어느 폴더의 묶음에 들지 정한다(LIB-04, LIB-13).
//!
//! 책이 들 곳은 늘 [`homes`]가 정한다. 폴더를 추가할 때, 묶음에서 뺀 책을 되돌릴 때, 화면에 되돌릴 곳을 알릴 때
//! 모두 같은 규칙이다.

use std::collections::{HashMap, HashSet};
use std::io;
use std::path::{Path, is_separator};

use rusqlite::{Connection, params};

use super::groups::Placement;
use super::moved::untangle;
use super::{BookId, GroupId, NOW, WorkId};
use crate::store::path_key::path_key;
use crate::store::{Store, StoreError};

/// 책과 작품마다 파일이 있는 폴더의 묶음. 폴더가 묶음이 아니면 없다.
#[derive(Default)]
pub(crate) struct Homes {
    /// 작품에 들지 않은 책.
    pub books: HashMap<BookId, GroupId>,
    pub works: HashMap<WorkId, GroupId>,
}

impl Homes {
    /// 책이 들어갈 묶음. 작품에 든 책이면 작품의 것이다.
    pub fn of(&self, book: BookId, work: Option<WorkId>) -> Option<GroupId> {
        match work {
            Some(work) => self.works.get(&work),
            None => self.books.get(&book),
        }
        .copied()
    }
}

impl Store {
    /// 끝까지 훑은 폴더를 묶음으로 등록하고 `files`의 책을 넣는다. `files`는 `root` 아래에서 찾은 파일이다.
    ///
    /// 책이 있는 폴더와 그 위의 폴더만 등록한다. 사용자가 묶음에 넣거나 뺀 책은 옮기지 않는다. 한 트랜잭션이라
    /// 반만 등록되지 않는다.
    pub(crate) fn register_folder(
        &mut self,
        root: &Path,
        files: &[(String, BookId)],
    ) -> Result<(), StoreError> {
        if files.is_empty() {
            return Ok(());
        }
        let tx = self.conn.transaction()?;
        let mut registered = HashMap::new();
        for (file, _) in files {
            if let Some(folder) = Path::new(file).parent() {
                register(&tx, root, folder, &mut registered)?;
            }
        }
        join_to_upper_folders(&tx)?;
        untangle(&tx)?;
        place_books(&tx, files.iter().map(|(_, book)| *book).collect())?;
        tx.commit()?;
        Ok(())
    }

    pub(crate) fn homes(&self) -> Result<Homes, StoreError> {
        homes(&self.conn)
    }
}

/// `folder`와 `root`까지의 위 폴더를 등록하고 묶음의 번호를 돌려준다. `registered`는 이번에 등록한 것이다.
fn register(
    tx: &Connection,
    root: &Path,
    folder: &Path,
    registered: &mut HashMap<String, i64>,
) -> Result<i64, StoreError> {
    let key = key_of(folder)?;
    if let Some(group) = registered.get(&key) {
        return Ok(*group);
    }
    let upper = folder.parent().filter(|_| folder != root);
    let group = match upper {
        Some(upper) => {
            let parent = register(tx, root, upper, registered)?;
            insert(tx, folder, Some(parent))?
        }
        None => insert(tx, folder, None)?,
    };
    registered.insert(key, group);
    Ok(group)
}

/// 폴더를 등록한다. 이미 있으면 이름과 자리를 실제 폴더에 맞춘다. [유지]를 고른 폴더는 그대로 둔다.
///
/// 위 폴더를 모르면(`parent`가 `None`) 있던 것을 고치지 않는다. 사용자가 고른 폴더라 이름의 대소문자가 실제와
/// 다를 수 있다.
fn insert(tx: &Connection, folder: &Path, parent: Option<i64>) -> Result<i64, StoreError> {
    let key = key_of(folder)?;
    tx.prepare_cached(&format!(
        "INSERT INTO shelf_group (title, parent_id, path, path_key, created_at)
         VALUES (?1, ?2, ?3, ?4, {NOW})
         ON CONFLICT (path_key) DO UPDATE
         SET title = excluded.title, parent_id = excluded.parent_id, path = excluded.path
         WHERE kept = 0 AND excluded.parent_id IS NOT NULL"
    ))?
    .execute(params![name_of(folder), parent, text_of(folder)?, key])?;
    Ok(tx
        .prepare_cached("SELECT id FROM shelf_group WHERE path_key = ?1")?
        .query_row([key], |row| row.get(0))?)
}

/// 맨 위에 있는 폴더 가운데 등록한 다른 폴더의 아래에 있는 것을 그 안으로 옮긴다. 사이의 폴더도 등록한다.
///
/// 위 폴더와 아래 폴더를 어느 것부터 추가해도 결과가 같다.
pub(super) fn join_to_upper_folders(tx: &Connection) -> Result<(), StoreError> {
    let mut statement = tx.prepare(
        "SELECT id, path FROM shelf_group
         WHERE path IS NOT NULL AND parent_id IS NULL AND kept = 0",
    )?;
    let tops = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    let tops: Vec<(i64, String)> = tops.collect::<Result<_, _>>()?;
    let known = groups_by_key(tx)?;
    for (group, path) in tops {
        let mut between = Vec::new();
        let mut upper = None;
        for folder in Path::new(&path).ancestors().skip(1) {
            upper = known.get(&key_of(folder)?).copied();
            if upper.is_some() {
                break;
            }
            between.push(folder);
        }
        let Some(mut parent) = upper else { continue };
        for folder in between.into_iter().rev() {
            parent = insert(tx, folder, Some(parent))?;
        }
        tx.execute(
            "UPDATE shelf_group SET parent_id = ?2 WHERE id = ?1",
            [group, parent],
        )?;
    }
    Ok(())
}

/// `books`와 그 책이 든 작품을 파일이 있는 폴더의 묶음에 넣는다.
fn place_books(tx: &Connection, books: HashSet<BookId>) -> Result<(), StoreError> {
    let homes = homes(tx)?;
    let mut statement = tx.prepare(
        "SELECT book.id, work.id, book.group_id, work.group_id
         FROM book LEFT JOIN work ON work.id = work_id
         WHERE coalesce(work.group_by_user, book.group_by_user) = 0",
    )?;
    let mut rows = statement.query([])?;
    let mut moves = Vec::new();
    while let Some(row) = rows.next()? {
        let book = BookId(row.get(0)?);
        if !books.contains(&book) {
            continue;
        }
        let work = row.get::<_, Option<i64>>(1)?.map(WorkId);
        let now: Option<i64> = row.get(if work.is_some() { 3 } else { 2 })?;
        if let Some(home) = homes.of(book, work).filter(|home| now != Some(home.0)) {
            moves.push((book, work, Placement::by_folder(home)));
        }
    }
    for (book, work, to) in moves {
        match work {
            Some(work) => to.give_to_work(tx, work)?,
            None => to.give_to_book(tx, book)?,
        }
    }
    Ok(())
}

/// 책과 작품마다 들어갈 폴더의 묶음.
///
/// - 책: 주 경로의 폴더. 묶음이 아니면 다른 경로의 폴더다.
/// - 작품: 서재에 보이는 파일이 모두 묶음인 폴더에 있어야 한다. 폴더가 여럿이면 지금 그 가운데 하나에 있을 때는
///   그대로고, 아니면 모두를 담은 가장 가까운 위 폴더다. 그런 폴더가 없으면 들어갈 곳도 없다.
pub(super) fn homes(conn: &Connection) -> Result<Homes, StoreError> {
    let mut homes = Homes::default();
    let folders = groups_by_key(conn)?;
    if folders.is_empty() {
        return Ok(homes);
    }
    let mut volumes: HashMap<WorkId, Vec<(BookId, Option<i64>)>> = HashMap::new();
    let mut statement = conn.prepare(
        "SELECT book.id, work_id, path FROM book
         LEFT JOIN book_path ON book_path.book_id = book.id
         WHERE removed_at IS NULL
         ORDER BY book.id, is_primary DESC, book_path.id DESC",
    )?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let book = BookId(row.get(0)?);
        let path = row.get::<_, Option<String>>(2)?;
        let folder = path.as_deref().and_then(|path| Path::new(path).parent());
        let home = match folder {
            Some(folder) => folders.get(&key_of(folder)?).copied(),
            None => None,
        };
        let Some(work) = row.get::<_, Option<i64>>(1)?.map(WorkId) else {
            if let Some(home) = home {
                homes.books.entry(book).or_insert(GroupId(home));
            }
            continue;
        };
        let volumes = volumes.entry(work).or_default();
        // 경로가 여럿인 책은 줄이 잇달아 온다.
        match volumes.last_mut().filter(|(last, _)| *last == book) {
            Some((_, found)) => *found = found.or(home),
            None => volumes.push((book, home)),
        }
    }
    if volumes.is_empty() {
        return Ok(homes);
    }
    let parents = pairs(conn, "SELECT id, parent_id FROM shelf_group")?;
    let current = pairs(conn, "SELECT id, group_id FROM work")?;
    for (work, volumes) in volumes {
        let inside: Option<Vec<i64>> = volumes.into_iter().map(|(_, home)| home).collect();
        let Some(inside) = inside else { continue };
        let now = current.get(&work.0).copied().flatten();
        let home = now
            .filter(|now| inside.contains(now))
            .or_else(|| nearest_common(&inside, &parents));
        if let Some(home) = home {
            homes.works.insert(work, GroupId(home));
        }
    }
    Ok(homes)
}

/// `groups`를 모두 담은 가장 가까운 묶음. 자신도 자신을 담은 것으로 본다.
fn nearest_common(groups: &[i64], parents: &HashMap<i64, Option<i64>>) -> Option<i64> {
    let up = |group: i64| {
        std::iter::successors(Some(group), |group| parents.get(group).copied().flatten())
    };
    let (first, rest) = groups.split_first()?;
    let rest: HashSet<i64> = rest.iter().copied().collect();
    up(*first).find(|common| {
        rest.iter()
            .all(|group| up(*group).any(|each| each == *common))
    })
}

fn groups_by_key(conn: &Connection) -> Result<HashMap<String, i64>, StoreError> {
    let mut statement =
        conn.prepare("SELECT path_key, id FROM shelf_group WHERE path_key IS NOT NULL")?;
    let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub(super) fn pairs(conn: &Connection, sql: &str) -> Result<HashMap<i64, Option<i64>>, StoreError> {
    let mut statement = conn.prepare(sql)?;
    let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// 같은 폴더인지 볼 때 쓰는 값.
pub(crate) fn key_of(folder: &Path) -> Result<String, StoreError> {
    Ok(path_key(text_of(folder)?))
}

pub(super) fn text_of(folder: &Path) -> Result<&str, StoreError> {
    let text = folder.to_str();
    Ok(text.ok_or_else(|| io::Error::from(io::ErrorKind::InvalidFilename))?)
}

/// 묶음의 이름. 드라이브나 공유 폴더의 맨 위는 폴더 이름이 없어 경로의 마지막 부분(`C:`)을 쓴다.
pub(crate) fn name_of(folder: &Path) -> String {
    if let Some(name) = folder.file_name() {
        return name.to_string_lossy().into_owned();
    }
    let text = folder.to_string_lossy();
    let last = text.split(is_separator).rfind(|part| !part.is_empty());
    last.unwrap_or(&text).to_owned()
}
