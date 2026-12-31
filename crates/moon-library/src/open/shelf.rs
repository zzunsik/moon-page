//! 서재 목록과 "파일 다시 찾기"(LIB-01~03, LIB-08).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use moon_text::ident::aux_hash;

use super::works::{HiddenWork, WorkItem, gather};
use super::{Databases, OpenError, Reader, Start};
use crate::intake::MovedFolder;
use crate::intake::moved_folder::{joins, same_drive, still_moved};
use crate::nfc::nfc;
use crate::redact::Redacted;
use crate::store::{BookId, FolderMove, GroupId, LastRead, LibrarySort, SameFiles, ShelfRow};

/// 서재 화면이 보이는 것.
#[derive(Debug)]
pub struct LibraryView {
    /// 마지막으로 읽은 책. 읽은 책이 없으면 `None`이다.
    pub last_read: Option<ContinueCard>,
    /// 부탁한 순서다. 작품은 한 칸이다. 묶음에 든 것도 모두 있다.
    pub items: Vec<LibraryItem>,
    /// 묶음. 이름 순이고 빈 것도 있다.
    pub groups: Vec<ShelfGroup>,
}

/// 서재에서 책을 나눠 보는 묶음(LIB-13). 든 것은 [`LibraryItem::group`]이 가리킨다.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShelfGroup {
    pub group: GroupId,
    pub title: Redacted<String>,
    /// 바로 위 폴더의 묶음.
    pub parent: Option<GroupId>,
    /// 폴더를 추가해 생긴 묶음이다. 이름은 폴더를 따르고 직접 고치지 못한다.
    pub folder: bool,
}

/// 이어 읽기 카드.
#[derive(Debug, Clone, PartialEq)]
pub struct ContinueCard {
    pub item: LibraryItem,
    /// 읽던 장의 제목. 색인이 없으면 `None`이다.
    pub chapter: Option<Redacted<String>>,
}

/// 서재의 한 칸. 책 하나이거나, 작품에서 이어 읽을 책이다.
#[derive(Debug, Clone, PartialEq)]
pub struct LibraryItem {
    pub book: BookId,
    pub title: Redacted<String>,
    pub author: Option<Redacted<String>>,
    /// 다 읽은 적이 있으면 1이다. 아니면 파일 크기에 견준 읽던 위치고 1보다 작다. 위치가 없거나 크기를
    /// 모르면 `None`이다.
    pub progress: Option<f64>,
    /// 유닉스 밀리초. 읽은 적이 없으면 `None`이다.
    pub last_opened_at: Option<i64>,
    /// 파일이 하나도 없다. 권한이 없거나 잠긴 파일은 있는 것으로 본다.
    pub missing: bool,
    /// 이 책이 든 작품. 작품에 들지 않은 책이면 `None`이다.
    pub work: Option<WorkItem>,
    /// 다른 책을 모두 빼서 이 책만 보이는 작품. 이때 `work`는 `None`이다.
    pub hidden_work: Option<HiddenWork>,
    /// 든 묶음. 작품이면 작품이 든 묶음이고, 작품의 파일 하나하나에는 없다.
    pub group: Option<GroupId>,
    /// 파일이 있는 폴더의 묶음. 그 묶음에 들어 있지 않을 때만 있다. 묶음에서 뺀 책을 되돌릴 곳이다.
    pub folder_group: Option<GroupId>,
}

impl<D: Databases> Reader<D> {
    /// 서재의 책을 `sort` 순서로 돌려준다.
    ///
    /// # Errors
    ///
    /// 저장소를 읽지 못하면 오류다.
    pub fn library(&self, sort: LibrarySort) -> Result<LibraryView, OpenError<D::Error>> {
        let (rows, works, groups, homes) = self.with_store(|store| {
            Ok((
                store.shelf(sort)?,
                store.works()?,
                store.groups()?,
                store.homes()?,
            ))
        })?;
        // 파일은 저장소를 놓은 뒤에 본다. 네트워크 드라이브는 오래 걸릴 수 있다.
        let mut entries = gather(rows, works);
        for entry in &mut entries {
            entry.item.folder_group = homes
                .of(entry.item.book, entry.work)
                .filter(|home| entry.item.group != Some(*home));
        }
        if sort == LibrarySort::Title {
            entries.sort_by_cached_key(|entry| by_title(entry.item.shown_title()));
        }
        let mut groups: Vec<ShelfGroup> = groups
            .into_iter()
            .map(|row| ShelfGroup {
                group: row.group,
                title: row.title,
                parent: row.parent,
                folder: row.folder,
            })
            .collect();
        groups.sort_by_cached_key(|group| by_title(&group.title));
        let last = entries
            .iter()
            .filter(|entry| entry.last_opened_at.is_some())
            .max_by_key(|entry| entry.last_opened_at);
        let last_read = last.map(|entry| ContinueCard {
            item: entry.item.clone(),
            chapter: self.chapter(entry.reading.as_ref()),
        });
        let items = entries.into_iter().map(|entry| entry.item).collect();
        Ok(LibraryView {
            last_read,
            items,
            groups,
        })
    }

