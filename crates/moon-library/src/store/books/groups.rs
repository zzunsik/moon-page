//! 서재의 묶음(LIB-13). 책을 나눠 보는 분류라 읽는 차례나 이어 읽기와 관계없다.
//!
//! 책 한 권은 한 묶음에만 든다. 작품은 통째로 들고, 작품에 든 책의 칸은 비운다.

use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, Row, params};

use super::shelf::checked_title;
use super::{BookId, GroupId, NOW, WorkId, folders, work_of};
use crate::redact::Redacted;
use crate::store::{Store, StoreError};

/// 묶음 한 줄.
pub(crate) struct GroupRow {
    pub group: GroupId,
    pub title: Redacted<String>,
    /// 바로 위 폴더의 묶음.
    pub parent: Option<GroupId>,
    /// 폴더를 추가해 생긴 묶음이다.
    pub folder: bool,
}

/// 책이나 작품이 든 묶음 칸.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(super) struct Placement {
    group: Option<i64>,
    /// 사용자가 직접 넣거나 뺐다.
    by_user: bool,
}

impl Store {
    /// 묶음을 만들고 책을 넣는다. 다른 묶음에 있던 책은 옮긴다.
    ///
    /// 작품에 든 책을 넣으면 그 작품이 통째로 들어간다.
    ///
    /// # Errors
    ///
    /// - [`StoreError::InvalidMembers`]: 책이 없거나 겹친다.
    /// - [`StoreError::NoSuchBook`]: 서재에 보이지 않는 책이다.
    /// - [`StoreError::EmptyTitle`], [`StoreError::InputTooLong`]
    ///
    /// 오류면 아무것도 바꾸지 않는다.
    pub fn create_group(&mut self, title: &str, books: &[BookId]) -> Result<GroupId, StoreError> {
        let title = checked_title(title)?;
        let tx = self.conn.transaction()?;
        tx.execute(
            &format!("INSERT INTO shelf_group (title, created_at) VALUES (?1, {NOW})"),
            [title],
        )?;
        let group = GroupId(tx.last_insert_rowid());
        place(&tx, books, Some(group))?;
        tx.commit()?;
        Ok(group)
    }

    /// 직접 만든 묶음에 책을 넣는다. 다른 묶음에 있던 책은 옮긴다.
    ///
    /// # Errors
    ///
    /// - [`StoreError::NoSuchGroup`], [`StoreError::FolderGroup`]
    /// - [`StoreError::InvalidMembers`], [`StoreError::NoSuchBook`]: [`Store::create_group`]과 같다.
    ///
    /// 오류면 아무것도 바꾸지 않는다.
    pub fn put_in_group(&mut self, group: GroupId, books: &[BookId]) -> Result<(), StoreError> {
        let tx = self.conn.transaction()?;
        made_by_user(&tx, group)?;
        place(&tx, books, Some(group))?;
        tx.commit()?;
        Ok(())
    }

    /// 책을 묶음에서 뺀다. 서재의 맨 위에 보이고, 폴더를 다시 추가해도 묶음에 들어가지 않는다.
    ///
    /// # Errors
    ///
    /// [`StoreError::InvalidMembers`], [`StoreError::NoSuchBook`]이면 아무것도 바꾸지 않는다.
    pub fn take_out_of_group(&mut self, books: &[BookId]) -> Result<(), StoreError> {
        let tx = self.conn.transaction()?;
        place(&tx, books, None)?;
        tx.commit()?;
        Ok(())
    }

