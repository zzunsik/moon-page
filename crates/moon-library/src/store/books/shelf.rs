//! 서재 화면이 보고 바꾸는 책(LIB-01~03, LIB-06~08).

use std::io;
use std::path::{Path, PathBuf};

use moon_text::ident::Digest;
use rusqlite::{Connection, OptionalExtension, params};

use super::{
    BookId, GroupId, NOW, PathId, WorkId, delete_book, find_book, find_position, groups,
    make_primary, move_file, promote_if_needed, work_of, works,
};
use crate::redact::Redacted;
use crate::store::path_key::path_key;
use crate::store::{LibrarySort, Store, StoreError};

/// 제목과 작가의 상한. 유니코드 문자 수다(docs/architecture.md 12.6절).
const MAX_CHARS: usize = 500;

/// 서재에 보이는 책. 파일이 있는지는 아직 보지 않았다.
pub(crate) struct ShelfRow {
    pub book: BookId,
    pub title: Redacted<String>,
    pub author: Option<Redacted<String>>,
    pub file_id: Option<Vec<u8>>,
    /// 책마다 고른 인코딩의 이름과 하드 랩 풀기.
    pub encoding: Option<String>,
    pub unwrap: Option<bool>,
    pub last_opened_at: Option<i64>,
    /// 읽던 위치.
    pub byte: Option<u64>,
    /// 다 읽은 적이 있다.
    pub finished: bool,
    /// 주 경로의 파일 크기. 확인하지 않은 경로면 `None`이다.
    pub size: Option<u64>,
    /// 주 경로가 먼저다.
    pub paths: Vec<PathBuf>,
    /// 든 작품과 그 안의 차례.
    pub seat: Option<(WorkId, i64)>,
    /// 든 묶음. 작품에 든 책이면 `None`이고 작품의 것을 쓴다.
    pub group: Option<GroupId>,
}

/// 읽던 곳과 읽는 방법.
pub(crate) struct LastRead {
    pub file_id: Vec<u8>,
    pub byte: u64,
    /// 고른 인코딩의 이름. 고르지 않았으면 `None`이다.
    pub encoding: Option<String>,
    pub unwrap: bool,
}

impl Store {
    /// 서재에 보이는 책. 숨긴 책은 뺀다. 제목 순은 작품 제목을 알아야 해서 부른 쪽이 맞춘다.
    pub(crate) fn shelf(&self, sort: LibrarySort) -> Result<Vec<ShelfRow>, StoreError> {
        // 시각이 같거나 읽은 적이 없으면 나중에 넣은 것이 앞이다. SQLite는 NULL을 가장 작게 본다.
        let order = match sort {
            LibrarySort::Recent => "last_opened_at DESC, added_at DESC, book.id DESC",
            LibrarySort::Title => "book.id",
            LibrarySort::Added => "added_at DESC, book.id DESC",
        };
        let mut statement = self.conn.prepare(&format!(
            "SELECT book.id, title, author, file_id, last_opened_at, byte, size, path,
                    work_id, work_order, encoding_override, unwrap_override,
                    finished_at IS NOT NULL, group_id
             FROM book
             LEFT JOIN reading_position ON reading_position.book_id = book.id
             LEFT JOIN book_path ON book_path.book_id = book.id
             WHERE removed_at IS NULL
             ORDER BY {order}, is_primary DESC, book_path.id DESC"
        ))?;
        let mut rows = statement.query([])?;
        let mut books: Vec<ShelfRow> = Vec::new();
        while let Some(row) = rows.next()? {
            let book = BookId(row.get(0)?);
            let path = row.get::<_, Option<String>>(7)?.map(PathBuf::from);
            // 경로가 여럿인 책은 줄이 잇달아 온다.
            if let Some(last) = books.last_mut().filter(|last| last.book == book) {
                last.paths.extend(path);
                continue;
            }
            books.push(ShelfRow {
                book,
                title: Redacted::new(row.get(1)?),
                author: row.get::<_, Option<String>>(2)?.map(Redacted::new),
                file_id: row.get(3)?,
                encoding: row.get(10)?,
                unwrap: row.get(11)?,
                last_opened_at: row.get(4)?,
                byte: row.get(5)?,
                finished: row.get(12)?,
                size: row.get(6)?,
                paths: path.into_iter().collect(),
                seat: row.get::<_, Option<i64>>(8)?.map(WorkId).zip(row.get(9)?),
                group: row.get::<_, Option<i64>>(13)?.map(GroupId),
            });
        }
        Ok(books)
    }