    /// 서재에 있는 책 하나의 읽던 장. 읽은 적이 없거나 색인이 없으면 `None`이다.
    ///
    /// 서재에서 고른 책에만 묻는다. 목록에 넣으면 책마다 색인을 읽어야 한다.
    ///
    /// # Errors
    ///
    /// 서재에 없는 책이거나 저장소를 읽지 못하면 오류다.
    pub fn book_chapter(
        &self,
        book: BookId,
    ) -> Result<Option<Redacted<String>>, OpenError<D::Error>> {
        let reading = self.with_store(|store| store.last_read(book))?;
        Ok(self.chapter(reading.as_ref()))
    }

    /// 읽던 장의 제목. 색인을 읽지 못하면 보이지 않을 뿐이다.
    fn chapter(&self, reading: Option<&LastRead>) -> Option<Redacted<String>> {
        let last = reading?;
        let encoding = last.encoding.as_deref();
        let chapter = self
            .dbs
            .with_cache(|cache| cache.chapter_at(&last.file_id, last.byte, encoding, last.unwrap));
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

    /// 바뀐 폴더의 새 자리를 서재에 적고, 적은 폴더의 묶음을 돌려준다. `true`면 [유지]다.
    ///
    /// 적기 직전에 다시 견준다. 그사이 폴더가 또 바뀌었거나 묶음을 푼 것은 빼고 적는다. 읽고 있는 책도
    /// 새 자리에서 이어 읽는다.
    ///
    /// # Errors
    ///
    /// 저장소에 쓰지 못하면 오류고, 아무 줄도 바꾸지 않는다.
    pub fn move_folders(
        &self,
        answers: &[(MovedFolder, bool)],
    ) -> Result<Vec<GroupId>, OpenError<D::Error>> {
        let (folders, files) =
            self.with_store(|store| Ok((store.folders()?, store.shelf_files()?)))?;
        let mut moves = Vec::new();
        let mut same = SameFiles::new();
        for (moved, keep) in answers {
            let (from, to) = (moved.from.expose(), moved.to.expose());
            let joins = joins(&self.dbs, from, to).map_err(OpenError::Store)?;
            if still_moved(moved, &folders, &files, &joins, same_drive) {
                same.extend(joins.same);
                moves.push(FolderMove {
                    group: moved.group,
                    from,
                    to,
                    keep: *keep,
                });
            }
        }
        if moves.is_empty() {
            return Ok(Vec::new());
        }
        self.with_store(|store| {
            let rows = store.move_folders(&moves, &same)?;
            self.sessions().follow_folders(&rows);
            Ok(rows.groups)
        })
    }
}

impl LibraryItem {
    /// 서재의 칸에 보이는 제목.
    fn shown_title(&self) -> &Redacted<String> {
        self.work.as_ref().map_or(&self.title, |work| &work.title)
    }
}

/// 제목 순으로 놓을 때 견주는 값.
fn by_title(title: &Redacted<String>) -> String {
    nfc(title.expose()).to_ascii_lowercase()
}

/// 다 읽지 않은 책과 작품의 진행률. 위치가 끝에 가까워도 1이 되지 않는다.
pub(super) fn unfinished(read: u64, size: u64) -> f64 {
    #[allow(clippy::cast_precision_loss)]
    let progress = read as f64 / size as f64;
    progress.min(0.99)
}

/// 책 하나의 칸과, 확인한 파일의 크기.
pub(super) fn item_of(row: ShelfRow) -> (LibraryItem, Option<u64>) {
    let found = first_found(&row.paths);
    let size = row.size.or(found.flatten()).filter(|size| *size > 0);
    let progress = if row.finished {
        Some(1.0)
    } else {
        row.byte
            .zip(size)
            .map(|(byte, size)| unfinished(byte, size))
    };
    let item = LibraryItem {
        book: row.book,
        title: row.title,
        author: row.author,
        progress,
        last_opened_at: row.last_opened_at,
        missing: found.is_none(),
        work: None,
        hidden_work: None,
        group: row.group,
        folder_group: None,
    };
    (item, size)
}

/// 있는 첫 파일과 그 크기. 주 경로의 파일이 없으면 있는 대체 경로로 연다.
pub(super) fn first_found(paths: &[PathBuf]) -> Option<Option<u64>> {
    paths.iter().find_map(|path| match fs::metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        metadata => Some(metadata.ok().map(|metadata| metadata.len())),
    })
}
