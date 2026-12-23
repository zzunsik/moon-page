//! 북마크(MARK-01). 합칠 때 옮기는 일은 `books.rs`의 `merge`가 한다.

use rusqlite::{Row, params};

use super::{BookId, NOW, find_book};
use crate::redact::Redacted;
use crate::store::{Store, StoreError};

/// 북마크 하나의 번호.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BookmarkId(pub i64);

/// 책의 한 자리.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bookmark {
    pub id: BookmarkId,
    /// 원본 바이트.
    pub byte: u64,
    /// 북마크할 때 그 자리에 있던 글.
    pub snippet: Redacted<String>,
    /// 유닉스 밀리초.
    pub created_at: i64,
}

impl Store {
    /// 북마크를 더한다. 같은 바이트에 이미 있으면 그대로 두고 그것을 돌려준다.
    pub(crate) fn add_bookmark(
        &mut self,
        book: BookId,
        byte: u64,
        snippet: &Redacted<String>,
    ) -> Result<Bookmark, StoreError> {
        let tx = self.conn.transaction()?;
        if find_book(&tx, book)?.is_none() {
            return Err(StoreError::NoSuchBook);
        }
        tx.execute(
            &format!(
                "INSERT INTO bookmark (book_id, byte, snippet, created_at)
                 SELECT ?1, ?2, ?3, {NOW}
                 WHERE NOT EXISTS (SELECT 1 FROM bookmark WHERE book_id = ?1 AND byte = ?2)"
            ),
            params![book.0, byte, snippet.expose()],
        )?;
        let bookmark = tx.query_row(
            "SELECT id, byte, snippet, created_at FROM bookmark
             WHERE book_id = ?1 AND byte = ?2 ORDER BY id LIMIT 1",
            params![book.0, byte],
            bookmark,
        )?;
        tx.commit()?;
        Ok(bookmark)
    }

    /// 책의 북마크. 책에 나오는 차례다.
    pub(crate) fn bookmarks(&self, book: BookId) -> Result<Vec<Bookmark>, StoreError> {
        let mut statement = self.conn.prepare(
            "SELECT id, byte, snippet, created_at FROM bookmark
             WHERE book_id = ?1 ORDER BY byte, id",
        )?;
        let rows = statement.query_map([book.0], bookmark)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// 북마크를 지운다. 이미 없으면 아무것도 하지 않는다.
    pub(crate) fn remove_bookmark(&self, bookmark: BookmarkId) -> Result<(), StoreError> {
        self.conn
            .execute("DELETE FROM bookmark WHERE id = ?1", [bookmark.0])?;
        Ok(())
    }
}

fn bookmark(row: &Row<'_>) -> rusqlite::Result<Bookmark> {
    Ok(Bookmark {
        id: BookmarkId(row.get(0)?),
        byte: row.get(1)?,
        snippet: Redacted::new(row.get(2)?),
        created_at: row.get(3)?,
    })
}
