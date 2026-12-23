//! 불러온 글꼴의 목록. 파일은 [`crate::fonts`]가 다룬다.

use rusqlite::{OptionalExtension, Row, params};

use super::settings::Font;
use super::{Store, StoreError};

/// 불러온 글꼴의 번호.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct FontId(pub i64);

/// 불러온 글꼴 하나.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserFont {
    pub id: FontId,
    /// 화면에 보일 이름.
    pub family: String,
    /// `fonts/`에 있는 복사본의 이름.
    pub file_name: String,
}

const COLUMNS: &str = "id, family, file_name";

fn read(row: &Row<'_>) -> rusqlite::Result<UserFont> {
    Ok(UserFont {
        id: FontId(row.get(0)?),
        family: row.get(1)?,
        file_name: row.get(2)?,
    })
}

impl Store {
    /// 불러온 글꼴. 불러온 차례대로다.
    ///
    /// # Errors
    ///
    /// DB를 읽지 못하면 오류다.
    pub fn fonts(&self) -> Result<Vec<UserFont>, StoreError> {
        let mut statement = self
            .conn
            .prepare(&format!("SELECT {COLUMNS} FROM font ORDER BY id"))?;
        let fonts = statement.query_map([], read)?.collect::<Result<_, _>>()?;
        Ok(fonts)
    }

    pub(crate) fn font(&self, id: FontId) -> Result<Option<UserFont>, StoreError> {
        let sql = format!("SELECT {COLUMNS} FROM font WHERE id = ?1");
        Ok(self.conn.query_row(&sql, [id.0], read).optional()?)
    }

    /// 목록에 더한다. 복사본이 같은 글꼴이 이미 있으면 그것을 돌려준다.
    pub(crate) fn add_font(
        &mut self,
        family: &str,
        file_name: &str,
    ) -> Result<UserFont, StoreError> {
        let sql = format!("SELECT {COLUMNS} FROM font WHERE file_name = ?1");
        if let Some(font) = self.conn.query_row(&sql, [file_name], read).optional()? {
            return Ok(font);
        }
        self.conn.execute(
            "INSERT INTO font (family, file_name, added_at)
             VALUES (?1, ?2, CAST(unixepoch('subsec') * 1000 AS INTEGER))",
            params![family, file_name],
        )?;
        Ok(UserFont {
            id: FontId(self.conn.last_insert_rowid()),
            family: family.to_owned(),
            file_name: file_name.to_owned(),
        })
    }

    /// 목록에서 뺀다. 그 글꼴로 읽고 있었으면 설정도 기본값으로 되돌린다.
    ///
    /// SQLite는 지운 마지막 번호를 다음 글꼴에 다시 준다. 설정을 남겨 두면 나중에 불러온 다른
    /// 글꼴이 본문에 쓰인다.
    pub(crate) fn remove_font(&mut self, id: FontId) -> Result<Option<UserFont>, StoreError> {
        let font = self.font(id)?;
        let in_use = self.settings()?.settings.typo_font == Font::User(id.0);
        let tx = self.conn.transaction()?;
        tx.execute("DELETE FROM font WHERE id = ?1", [id.0])?;
        if in_use {
            tx.execute("DELETE FROM setting WHERE key = 'typo.font'", [])?;
        }
        tx.commit()?;
        Ok(font)
    }
}
