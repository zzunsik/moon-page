//! 책마다 고른 읽는 방법(OPEN-07, OPEN-08). 파일에 속한 값이라 책 줄에 둔다(TYPO-08).

use encoding_rs::Encoding;
use rusqlite::{Connection, params};

use super::BookId;
use crate::redact::Redacted;
use crate::store::{BookmarkId, Store, StoreError};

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

impl Store {
    /// `chosen`에서 고른 것만 바꾼다. 그사이 서재에서 없어진 책이면 아무것도 하지 않는다.
    pub(crate) fn save_overrides(&self, book: BookId, chosen: Overrides) -> Result<(), StoreError> {
        write(&self.conn, book, chosen)
    }

    /// 북마크의 글을 바꾼다. 그사이 지운 북마크는 건너뛴다.
    pub(crate) fn save_snippets(
        &mut self,
        snippets: &[(BookmarkId, Redacted<String>)],
    ) -> Result<(), StoreError> {
        let tx = self.conn.transaction()?;
        for (bookmark, snippet) in snippets {
            tx.execute(
                "UPDATE bookmark SET snippet = ?2 WHERE id = ?1",
                params![bookmark.0, snippet.expose()],
            )?;
        }
        tx.commit()?;
        Ok(())
    }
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
