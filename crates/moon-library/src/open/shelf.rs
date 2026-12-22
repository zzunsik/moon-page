//! 서재 목록과 "파일 다시 찾기"(LIB-01~03, LIB-08).

use std::fs;
use std::io;
use std::path::Path;

use super::{Databases, OpenError, Reader, Start};
use moon_text::ident::aux_hash;

use crate::redact::Redacted;
use crate::store::{BookId, LibrarySort, ShelfRow};

/// 서재 화면이 보이는 것.
#[derive(Debug)]
pub struct LibraryView {
    /// 마지막으로 읽은 책. 읽은 책이 없으면 `None`이다.
    pub last_read: Option<ContinueCard>,
    pub items: Vec<LibraryItem>,
}

/// 이어 읽기 카드.
#[derive(Debug, Clone, PartialEq)]
pub struct ContinueCard {
    pub item: LibraryItem,
    /// 읽던 장의 제목. 색인이 없으면 `None`이다.
    pub chapter: Option<Redacted<String>>,
}

/// 서재의 책 하나.
#[derive(Debug, Clone, PartialEq)]
pub struct LibraryItem {
    pub book: BookId,
    pub title: Redacted<String>,
    pub author: Option<Redacted<String>>,
    /// 파일 크기에 견준 읽던 위치. 0~1이다. 위치가 없거나 크기를 모르면 `None`이다.
    pub progress: Option<f64>,
    /// 유닉스 밀리초. 읽은 적이 없으면 `None`이다.
    pub last_opened_at: Option<i64>,
    /// 파일이 하나도 없다. 권한이 없거나 잠긴 파일은 있는 것으로 본다.
    pub missing: bool,
}

impl<D: Databases> Reader<D> {
    /// 서재의 책을 `sort` 순서로 돌려준다.
    ///
    /// # Errors
    ///
    /// 저장소를 읽지 못하면 오류다.
    pub fn library(&self, sort: LibrarySort) -> Result<LibraryView, OpenError<D::Error>> {
        let rows = self.with_store(|store| store.shelf(sort))?;
        let last = rows
            .iter()
            .filter(|row| row.last_opened_at.is_some())
            .max_by_key(|row| row.last_opened_at);
        let last = last.map(|row| (row.book, self.chapter(row)));
        // 파일은 저장소를 놓은 뒤에 본다. 네트워크 드라이브는 오래 걸릴 수 있다.
        let items: Vec<LibraryItem> = rows.into_iter().map(LibraryItem::from).collect();
        let last_read = last.and_then(|(book, chapter)| {
            let item = items.iter().find(|item| item.book == book)?.clone();
            Some(ContinueCard { item, chapter })
        });
        Ok(LibraryView { last_read, items })
    }

    /// 읽던 장의 제목. 색인을 읽지 못하면 보이지 않을 뿐이다.
    fn chapter(&self, row: &ShelfRow) -> Option<Redacted<String>> {
        let (file_id, byte) = (row.file_id.as_deref()?, row.byte?);
        let chapter = self.dbs.with_cache(|cache| cache.chapter_at(file_id, byte));
        chapter.ok().flatten().map(Redacted::new)
    }

    /// 사용자가 고른 `path`를 책의 파일로 잇는다. 책은 다음에 읽던 위치에서 열린다.
    ///
    /// # Errors
    ///
    /// 읽을 수 없거나 텍스트가 아닌 파일, 서재에 있는 다른 책의 파일이면 오류고, 아무 줄도 바꾸지 않는다.
    pub fn relocate(&self, book: BookId, path: &Path) -> Result<(), OpenError<D::Error>> {
        let start = Start::read(path)?;
        let aux = aux_hash(&start.head);
        self.with_store(|store| {
            if let Some(absorbed) = store.relocate(book, path, &aux)? {
                // 화면이 아직 옛 번호를 들고 있을 수 있다.
                self.sessions().replaced.insert(absorbed, book);
            }
            Ok(())
        })
    }
}

impl From<ShelfRow> for LibraryItem {
    fn from(row: ShelfRow) -> Self {
        // 주 경로의 파일이 없으면 있는 대체 경로로 연다.
        let found = row.paths.iter().find_map(|path| match fs::metadata(path) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            metadata => Some(metadata.ok().map(|metadata| metadata.len())),
        });
        let size = row.size.or(found.flatten()).filter(|size| *size > 0);
        #[allow(clippy::cast_precision_loss)]
        let progress = row
            .byte
            .zip(size)
            .map(|(byte, size)| (byte as f64 / size as f64).min(1.0));
        Self {
            book: row.book,
            title: row.title,
            author: row.author,
            progress,
            last_opened_at: row.last_opened_at,
            missing: found.is_none(),
        }
    }
}
