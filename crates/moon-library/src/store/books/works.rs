//! 여러 파일로 나뉜 작품(LIB-11). 원본 파일은 건드리지 않고 서재 안의 묶음과 차례만 바꾼다.
//!
//! 작품은 두 권 이상이다. 서재에서 뺀(숨긴) 책도 자리를 지키므로 권수에 든다.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};

use super::shelf::checked_title;
use super::{BookId, GroupId, NOW, WorkId, groups, work_of};
use crate::natural::NaturalKey;
use crate::redact::Redacted;
use crate::store::{Store, StoreError};

/// 작품 한 줄.
pub(crate) struct WorkRow {
    pub work: WorkId,
    pub title: Redacted<String>,
    /// 마지막으로 읽은 책.
    pub last_book: Option<BookId>,
    /// 든 묶음.
    pub group: Option<GroupId>,
    /// 서재에서 뺐지만 자리를 지키는 책의 수.
    pub removed: usize,
}

/// 작품에 든 책과 그 파일.
pub(crate) struct VolumeRow {
    pub book: BookId,
    /// 주 경로가 먼저다.
    pub paths: Vec<PathBuf>,
}

impl Store {
    /// 책 여러 권을 새 작품으로 묶는다. 처음 순서는 파일 이름의 자연 정렬이다.
    ///
    /// 다른 작품에 든 책은 이 작품으로 옮긴다. 그래서 한 권만 남은 작품은 푼다. 작품은 `books`의 첫 책이 있던
    /// 묶음에 들어간다.
    ///
    /// # Errors
    ///
    /// - [`StoreError::InvalidVolumes`]: 두 권보다 적거나 같은 책이 겹친다.
    /// - [`StoreError::NoSuchBook`]: 서재에 보이지 않는 책이다.
    /// - [`StoreError::EmptyTitle`], [`StoreError::InputTooLong`]
    ///
    /// 오류면 아무것도 바꾸지 않는다.
    pub fn create_work(&mut self, title: &str, books: &[BookId]) -> Result<WorkId, StoreError> {
        let title = checked_title(title)?;
        if books.len() < 2 {
            return Err(StoreError::InvalidVolumes);
        }
        let tx = self.conn.transaction()?;
        let sorted = naturally_sorted(&tx, books)?;
        let group = groups::shown_in(&tx, books[0])?;
        tx.execute(
            &format!("INSERT INTO work (title, created_at) VALUES (?1, {NOW})"),
            [title],
        )?;
        let work = WorkId(tx.last_insert_rowid());
        group.give_to_work(&tx, work)?;
        append(&tx, work, &sorted)?;
        tx.commit()?;
        Ok(work)
    }

    /// 작품의 끝에 책을 더한다. 더하는 책끼리는 파일 이름의 자연 정렬이다.
    ///
    /// # Errors
    ///
    /// - [`StoreError::InvalidVolumes`]: 더할 책이 없거나 겹치거나 이미 이 작품에 있다.
    /// - [`StoreError::NoSuchWork`], [`StoreError::NoSuchBook`]
    ///
    /// 오류면 아무것도 바꾸지 않는다.
    pub fn add_to_work(&mut self, work: WorkId, books: &[BookId]) -> Result<(), StoreError> {
        let tx = self.conn.transaction()?;
        let present = volumes(&tx, work)?;
        if books.is_empty() || present.iter().any(|(book, _)| books.contains(book)) {
            return Err(StoreError::InvalidVolumes);
        }
        let books = naturally_sorted(&tx, books)?;
        append(&tx, work, &books)?;
        tx.commit()?;
        Ok(())
    }

