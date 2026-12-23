//! 책마다 고른 읽는 방법(OPEN-07, OPEN-08). 파일에 속한 값이라 책 줄에 둔다(TYPO-08).

use encoding_rs::Encoding;
use rusqlite::{Connection, OptionalExtension, params};

use super::BookId;
use crate::redact::Redacted;
use crate::store::{Bookmark, BookmarkId, Store, StoreError};

/// 사용자가 고른 것. 고르지 않은 것은 `None`이고 앱이 정한다.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Overrides {
    pub encoding: Option<&'static Encoding>,
    pub unwrap: Option<bool>,
}

impl Overrides {
    /// 고르지 않은 것을 `other`로 채운다.
    #[must_use]
    pub fn or(self, other: Self) -> Self {
        Self {
            encoding: self.encoding.or(other.encoding),
            unwrap: self.unwrap.or(other.unwrap),
        }
    }
}

/// 북마크의 글이 따르는 것. 하나라도 바뀌면 만들던 글을 버린다.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TextBasis {
    pub file_id: Option<Vec<u8>>,
    pub overrides: Overrides,
}

impl Store {
    pub(crate) fn overrides(&self, book: BookId) -> Result<Overrides, StoreError> {
        read(&self.conn, book)
    }

    /// 책의 북마크와 그 글이 따라야 하는 것. 그사이 서재에서 없어진 책이면 `None`이다.
    pub(crate) fn bookmarks_to_rewrite(
        &self,
        book: BookId,
    ) -> Result<Option<(TextBasis, Vec<Bookmark>)>, StoreError> {
        let Some(basis) = basis(&self.conn, book)? else {
            return Ok(None);
        };
        Ok(Some((basis, self.bookmarks(book)?)))
    }

    /// `chosen`에서 고른 것만 바꾼다. 그사이 서재에서 없어진 책이면 아무것도 하지 않는다.
    pub(crate) fn save_overrides(&self, book: BookId, chosen: Overrides) -> Result<(), StoreError> {
        write(&self.conn, book, chosen)
    }

    /// 북마크의 글을 바꾼다. 그사이 지운 북마크는 건너뛴다. 책의 파일이나 읽는 방법이 `made_from`과
    /// 달라졌으면 아무것도 바꾸지 않고 `false`다.
    pub(crate) fn save_snippets(
        &mut self,
        book: BookId,
        made_from: &TextBasis,
        snippets: &[(BookmarkId, Redacted<String>)],
    ) -> Result<bool, StoreError> {
        let tx = self.conn.transaction()?;
        if basis(&tx, book)?.as_ref() != Some(made_from) {
            return Ok(false);
        }
        for (bookmark, snippet) in snippets {
            tx.execute(
                "UPDATE bookmark SET snippet = ?2 WHERE id = ?1",
                params![bookmark.0, snippet.expose()],
            )?;
        }
        tx.commit()?;
        Ok(true)
    }
}

fn basis(conn: &Connection, book: BookId) -> Result<Option<TextBasis>, StoreError> {
    let file_id = conn
        .query_row("SELECT file_id FROM book WHERE id = ?1", [book.0], |row| {
            row.get(0)
        })
        .optional()?;
    let Some(file_id) = file_id else {
        return Ok(None);
    };
    Ok(Some(TextBasis {
        file_id,
        overrides: read(conn, book)?,
    }))
}

pub(super) fn read(conn: &Connection, book: BookId) -> Result<Overrides, StoreError> {
    let (encoding, unwrap): (Option<String>, Option<bool>) = conn.query_row(
        "SELECT encoding_override, unwrap_override FROM book WHERE id = ?1",
        [book.0],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    Ok(Overrides {
        // 모르는 이름이면 고르지 않은 것으로 본다.
        encoding: encoding.and_then(|name| Encoding::for_label(name.as_bytes())),
        unwrap,
    })
}

pub(super) fn write(conn: &Connection, book: BookId, chosen: Overrides) -> Result<(), StoreError> {
    if chosen == Overrides::default() {
        return Ok(());
    }
    conn.execute(
        "UPDATE book SET encoding_override = coalesce(?2, encoding_override),
                         unwrap_override = coalesce(?3, unwrap_override)
         WHERE id = ?1",
        params![book.0, chosen.encoding.map(Encoding::name), chosen.unwrap],
    )?;
    Ok(())
}