    /// 책을 파일이 있는 폴더의 묶음에 넣는다. 사용자가 정한 표시를 지워, 폴더에서 온 책과 같아진다.
    ///
    /// 작품에 든 책이면 작품이 통째로 들어간다.
    ///
    /// # Errors
    ///
    /// - [`StoreError::NoSuchGroup`]: 책의 폴더가 묶음이 아니다.
    /// - [`StoreError::InvalidMembers`], [`StoreError::NoSuchBook`]: [`Store::create_group`]과 같다.
    ///
    /// 오류면 아무것도 바꾸지 않는다.
    pub fn put_in_folder_group(&mut self, books: &[BookId]) -> Result<(), StoreError> {
        let tx = self.conn.transaction()?;
        check_members(&tx, books)?;
        let homes = folders::homes(&tx)?;
        for book in books {
            let work = work_of(&tx, *book)?.map(|(work, _)| work);
            let home = homes.of(*book, work).ok_or(StoreError::NoSuchGroup)?;
            let to = Placement::by_folder(home);
            match work {
                Some(work) => to.give_to_work(&tx, work)?,
                None => to.give_to_book(&tx, *book)?,
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// 직접 만든 묶음의 이름을 고친다.
    ///
    /// # Errors
    ///
    /// - [`StoreError::NoSuchGroup`], [`StoreError::FolderGroup`]
    /// - [`StoreError::EmptyTitle`], [`StoreError::InputTooLong`]
    pub fn rename_group(&mut self, group: GroupId, title: &str) -> Result<(), StoreError> {
        let title = checked_title(title)?;
        made_by_user(&self.conn, group)?;
        self.conn.execute(
            "UPDATE shelf_group SET title = ?2 WHERE id = ?1",
            params![group.0, title],
        )?;
        Ok(())
    }

    /// 묶음을 푼다. 책, 작품, 읽기 기록, 원본 파일은 그대로고 책은 서재의 맨 위에 보인다.
    /// 폴더의 묶음이면 그 아래 폴더의 묶음도 함께 푼다.
    ///
    /// # Errors
    ///
    /// 없는 묶음이면 [`StoreError::NoSuchGroup`]이다.
    pub fn dissolve_group(&mut self, group: GroupId) -> Result<(), StoreError> {
        // 아래 폴더는 외래 키가 지우고, 책과 작품의 칸은 외래 키가 비운다.
        let deleted = self
            .conn
            .execute("DELETE FROM shelf_group WHERE id = ?1", [group.0])?;
        if deleted == 0 {
            return Err(StoreError::NoSuchGroup);
        }
        Ok(())
    }

    /// 모든 묶음. 만든 차례다.
    pub(crate) fn groups(&self) -> Result<Vec<GroupRow>, StoreError> {
        let mut statement = self.conn.prepare(
            "SELECT id, title, parent_id, path IS NOT NULL FROM shelf_group ORDER BY id",
        )?;
        let rows = statement.query_map([], |row| {
            Ok(GroupRow {
                group: GroupId(row.get(0)?),
                title: Redacted::new(row.get(1)?),
                parent: row.get::<_, Option<i64>>(2)?.map(GroupId),
                folder: row.get(3)?,
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }
}

impl Placement {
    /// 폴더를 따라 든 칸.
    pub(super) fn by_folder(group: GroupId) -> Self {
        Self {
            group: Some(group.0),
            by_user: false,
        }
    }

    /// `at`번째 열이 `group_id`, 그다음이 `group_by_user`인 줄에서 읽는다.
    pub(super) fn from_row(row: &Row<'_>, at: usize) -> rusqlite::Result<Self> {
        Ok(Self {
            group: row.get(at)?,
            by_user: row.get(at + 1)?,
        })
    }

    pub(super) fn give_to_book(self, tx: &Connection, book: BookId) -> Result<(), StoreError> {
        self.write(tx, "UPDATE book", "WHERE id = ?3", book.0)
    }

    pub(super) fn give_to_work(self, tx: &Connection, work: WorkId) -> Result<(), StoreError> {
        self.write(tx, "UPDATE work", "WHERE id = ?3", work.0)
    }

    /// 작품에 든 책 모두에 준다. 작품을 풀 때 쓴다.
    pub(super) fn give_to_volumes(self, tx: &Connection, work: WorkId) -> Result<(), StoreError> {
        self.write(tx, "UPDATE book", "WHERE work_id = ?3", work.0)
    }

    /// 그사이 묶음이 없어졌으면 비운다.
    fn write(self, tx: &Connection, update: &str, rows: &str, id: i64) -> Result<(), StoreError> {
        tx.execute(
            &format!(
                "{update} SET group_id = (SELECT id FROM shelf_group WHERE id = ?1),
                              group_by_user = ?2 {rows}"
            ),
            params![self.group, self.by_user, id],
        )?;
        Ok(())
    }
}

/// 책 줄에 적힌 칸. 작품에 든 책이면 비어 있다.
pub(super) fn of_book(conn: &Connection, book: BookId) -> Result<Placement, StoreError> {
    Ok(conn.query_row(
        "SELECT group_id, group_by_user FROM book WHERE id = ?1",
        [book.0],
        |row| Placement::from_row(row, 0),
    )?)
}

pub(super) fn of_work(conn: &Connection, work: WorkId) -> Result<Placement, StoreError> {
    Ok(conn.query_row(
        "SELECT group_id, group_by_user FROM work WHERE id = ?1",
        [work.0],
        |row| Placement::from_row(row, 0),
    )?)
}

/// 책이 서재에서 보이는 칸. 작품에 든 책이면 작품의 것이다.
pub(super) fn shown_in(conn: &Connection, book: BookId) -> Result<Placement, StoreError> {
    match work_of(conn, book)? {
        Some((work, _)) => of_work(conn, work),
        None => of_book(conn, book),
    }
}

/// 곧 지울 책의 묶음을 `to`가 잇는다. 이었으면 `true`다.
///
/// `to`가 작품이나 다른 묶음에 있거나 사용자가 묶음에서 뺀 책이면 그대로 둔다.
pub(super) fn hand_over(tx: &Connection, from: Placement, to: BookId) -> Result<bool, StoreError> {
    if from.group.is_none()
        || work_of(tx, to)?.is_some()
        || of_book(tx, to)? != Placement::default()
    {
        return Ok(false);
    }
    from.give_to_book(tx, to)?;
    Ok(true)
}

/// 지운 책을 사용자가 넣거나 뺐으면 폴더를 따라 놓인 `to`가 그 칸을 잇는다.
///
/// `to`가 작품에 있거나 `to`도 사용자가 정한 책이면 그대로 둔다.
pub(super) fn hand_over_by_user(
    tx: &Connection,
    from: Placement,
    to: BookId,
) -> Result<(), StoreError> {
    if from.by_user && work_of(tx, to)?.is_none() && !of_book(tx, to)?.by_user {
        from.give_to_book(tx, to)?;
    }
    Ok(())
}

/// 직접 만든 묶음인지 본다.
fn made_by_user(conn: &Connection, group: GroupId) -> Result<(), StoreError> {
    let folder: Option<bool> = conn
        .query_row(
            "SELECT path IS NOT NULL FROM shelf_group WHERE id = ?1",
            [group.0],
            |row| row.get(0),
        )
        .optional()?;
    match folder {
        None => Err(StoreError::NoSuchGroup),
        Some(true) => Err(StoreError::FolderGroup),
        Some(false) => Ok(()),
    }
}

/// 사용자가 고른 책을 `group`에 넣거나, `None`이면 묶음에서 뺀다. 작품은 통째로 옮긴다.
fn place(tx: &Connection, books: &[BookId], group: Option<GroupId>) -> Result<(), StoreError> {
    check_members(tx, books)?;
    let to = Placement {
        group: group.map(|group| group.0),
        by_user: true,
    };
    for book in books {
        // 묶음에 없는 책을 빼면 할 일이 없다. 표시하면 폴더를 다시 추가해도 묶음에 들어가지 않는다.
        if group.is_none() && shown_in(tx, *book)?.group.is_none() {
            continue;
        }
        match work_of(tx, *book)? {
            Some((work, _)) => to.give_to_work(tx, work)?,
            None => to.give_to_book(tx, *book)?,
        }
    }
    Ok(())
}

/// 고른 책이 겹치지 않고 모두 서재에 보이는지 본다.
fn check_members(tx: &Connection, books: &[BookId]) -> Result<(), StoreError> {
    if books.is_empty() || books.iter().collect::<HashSet<_>>().len() != books.len() {
        return Err(StoreError::InvalidMembers);
    }
    for book in books {
        let shown: Option<bool> = tx
            .query_row(
                "SELECT removed_at IS NULL FROM book WHERE id = ?1",
                [book.0],
                |row| row.get(0),
            )
            .optional()?;
        if shown != Some(true) {
            return Err(StoreError::NoSuchBook);
        }
    }
    Ok(())
}