    /// 서재에 보이는 책 하나의 읽던 곳. 읽은 적이 없거나 어느 파일인지 모르면 `None`이다.
    ///
    /// 서재에 없는 책이면 [`StoreError::NoSuchBook`]이다.
    pub(crate) fn last_read(&self, book: BookId) -> Result<Option<LastRead>, StoreError> {
        let row = self
            .conn
            .query_row(
                "SELECT file_id, byte, encoding_override, unwrap_override
                 FROM book
                 LEFT JOIN reading_position ON reading_position.book_id = book.id
                 WHERE book.id = ?1 AND removed_at IS NULL",
                [book.0],
                |row| {
                    let place = row.get::<_, Option<Vec<u8>>>(0)?.zip(row.get(1)?);
                    Ok((place, row.get(2)?, row.get::<_, Option<bool>>(3)?))
                },
            )
            .optional()?;
        let (place, encoding, unwrap) = row.ok_or(StoreError::NoSuchBook)?;
        Ok(place.map(|(file_id, byte)| LastRead {
            file_id,
            byte,
            encoding,
            unwrap: unwrap.unwrap_or(true),
        }))
    }

    /// 제목과 작가를 고친다. 앞뒤 빈칸은 떼고, 빈 작가는 없는 것으로 둔다.
    ///
    /// # Errors
    ///
    /// - [`StoreError::InputTooLong`]: 제목이나 작가가 500자를 넘는다.
    /// - [`StoreError::EmptyTitle`], [`StoreError::NoSuchBook`]
    ///
    /// 오류면 아무것도 바꾸지 않는다.
    pub fn update_meta(
        &mut self,
        book: BookId,
        title: &str,
        author: Option<&str>,
    ) -> Result<(), StoreError> {
        let title = checked_title(title)?;
        let author = author.map(str::trim).filter(|author| !author.is_empty());
        if author.is_some_and(|author| author.chars().count() > MAX_CHARS) {
            return Err(StoreError::InputTooLong);
        }
        let changed = self.conn.execute(
            "UPDATE book SET title = ?2, author = ?3, title_source = 'user' WHERE id = ?1",
            params![book.0, title, author],
        )?;
        if changed == 0 {
            return Err(StoreError::NoSuchBook);
        }
        Ok(())
    }