    /// 작품의 순서를 바꾼다. `books`에는 서재에 보이는 책이 빠짐없이 있어야 한다.
    ///
    /// 서재에서 뺀 책은 몇 번째였는지를 그대로 지킨다.
    ///
    /// # Errors
    ///
    /// - [`StoreError::InvalidVolumes`]: 작품에 보이는 책과 `books`가 다르다.
    /// - [`StoreError::NoSuchWork`]
    pub fn reorder_work(&mut self, work: WorkId, books: &[BookId]) -> Result<(), StoreError> {
        let tx = self.conn.transaction()?;
        let present = volumes(&tx, work)?;
        let shown = present.iter().filter(|(_, hidden)| !hidden);
        let shown: HashSet<BookId> = shown.map(|(book, _)| *book).collect();
        if books.len() != shown.len() || books.iter().copied().collect::<HashSet<_>>() != shown {
            return Err(StoreError::InvalidVolumes);
        }
        let mut next = books.iter();
        for (order, (book, hidden)) in (1_i64..).zip(&present) {
            let book = if *hidden { Some(book) } else { next.next() };
            let book = book.ok_or(StoreError::InvalidVolumes)?;
            tx.execute(
                "UPDATE book SET work_order = ?2 WHERE id = ?1",
                [book.0, order],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// 묶음을 푼다. 책과 읽기 기록은 그대로 남고, 책은 작품이 있던 묶음에 남는다.
    ///
    /// # Errors
    ///
    /// 없는 작품이면 [`StoreError::NoSuchWork`]다.
    pub fn dissolve_work(&mut self, work: WorkId) -> Result<(), StoreError> {
        let tx = self.conn.transaction()?;
        volumes(&tx, work)?;
        dissolve(&tx, work)?;
        tx.commit()?;
        Ok(())
    }

    /// 모든 작품.
    pub(crate) fn works(&self) -> Result<Vec<WorkRow>, StoreError> {
        let mut statement = self.conn.prepare(
            "SELECT id, title, last_book_id, group_id,
                    (SELECT count(*) FROM book WHERE work_id = work.id AND removed_at IS NOT NULL)
             FROM work",
        )?;
        let rows = statement.query_map([], |row| {
            Ok(WorkRow {
                work: WorkId(row.get(0)?),
                title: Redacted::new(row.get(1)?),
                last_book: row.get::<_, Option<i64>>(2)?.map(BookId),
                group: row.get::<_, Option<i64>>(3)?.map(GroupId),
                removed: row.get(4)?,
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// 책과, 그 작품에서 바로 다음에 보이는 책. 작품에 없거나 마지막 권이면 `None`이다.
    pub(crate) fn next_volume(
        &self,
        book: BookId,
    ) -> Result<Option<(VolumeRow, VolumeRow)>, StoreError> {
        let next: Option<i64> = self
            .conn
            .query_row(
                "SELECT next.id FROM book
                 JOIN book AS next ON next.work_id = book.work_id
                                  AND next.work_order > book.work_order
                 WHERE book.id = ?1 AND next.removed_at IS NULL
                 ORDER BY next.work_order LIMIT 1",
                [book.0],
                |row| row.get(0),
            )
            .optional()?;
        let Some(next) = next else {
            return Ok(None);
        };
        let volume = |book| -> Result<VolumeRow, StoreError> {
            Ok(VolumeRow {
                book,
                paths: paths(&self.conn, book)?,
            })
        };
        Ok(Some((volume(book)?, volume(BookId(next))?)))
    }
}

/// 한 권만 남거나 비었으면 푼다.
pub(super) fn dissolve_if_too_small(tx: &Connection, work: WorkId) -> Result<(), StoreError> {
    let count: i64 = tx.query_row(
        "SELECT count(*) FROM book WHERE work_id = ?1",
        [work.0],
        |row| row.get(0),
    )?;
    if count < 2 {
        dissolve(tx, work)?;
    }
    Ok(())
}

pub(super) fn exists(tx: &Connection, work: WorkId) -> Result<bool, StoreError> {
    Ok(tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM work WHERE id = ?1)",
        [work.0],
        |row| row.get(0),
    )?)
}

/// 작품에 없는 책을 `order` 자리에 넣는다. 그 자리에 다른 책이 있으면 뒤로 민다.
pub(super) fn insert_at(
    tx: &Connection,
    work: WorkId,
    book: BookId,
    order: i64,
) -> Result<(), StoreError> {
    tx.execute(
        "UPDATE book SET work_order = work_order + 1 WHERE work_id = ?1 AND work_order >= ?2
         AND EXISTS (SELECT 1 FROM book WHERE work_id = ?1 AND work_order = ?2)",
        [work.0, order],
    )?;
    tx.execute(
        "UPDATE book SET work_id = ?2, work_order = ?3, group_id = NULL, group_by_user = 0
         WHERE id = ?1",
        [book.0, work.0, order],
    )?;
    Ok(())
}

fn dissolve(tx: &Connection, work: WorkId) -> Result<(), StoreError> {
    groups::of_work(tx, work)?.give_to_volumes(tx, work)?;
    tx.execute(
        "UPDATE book SET work_id = NULL, work_order = NULL WHERE work_id = ?1",
        [work.0],
    )?;
    tx.execute("DELETE FROM work WHERE id = ?1", [work.0])?;
    Ok(())
}

/// 작품에 든 책과 서재에서 뺐는지. 차례대로다.
fn volumes(tx: &Connection, work: WorkId) -> Result<Vec<(BookId, bool)>, StoreError> {
    let mut statement = tx.prepare(
        "SELECT id, removed_at IS NOT NULL FROM book WHERE work_id = ?1 ORDER BY work_order, id",
    )?;
    let rows = statement.query_map([work.0], |row| Ok((BookId(row.get(0)?), row.get(1)?)))?;
    let rows: Vec<_> = rows.collect::<Result<_, _>>()?;
    if rows.is_empty() {
        return Err(StoreError::NoSuchWork);
    }
    Ok(rows)
}

/// 책을 작품의 끝에 차례로 넣고, 마지막으로 읽은 책을 다시 정한다. 책의 묶음은 비우고 작품의 것을 쓴다.
fn append(tx: &Connection, work: WorkId, books: &[BookId]) -> Result<(), StoreError> {
    let last: i64 = tx.query_row(
        "SELECT coalesce(max(work_order), 0) FROM book WHERE work_id = ?1",
        [work.0],
        |row| row.get(0),
    )?;
    for (order, book) in (last + 1..).zip(books) {
        let left = work_of(tx, *book)?;
        tx.execute(
            "UPDATE book SET work_id = ?2, work_order = ?3, group_id = NULL, group_by_user = 0
             WHERE id = ?1",
            params![book.0, work.0, order],
        )?;
        if let Some((left, _)) = left {
            // 외래 키가 아니라 직접 맞춘다.
            tx.execute(
                "UPDATE work SET last_book_id = NULL WHERE id = ?1 AND last_book_id = ?2",
                [left.0, book.0],
            )?;
            dissolve_if_too_small(tx, left)?;
        }
    }
    tx.execute(
        "UPDATE work SET last_book_id =
             (SELECT id FROM book WHERE work_id = ?1 AND last_opened_at IS NOT NULL
              ORDER BY last_opened_at DESC, work_order LIMIT 1)
         WHERE id = ?1",
        [work.0],
    )?;
    Ok(())
}

/// 서재에 보이는 책인지 보고 파일 이름 순으로 놓는다.
fn naturally_sorted(tx: &Connection, books: &[BookId]) -> Result<Vec<BookId>, StoreError> {
    if books.iter().collect::<HashSet<_>>().len() != books.len() {
        return Err(StoreError::InvalidVolumes);
    }
    let mut named = Vec::with_capacity(books.len());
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
        // 이름이 같으면(다른 폴더) 경로로, 경로가 없으면 넣은 차례로 놓는다.
        let path = paths(tx, *book)?.into_iter().next();
        let key = NaturalKey::of_file(path.as_deref().unwrap_or(Path::new("")));
        named.push((key, path, book.0));
    }
    named.sort();
    Ok(named.into_iter().map(|(_, _, book)| BookId(book)).collect())
}

/// 책의 경로. 주 경로가 먼저다.
fn paths(conn: &Connection, book: BookId) -> Result<Vec<PathBuf>, StoreError> {
    let mut statement = conn.prepare(
        "SELECT path FROM book_path WHERE book_id = ?1 ORDER BY is_primary DESC, id DESC",
    )?;
    let rows = statement.query_map([book.0], |row| row.get::<_, String>(0))?;
    Ok(rows
        .map(|path| path.map(PathBuf::from))
        .collect::<Result<_, _>>()?)
}