    /// 책을 서재에서 뺀다. 원본 파일은 건드리지 않는다.
    ///
    /// `delete_history`면 경로, 읽던 위치, 북마크까지 지운다. 아니면 숨기기만 해서, 같은 파일을 다시
    /// 넣었을 때 읽던 곳에서 잇는다. 작품의 자리도 그대로 둔다.
    ///
    /// # Errors
    ///
    /// 없는 책이면 [`StoreError::NoSuchBook`]이다.
    pub fn remove(&mut self, book: BookId, delete_history: bool) -> Result<(), StoreError> {
        let tx = self.conn.transaction()?;
        if find_book(&tx, book)?.is_none() {
            return Err(StoreError::NoSuchBook);
        }
        if delete_history {
            // 외래 키가 아니라 직접 맞춘다.
            tx.execute(
                "UPDATE work SET last_book_id = NULL WHERE last_book_id = ?1",
                [book.0],
            )?;
            let work = work_of(&tx, book)?;
            delete_book(&tx, book)?;
            if let Some((work, _)) = work {
                works::dissolve_if_too_small(&tx, work)?;
            }
        } else {
            tx.execute(
                &format!("UPDATE book SET removed_at = {NOW} WHERE id = ?1"),
                [book.0],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// 사용자가 다시 찾은 파일을 책의 주 경로로 만든다. `aux`는 그 파일의 보조 해시다.
    ///
    /// 앞부분이 달라졌어도 사용자가 이 책의 파일이라고 고른 것이다. 보조 해시를 바꿔 두면 여는 흐름이
    /// 읽던 위치에서 열고, 전체 해시가 다르면 새 판으로 알린다(표 1의 1-2, 표 2의 F-4).
    ///
    /// 그 파일로 넣어 두기만 한 다른 책이 있으면 줄을 지우고 번호를 돌려준다.
    pub(crate) fn relocate(
        &mut self,
        book: BookId,
        path: &Path,
        aux: &Digest,
    ) -> Result<Option<BookId>, StoreError> {
        let text = path
            .to_str()
            .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidFilename))?;
        let key = path_key(text);
        let tx = self.conn.transaction()?;
        let row = find_book(&tx, book)?.ok_or(StoreError::NoSuchBook)?;
        let known = tx
            .query_row(
                "SELECT id, book_id FROM book_path WHERE path_key = ?1",
                [&key],
                |row| Ok((PathId(row.get(0)?), BookId(row.get(1)?))),
            )
            .optional()?;
        let mut absorbed = None;
        let file = match known {
            Some((file, owner)) if owner == book => file,
            Some((file, owner)) => {
                if take_file(&tx, file, owner, book)? {
                    absorbed = Some(owner);
                }
                file
            }
            None => {
                tx.execute(
                    "INSERT INTO book_path (book_id, path, path_key, is_primary)
                     VALUES (?1, ?2, ?3, 0)",
                    params![book.0, text, key],
                )?;
                PathId(tx.last_insert_rowid())
            }
        };
        make_primary(&tx, book, file)?;
        // 열어 본 기록이 없는 책은 처음 열 때 보조 해시를 적는다.
        if has_record(&tx, book, row.file_id.is_some())? {
            tx.execute(
                "UPDATE book SET aux_hash = ?2 WHERE id = ?1",
                params![book.0, aux.as_bytes()],
            )?;
        }
        tx.commit()?;
        Ok(absorbed)
    }
}

/// 앞뒤 빈칸을 뗀 제목.
pub(super) fn checked_title(title: &str) -> Result<&str, StoreError> {
    let title = title.trim();
    if title.is_empty() {
        return Err(StoreError::EmptyTitle);
    }
    if title.chars().count() > MAX_CHARS {
        return Err(StoreError::InputTooLong);
    }
    Ok(title)
}

/// 다른 책의 파일을 `book`으로 옮긴다. 파일만 넣어 둔 책은 줄을 지우고 `true`를 돌려준다.
///
/// 서재에 보이는 책이 읽던 파일이거나 작품에 든 파일이면 옮기지 않는다. 옮기면 그 책이 "파일 없음"이
/// 되거나 작품에서 한 권이 빠진다.
pub(super) fn take_file(
    tx: &Connection,
    file: PathId,
    owner: BookId,
    book: BookId,
) -> Result<bool, StoreError> {
    let (hidden, has_id): (bool, bool) = tx.query_row(
        "SELECT removed_at IS NOT NULL, file_id IS NOT NULL FROM book WHERE id = ?1",
        [owner.0],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let recorded = has_record(tx, owner, has_id)?;
    if !hidden && (recorded || work_of(tx, owner)?.is_some()) {
        return Err(StoreError::FileInLibrary);
    }
    move_file(tx, file, book)?;
    if recorded {
        promote_if_needed(tx, owner, &[])?;
    } else {
        let work = work_of(tx, owner)?;
        groups::hand_over(tx, groups::of_book(tx, owner)?, book)?;
        delete_book(tx, owner)?;
        if let Some((work, _)) = work {
            works::dissolve_if_too_small(tx, work)?;
        }
    }
    Ok(!recorded)
}

/// 열어 본 기록(docs/architecture.md 5.2절).
pub(super) fn has_record(tx: &Connection, book: BookId, has_id: bool) -> Result<bool, StoreError> {
    Ok(has_id || find_position(tx, book)?.is_some())
}
