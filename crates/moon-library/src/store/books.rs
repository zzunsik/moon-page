//! 책, 경로, 작품, 위치 줄. 열기 흐름이 바꾸는 것을 한 트랜잭션으로 바꾼다.
//!
//! 갈래의 번호(1-1, F-1 등)는 `docs/architecture.md` 5.2절 표 1·2의 줄이다.

use std::fs::{self, Metadata};
use std::io;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use moon_text::ident::Digest;
use rusqlite::{Connection, OptionalExtension, Row, params};

use super::path_key::path_key;
use super::{Store, StoreError};
use crate::file_name;
use crate::redact::Redacted;

mod bookmarks;
mod folders;
mod groups;
mod moved;
mod overrides;
mod shelf;
mod works;

pub use bookmarks::{Bookmark, BookmarkId};
pub(crate) use folders::{key_of as folder_key, name_of as folder_name};
pub(crate) use moved::{FolderMove, FolderRow, MovedRows, Overlap, SameFiles, ShelfFile, relative};
pub(crate) use overrides::Overrides;
pub(crate) use shelf::{LastRead, ShelfRow};
pub(crate) use works::WorkRow;

/// `book.id`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct BookId(pub i64);

/// `work.id`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct WorkId(pub i64);

/// `shelf_group.id`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct GroupId(pub i64);

/// `book_path.id`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct PathId(pub i64);

/// 지금 시각(유닉스 밀리초).
const NOW: &str = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";

/// 캐시 키에서 경로를 뺀 부분. 둘 다 같으면 파일이 그대로라고 본다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stamp {
    pub size: i64,
    pub mtime_ns: i64,
}

impl Stamp {
    /// 열린 파일이나 경로의 정보에서 만든다.
    ///
    /// # Errors
    ///
    /// 파일 시스템이 수정 시각을 알려 주지 않으면 오류다.
    pub fn of(metadata: &Metadata) -> io::Result<Self> {
        let nanos = match metadata.modified()?.duration_since(UNIX_EPOCH) {
            Ok(after) => i128::try_from(after.as_nanos()).unwrap_or(i128::MAX),
            Err(before) => -i128::try_from(before.duration().as_nanos()).unwrap_or(i128::MAX),
        };
        Ok(Self {
            size: i64::try_from(metadata.len()).map_err(io::Error::other)?,
            // i64 나노초는 2262년까지다. 넘으면 끝 값으로 두고 크기로만 견준다.
            mtime_ns: i64::try_from(nanos).unwrap_or(i64::MAX),
        })
    }

    /// 지금 `path`에 있는 파일의 값.
    ///
    /// # Errors
    ///
    /// 파일의 정보를 읽지 못하면 오류다.
    pub fn read(path: &Path) -> io::Result<Self> {
        Self::of(&fs::metadata(path)?)
    }
}

/// 책의 경로 하나.
pub(crate) struct BookFile {
    pub id: PathId,
    pub path: PathBuf,
}

/// 읽던 위치.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Position {
    /// 원본 바이트.
    pub byte: u64,
    /// 그 자리부터 40자쯤의 글. 새 판에서 위치를 바로잡는 데 쓴다(`docs/architecture.md` 4.4절).
    pub anchor: Redacted<String>,
}

/// 어느 책인지 물을 때 보일 후보.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate {
    pub book: BookId,
    pub title: Redacted<String>,
    pub author: Option<Redacted<String>>,
    /// 주 경로의 파일 이름. 경로를 모두 잃은 책이면 `None`이다.
    pub file_name: Option<Redacted<String>>,
    /// 읽던 위치.
    pub byte: Option<u64>,
    /// 주 경로의 파일 크기. 아직 확인하지 않은 경로면 `None`이다.
    pub size: Option<u64>,
    /// 유닉스 밀리초.
    pub last_opened_at: Option<i64>,
    /// 다 읽은 적이 있다.
    pub finished: bool,
}

/// 같은 파일이 이미 다른 작품에 있어 작품에서 한 권이 빠졌다. 화면이 사용자에게 알린다.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LeftWork {
    /// 한 권이 빠진 작품.
    pub work: WorkId,
    pub work_title: Redacted<String>,
    /// 빠진 책의 제목.
    pub title: Redacted<String>,
    /// 남은 책과 그 책이 든 작품.
    pub book: BookId,
    pub kept_in: WorkId,
    pub kept_in_title: Redacted<String>,
}

/// 연 책(O)의 파일(P)에서 알아낸 것.
pub(crate) struct Opening<'a> {
    pub book: BookId,
    pub file: PathId,
    pub stamp: Stamp,
    pub aux: &'a Digest,
    /// 본문의 첫 글자. 위치 줄이 없는 책은 여기서 연다.
    pub start: &'a Position,
    /// 파일이 없는 것을 확인한 경로.
    pub missing: &'a [PathId],
}

/// 후보가 여럿일 때 고른 것.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pick {
    Book(BookId),
    /// "새 책". 열어 본 기록이 없는 책이면 그 책 자신이다.
    New,
}

/// 세션의 책을 정한 결과.
pub(crate) enum Settled {
    Seat(Box<Seat>),
    /// 후보가 여럿이다. 아무 줄도 바꾸지 않았다.
    Choose(Vec<Candidate>),
    /// 그사이 연 책이 없어졌거나 파일이 다른 책으로 갔다.
    Moved,
    /// 고른 책이 후보가 아니다.
    NotCandidate,
}

/// 세션의 책(S).
pub(crate) struct Seat {
    pub book: BookId,
    pub title: Redacted<String>,
    pub position: Position,
    pub overrides: Overrides,
    /// 캐시 키가 확인된 파일이면 그 파일 ID. `None`이면 전체 해시로 확인해야 한다.
    pub verified: Option<Vec<u8>>,
    pub before: Before,
    /// 연 책의 줄을 지웠다.
    pub deleted_opened: bool,
    pub left_work: Option<LeftWork>,
}

/// 열기 전의 S. 다른 책의 파일이었던 것이 밝혀지면(F-2) 이 값으로 되돌린다.
#[derive(Clone)]
pub(crate) struct Before {
    position: Option<PositionRow>,
    primary: Option<PathId>,
    last_opened_at: Option<i64>,
    removed_at: Option<i64>,
    finished: bool,
    work_last_book: Option<i64>,
    /// 책의 묶음 칸. 작품에 든 책이면 비어 있다.
    group: groups::Placement,
    /// 지운 O의 묶음과, S가 그것을 이었는지.
    lost_group: Option<(groups::Placement, bool)>,
    /// 지운 O가 있던 작품의 자리. 진짜 책이 밝혀지면 그 책에 넘긴다.
    seat: Option<OpenedSeat>,
    /// 열어 본 기록이 있는 책을 골랐다. 다른 책의 파일이었어도 합쳐서 지우지 않는다.
    chosen_with_record: bool,
    /// 연 뒤에 읽은 곳. 아직 쓰지 않았고, 합칠 책에 위치가 없으면 이것을 적는다.
    pub read_to: Option<Position>,
}

/// 전에 읽던 책을 언제까지 읽었는지. 여는 순간 덮이기 전의 값이다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LastVisit {
    /// 책에서 떠난 때. 갑자기 꺼졌으면 마지막으로 넘긴 때다. 유닉스 밀리초.
    pub left_at: i64,
    /// 다 읽은 적이 있다.
    pub finished: bool,
}

impl Before {
    /// 마지막으로 연 때. 유닉스 밀리초고, 연 적이 없으면 `None`이다.
    pub fn last_opened_at(&self) -> Option<i64> {
        self.last_opened_at
    }

    /// 읽은 적이 없는 책이면 `None`이다.
    pub fn last_visit(&self) -> Option<LastVisit> {
        let opened_at = self.last_opened_at?;
        let position = self.position.as_ref()?;
        Some(LastVisit {
            left_at: position.updated_at.max(opened_at),
            finished: self.finished,
        })
    }
}

/// 열면서 지운 O가 있던 작품의 자리.
#[derive(Clone)]
struct OpenedSeat {
    work: WorkId,
    work_title: String,
    created_at: i64,
    order: i64,
    /// O의 제목.
    title: Redacted<String>,
    /// O를 열기 전에 이 작품에서 마지막으로 읽은 책.
    last_book: Option<i64>,
    /// S가 작품에 없어 이 자리를 이었다.
    taken: bool,
    /// O가 빠지며 작품이 풀렸을 때 혼자 남은 책과 그 차례.
    rest: Option<(BookId, i64)>,
}

#[derive(Clone)]
struct PositionRow {
    position: Position,
    updated_at: i64,
}

/// 전체 해시가 끝난 세션.
pub(crate) struct Hashed<'a> {
    /// `file`의 주인. 경로가 서재에서 빠졌으면 세션의 책이다.
    pub book: BookId,
    pub file: PathId,
    pub stamp: Stamp,
    pub full: &'a Digest,
    pub aux: &'a Digest,
    pub before: Option<&'a Before>,
    /// 파일이 없는 것을 확인한 경로.
    pub missing: &'a [PathId],
}

/// 전체 해시로 알아낸 것(표 2).
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Identified {
    /// F-3, F-5
    Same,
    /// F-4
    NewEdition,
    /// F-1, F-2. 세션의 책이 `into`로 바뀐다.
    Merged {
        into: BookId,
        /// `into`의 읽던 위치.
        saved_byte: u64,
        /// S의 줄을 지웠다(F-1).
        deleted: bool,
        left_work: Option<LeftWork>,
    },
    /// 그사이 책이 서재에서 없어졌다. 아무것도 바꾸지 않았다.
    Gone,
}

impl Store {
    /// 파일을 서재에 넣고 그 책과 새로 넣었는지를 돌려준다. 해시는 처음 열 때 한다.
    ///
    /// 같은 경로가 이미 있으면 책을 늘리지 않는다. 서재에서 뺀 책이었으면 다시 보이고,
    /// 새로 넣은 것으로 친다.
    pub(crate) fn add_file(
        &mut self,
        path: &str,
        stamp: Stamp,
    ) -> Result<(BookId, bool), StoreError> {
        let tx = self.conn.transaction()?;
        let added = add_file(&tx, path, stamp)?;
        tx.commit()?;
        Ok(added)
    }

    /// 폴더에서 찾은 파일을 차례로 넣고, 파일마다 그 책과 새로 넣었는지를 돌려준다.
    ///
    /// 새로 넣을 책이 `room`권을 넘으면 그 파일부터 넣지 않는다. 결과가 `files`보다 짧으면 넘은 것이다.
    /// [`Store::add_file`]과 달리 주 경로를 바꾸지 않는다. 사용자가 그 파일을 고른 것이 아니다.
    pub(crate) fn add_folder_files(
        &mut self,
        files: &[(String, Stamp)],
        mut room: usize,
    ) -> Result<Vec<(BookId, bool)>, StoreError> {
        let tx = self.conn.transaction()?;
        let mut books = Vec::with_capacity(files.len());
        for (path, stamp) in files {
            let key = path_key(path);
            let known = known_file(&tx, &key)?;
            let is_new = known.as_ref().is_none_or(|known| known.hidden);
            if is_new {
                let Some(left) = room.checked_sub(1) else {
                    break;
                };
                room = left;
            }
            let book = match known {
                Some(known) => show(&tx, &known)?,
                None => insert_book(&tx, path, &key, *stamp)?,
            };
            books.push((book, is_new));
        }
        tx.commit()?;
        Ok(books)
    }

    pub(crate) fn has_book(&self, book: BookId) -> Result<bool, StoreError> {
        Ok(find_book(&self.conn, book)?.is_some())
    }

    /// 책의 경로. 주 경로가 먼저고 나머지는 나중에 넣은 것부터다.
    pub(crate) fn book_files(&self, book: BookId) -> Result<Vec<BookFile>, StoreError> {
        files_of(&self.conn, book)
    }

    /// 파일 ID가 `full`인 책의 경로.
    pub(crate) fn files_with_id(&self, full: &Digest) -> Result<Vec<BookFile>, StoreError> {
        match book_with_file_id(&self.conn, full)? {
            Some(book) => files_of(&self.conn, book),
            None => Ok(Vec::new()),
        }
    }

    /// 경로의 주인. 서재에서 빠진 경로면 `None`이다.
    pub(crate) fn owner(&self, file: PathId) -> Result<Option<BookId>, StoreError> {
        Ok(find_file(&self.conn, file)?.map(|(owner, _)| owner))
    }

    /// 표 1을 미리 해 보고 되돌린다. 줄을 바꾸기 전에 어디를 읽을지 알려는 것이다.
    pub(crate) fn preview(
        &mut self,
        opening: &Opening<'_>,
        pick: Option<Pick>,
    ) -> Result<Settled, StoreError> {
        // 커밋하지 않고 버리면 되돌아간다.
        let tx = self.conn.transaction()?;
        settle(&tx, opening, pick)
    }

    /// 표 1. 세션의 책을 정하고 `Ready`를 돌려줄 수 있게 줄을 맞춘다.
    ///
    /// 그사이 읽을 곳이 `previewed`와 달라졌으면 아무 줄도 바꾸지 않고 `None`이다.
    pub(crate) fn settle(
        &mut self,
        opening: &Opening<'_>,
        pick: Option<Pick>,
        previewed: &Seat,
    ) -> Result<Option<Settled>, StoreError> {
        let tx = self.conn.transaction()?;
        let settled = settle(&tx, opening, pick)?;
        if let Settled::Seat(seat) = &settled
            && (&seat.position, &seat.verified, seat.overrides)
                != (
                    &previewed.position,
                    &previewed.verified,
                    previewed.overrides,
                )
        {
            return Ok(None);
        }
        tx.commit()?;
        Ok(Some(settled))
    }

    /// 읽던 위치를 적는다. 그사이 서재에서 없어진 책이면 아무것도 하지 않는다.
    pub(crate) fn save_position(
        &self,
        book: BookId,
        position: &Position,
    ) -> Result<(), StoreError> {
        if self.has_book(book)? {
            write_position(&self.conn, book, position, None)?;
        }
        Ok(())
    }

    /// 책에서 떠난 때를 적는다. 한 쪽을 오래 보다 닫으면 위치를 적은 때보다 한참 뒤다.
    pub(crate) fn leave(&self, book: BookId) -> Result<(), StoreError> {
        self.conn.execute(
            &format!("UPDATE reading_position SET updated_at = {NOW} WHERE book_id = ?1"),
            [book.0],
        )?;
        Ok(())
    }

    /// 다 읽은 것으로 적는다. 처음 다 읽은 때를 남긴다. 그사이 서재에서 없어진 책이면 아무것도 하지 않는다.
    pub(crate) fn finish(&self, book: BookId) -> Result<(), StoreError> {
        self.conn.execute(
            &format!("UPDATE book SET finished_at = {NOW} WHERE id = ?1 AND finished_at IS NULL"),
            [book.0],
        )?;
        Ok(())
    }

    /// 표 2. 전체 해시로 책을 확인하고 합치거나 파일 ID를 적는다.
    ///
    /// `chosen`은 세션에서 고르고 아직 쓰지 않은 것이다. 파일의 주인으로 밝혀진 책에 쓴다.
    pub(crate) fn identify(
        &mut self,
        hashed: &Hashed<'_>,
        chosen: Overrides,
    ) -> Result<Identified, StoreError> {
        let tx = self.conn.transaction()?;
        let identified = identify(&tx, hashed)?;
        let owner = match &identified {
            Identified::Merged { into, .. } => Some(*into),
            Identified::Same | Identified::NewEdition => Some(hashed.book),
            Identified::Gone => None,
        };
        if let Some(owner) = owner {
            overrides::write(&tx, owner, chosen)?;
        }
        tx.commit()?;
        Ok(identified)
    }
}

fn add_file(tx: &Connection, path: &str, stamp: Stamp) -> Result<(BookId, bool), StoreError> {
    let key = path_key(path);
    let Some(known) = known_file(tx, &key)? else {
        return Ok((insert_book(tx, path, &key, stamp)?, true));
    };
    // 대체 경로를 골랐어도 고른 파일이 열리게 한다. 캐시 키는 여는 쪽이 견주므로 두어야 한다.
    make_primary(tx, known.book, known.file)?;
    Ok((show(tx, &known)?, known.hidden))
}

/// 이미 서재에 있는 경로.
struct KnownFile {
    file: PathId,
    book: BookId,
    /// 서재에서 뺀 책이다.
    hidden: bool,
}

fn known_file(tx: &Connection, key: &str) -> Result<Option<KnownFile>, StoreError> {
    let known = tx.query_row(
        "SELECT book_path.id, book_id, removed_at IS NOT NULL
         FROM book_path JOIN book ON book.id = book_id WHERE path_key = ?1",
        [key],
        |row| {
            Ok(KnownFile {
                file: PathId(row.get(0)?),
                book: BookId(row.get(1)?),
                hidden: row.get(2)?,
            })
        },
    );
    Ok(known.optional()?)
}

/// 서재에서 뺀 책이면 다시 보인다.
fn show(tx: &Connection, known: &KnownFile) -> Result<BookId, StoreError> {
    if known.hidden {
        tx.execute(
            "UPDATE book SET removed_at = NULL WHERE id = ?1",
            [known.book.0],
        )?;
    }
    Ok(known.book)
}

fn insert_book(tx: &Connection, path: &str, key: &str, stamp: Stamp) -> Result<BookId, StoreError> {
    let (title, author) = file_name::title_and_author(Path::new(path));
    tx.execute(
        &format!(
            "INSERT INTO book (title, author, title_source, added_at)
             VALUES (?1, ?2, 'file_name', {NOW})"
        ),
        params![title, author],
    )?;
    let book = BookId(tx.last_insert_rowid());
    tx.execute(
        "INSERT INTO book_path (book_id, path, path_key, size, mtime_ns, is_primary)
         VALUES (?1, ?2, ?3, ?4, ?5, 1)",
        params![book.0, path, key, stamp.size, stamp.mtime_ns],
    )?;
    Ok(book)
}

pub(super) fn settle(
    tx: &Connection,
    opening: &Opening<'_>,
    pick: Option<Pick>,
) -> Result<Settled, StoreError> {
    let opened = opening.book;
    let (Some(row), Some((owner, known))) = (find_book(tx, opened)?, find_file(tx, opening.file)?)
    else {
        return Ok(Settled::Moved);
    };
    if owner != opened {
        return Ok(Settled::Moved);
    }
    // 열어 본 기록
    let has_record = row.file_id.is_some() || find_position(tx, opened)?.is_some();
    let unchanged = has_record && known == Some(opening.stamp);

    let target = if pick.is_none() && unchanged {
        Some(opened)
    } else {
        let mut candidates = candidates(tx, opening.aux)?;
        if !has_record {
            candidates.retain(|candidate| candidate.book != opened);
        }
        match pick {
            Some(Pick::Book(book)) => {
                if !candidates.iter().any(|candidate| candidate.book == book) {
                    return Ok(Settled::NotCandidate);
                }
                Some(book)
            }
            Some(Pick::New) => None,
            None if candidates.len() > 1 => return Ok(Settled::Choose(candidates)),
            None => candidates.first().map(|candidate| candidate.book),
        }
    };
    let book = match target {
        Some(book) => book,
        None if has_record => {
            let new = insert_new_book(tx, opening, &row)?;
            // 같은 자리의 파일이라 묶음도 같다.
            groups::shown_in(tx, opened)?.give_to_book(tx, new)?;
            new
        }
        None => {
            // 2-1, 2-4
            tx.execute(
                "UPDATE book SET aux_hash = ?2 WHERE id = ?1",
                params![opened.0, opening.aux.as_bytes()],
            )?;
            opened
        }
    };
    let chosen = pick.is_some() || book != opened;
    let settled = seat(tx, opening, book, has_record, unchanged, chosen)?;
    if target.is_none() {
        // 이 책의 기록은 이 파일에서 시작한다. 캐시 키를 적어 두면 전체 해시가 끝나기 전에 닫아도
        // 다음에 묻지 않고 자기 파일로 연다. 물었다가 자신을 고르면 파일을 잃고 빈 카드로 남는다(F-2).
        write_stamp(tx, opening.file, opening.stamp)?;
    }
    Ok(settled)
}

/// 정해진 S로 경로를 옮기고 S를 읽을 수 있게 만든다.
fn seat(
    tx: &Connection,
    opening: &Opening<'_>,
    book: BookId,
    has_record: bool,
    unchanged: bool,
    chosen: bool,
) -> Result<Settled, StoreError> {
    let opened = opening.book;
    let mut before = snapshot(tx, book)?;
    before.chosen_with_record = chosen && before.position.is_some();
    let mut left_work = None;
    let deleted_opened = book != opened && !has_record;
    if book != opened {
        move_file(tx, opening.file, book)?;
        if deleted_opened {
            let had_work = work_of(tx, book)?.is_some();
            let mut lost = opened_seat(tx, opened)?;
            let group = groups::of_book(tx, opened)?;
            before.lost_group = Some((group, groups::hand_over(tx, group, book)?));
            left_work = hand_over_work(tx, opened, book)?;
            if let Some(lost) = &mut lost {
                lost.taken = !had_work;
                if works::exists(tx, lost.work)? {
                    lost.rest = None;
                }
            }
            before.seat = lost;
            delete_book(tx, opened)?;
        } else {
            promote_if_needed(tx, opened, opening.missing)?;
        }
    }
    make_primary(tx, book, opening.file)?;

    let position = match &before.position {
        Some(row) => row.position.clone(),
        None => {
            write_position(tx, book, opening.start, None)?;
            opening.start.clone()
        }
    };
    tx.execute(
        &format!("UPDATE book SET last_opened_at = {NOW}, removed_at = NULL WHERE id = ?1"),
        [book.0],
    )?;
    tx.execute(
        "UPDATE work SET last_book_id = ?1 WHERE id = (SELECT work_id FROM book WHERE id = ?1)",
        [book.0],
    )?;
    let row = find_book(tx, book)?.ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    Ok(Settled::Seat(Box::new(Seat {
        book,
        title: row.title,
        position,
        overrides: overrides::read(tx, book)?,
        verified: row.file_id.filter(|_| book == opened && unchanged),
        before,
        deleted_opened,
        left_work,
    })))
}

pub(super) fn identify(tx: &Connection, hashed: &Hashed<'_>) -> Result<Identified, StoreError> {
    let book = hashed.book;
    let full = hashed.full.as_bytes();
    let Some(row) = find_book(tx, book)? else {
        return Ok(Identified::Gone);
    };
    if find_file(tx, hashed.file)?.is_none() {
        // 다른 세션이 새 판을 확인하며 이 경로를 뺐다(F-4). 적을 줄이 없어 알리기만 한다.
        return Ok(match row.file_id {
            Some(known) if known != full => Identified::NewEdition,
            _ => Identified::Same,
        });
    }
    // `file_id`는 겹칠 수 없으므로 쓰기 전에 다른 책부터 본다.
    if let Some(other) = book_with_file_id(tx, hashed.full)?.filter(|other| *other != book) {
        // 열기 전의 값을 모르면 지우지 않는 쪽을 고른다.
        let keep = hashed.before.is_none_or(|before| before.chosen_with_record);
        return if row.file_id.is_some() || keep {
            return_file(tx, hashed, other)
        } else {
            merge(tx, hashed, other)
        };
    }

    let identified = match row.file_id {
        Some(known) if known == full => {
            // F-3
            delete_missing(tx, book, hashed)?;
            Identified::Same
        }
        Some(_) => {
            // F-4. 옛 판이 남은 경로가 새 파일 ID 아래 남지 않게 한다.
            tx.execute(
                "DELETE FROM book_path WHERE book_id = ?1 AND id <> ?2",
                [book.0, hashed.file.0],
            )?;
            // 다 읽은 것은 옛 판이다. 새 판에는 뒤에 글이 더 있을 수 있다.
            tx.execute(
                "UPDATE book SET file_id = ?2, aux_hash = ?3, finished_at = NULL WHERE id = ?1",
                params![book.0, full, hashed.aux.as_bytes()],
            )?;
            Identified::NewEdition
        }
        None => {
            // F-5
            tx.execute(
                "UPDATE book SET file_id = ?2 WHERE id = ?1",
                params![book.0, full],
            )?;
            clear_other_stamps(tx, book, hashed.file)?;
            Identified::Same
        }
    };
    // 다른 세션이 주 경로로 만든 경로를 위에서 뺐을 수 있다.
    promote_if_needed(tx, book, hashed.missing)?;
    write_stamp(tx, hashed.file, hashed.stamp)?;
    Ok(identified)
}

/// F-1. S를 Y(`into`)에 합치고 S의 줄을 지운다.
fn merge(tx: &Connection, hashed: &Hashed<'_>, into: BookId) -> Result<Identified, StoreError> {
    let book = hashed.book;
    delete_missing(tx, into, hashed)?;
    clear_other_stamps(tx, book, hashed.file)?;
    tx.execute(
        "UPDATE book_path SET book_id = ?2 WHERE book_id = ?1",
        [book.0, into.0],
    )?;
    tx.execute(
        "DELETE FROM bookmark WHERE book_id = ?1
         AND byte IN (SELECT byte FROM bookmark WHERE book_id = ?2)",
        [book.0, into.0],
    )?;
    tx.execute(
        "UPDATE bookmark SET book_id = ?2 WHERE book_id = ?1",
        [book.0, into.0],
    )?;
    groups::hand_over(tx, groups::of_book(tx, book)?, into)?;
    if let Some((group, false)) = hashed.before.and_then(|before| before.lost_group) {
        groups::hand_over(tx, group, into)?;
    }
    let mut left_work = hand_over_work(tx, book, into)?;
    if let Some(seat) = hashed.before.and_then(|before| before.seat.as_ref())
        && !seat.taken
    {
        left_work = left_work.or(return_seat(tx, seat, book, into)?);
    }
    let saved_byte = keep_or_copy_position(tx, hashed, into)?;
    delete_book(tx, book)?;
    become_current(tx, hashed, into)?;
    Ok(Identified::Merged {
        into,
        saved_byte,
        deleted: true,
        left_work,
    })
}

/// F-2. 잘못 고른 S는 열기 전으로 되돌리고 파일만 Y(`into`)로 옮긴다.
fn return_file(
    tx: &Connection,
    hashed: &Hashed<'_>,
    into: BookId,
) -> Result<Identified, StoreError> {
    let book = hashed.book;
    delete_missing(tx, into, hashed)?;
    move_file(tx, hashed.file, into)?;
    let saved_byte = keep_or_copy_position(tx, hashed, into)?;
    let mut left_work = None;
    if let Some(before) = hashed.before {
        if let Some(seat) = &before.seat {
            left_work = return_seat(tx, seat, book, into)?;
        }
        return_group(tx, before, book, into)?;
        restore(tx, book, before)?;
    }
    // 그사이 사용자가 다시 찾은 파일이 주 경로면 그대로다.
    promote_if_needed(tx, book, hashed.missing)?;
    become_current(tx, hashed, into)?;
    Ok(Identified::Merged {
        into,
        saved_byte,
        deleted: false,
        left_work,
    })
}

/// 잘못 고른 S가 이은 O의 묶음을 진짜 책 Y(`into`)에 넘기고, S는 열기 전의 묶음으로 되돌린다.
/// 확인하는 동안 사용자가 묶음을 바꿨으면 바꾼 것을 따른다.
fn return_group(
    tx: &Connection,
    before: &Before,
    book: BookId,
    into: BookId,
) -> Result<(), StoreError> {
    let now = groups::of_book(tx, book)?;
    let (lost, taken) = before.lost_group.unwrap_or_default();
    if taken && now != lost {
        return Ok(());
    }
    // 작품의 자리를 이었던 책은 그때 묶음 칸을 비웠다.
    if work_of(tx, book)?.is_none() && (taken || now == groups::Placement::default()) {
        before.group.give_to_book(tx, book)?;
    }
    groups::hand_over(tx, lost, into)?;
    Ok(())
}

/// 합친 뒤의 Y를 지금 읽는 책으로 만든다.
fn become_current(tx: &Connection, hashed: &Hashed<'_>, book: BookId) -> Result<(), StoreError> {
    make_primary(tx, book, hashed.file)?;
    write_stamp(tx, hashed.file, hashed.stamp)?;
    tx.execute(
        &format!("UPDATE book SET last_opened_at = {NOW}, removed_at = NULL WHERE id = ?1"),
        [book.0],
    )?;
    tx.execute(
        "UPDATE work SET last_book_id = ?1 WHERE id = (SELECT work_id FROM book WHERE id = ?1)",
        [book.0],
    )?;
    Ok(())
}

struct BookRow {
    file_id: Option<Vec<u8>>,
    title: Redacted<String>,
    author: Option<String>,
    title_from_file: bool,
}

fn find_book(conn: &Connection, book: BookId) -> Result<Option<BookRow>, StoreError> {
    let row = conn.query_row(
        "SELECT file_id, title, author, title_source = 'file_name' FROM book WHERE id = ?1",
        [book.0],
        |row| {
            Ok(BookRow {
                file_id: row.get(0)?,
                title: Redacted::new(row.get(1)?),
                author: row.get(2)?,
                title_from_file: row.get(3)?,
            })
        },
    );
    Ok(row.optional()?)
}

fn book_with_file_id(conn: &Connection, full: &Digest) -> Result<Option<BookId>, StoreError> {
    let row = conn.query_row(
        "SELECT id FROM book WHERE file_id = ?1",
        [full.as_bytes()],
        |row| row.get(0).map(BookId),
    );
    Ok(row.optional()?)
}

/// 경로의 주인과 캐시 키.
fn find_file(
    conn: &Connection,
    file: PathId,
) -> Result<Option<(BookId, Option<Stamp>)>, StoreError> {
    let row = conn.query_row(
        "SELECT book_id, size, mtime_ns FROM book_path WHERE id = ?1",
        [file.0],
        |row| {
            let (size, mtime_ns): (Option<i64>, Option<i64>) = (row.get(1)?, row.get(2)?);
            let stamp = size
                .zip(mtime_ns)
                .map(|(size, mtime_ns)| Stamp { size, mtime_ns });
            Ok((BookId(row.get(0)?), stamp))
        },
    );
    Ok(row.optional()?)
}

fn files_of(conn: &Connection, book: BookId) -> Result<Vec<BookFile>, StoreError> {
    let mut statement = conn.prepare(
        "SELECT id, path FROM book_path WHERE book_id = ?1 ORDER BY is_primary DESC, id DESC",
    )?;
    let rows = statement.query_map([book.0], |row| {
        Ok(BookFile {
            id: PathId(row.get(0)?),
            path: row.get::<_, String>(1)?.into(),
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// 보조 해시가 같은 책. 서재에서 숨긴 책도 든다. 최근에 읽은 것부터다.
fn candidates(conn: &Connection, aux: &Digest) -> Result<Vec<Candidate>, StoreError> {
    let mut statement = conn.prepare(
        "SELECT book.id, title, author, path, byte, size, last_opened_at,
                finished_at IS NOT NULL
         FROM book
         LEFT JOIN book_path ON book_path.book_id = book.id AND is_primary = 1
         LEFT JOIN reading_position ON reading_position.book_id = book.id
         WHERE aux_hash = ?1
         ORDER BY last_opened_at DESC, book.id",
    )?;
    let rows = statement.query_map([aux.as_bytes()], |row| {
        let path: Option<String> = row.get(3)?;
        Ok(Candidate {
            book: BookId(row.get(0)?),
            title: Redacted::new(row.get(1)?),
            author: row.get::<_, Option<String>>(2)?.map(Redacted::new),
            file_name: path.and_then(|path| {
                let name = Path::new(&path).file_name()?;
                Some(Redacted::new(name.to_string_lossy().into_owned()))
            }),
            byte: row.get(4)?,
            size: row.get(5)?,
            last_opened_at: row.get(6)?,
            finished: row.get(7)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// 1-4, 1-7. 같은 경로에 다른 내용이 온 것이라 새 책으로 넣는다.
fn insert_new_book(
    tx: &Connection,
    opening: &Opening<'_>,
    opened: &BookRow,
) -> Result<BookId, StoreError> {
    // 파일 이름이 같으므로 파일 이름에서 뽑은 제목도 같다. 사용자가 고친 제목은 그 책의 것이다.
    let (title, author) = if opened.title_from_file {
        (opened.title.expose().clone(), opened.author.clone())
    } else {
        let path: String = tx.query_row(
            "SELECT path FROM book_path WHERE id = ?1",
            [opening.file.0],
            |row| row.get(0),
        )?;
        file_name::title_and_author(Path::new(&path))
    };
    tx.execute(
        &format!(
            "INSERT INTO book (aux_hash, title, author, title_source, added_at)
             VALUES (?1, ?2, ?3, 'file_name', {NOW})"
        ),
        params![opening.aux.as_bytes(), title, author],
    )?;
    Ok(BookId(tx.last_insert_rowid()))
}

/// 경로를 다른 책으로 옮긴다. 아직 그 책의 파일로 확인되지 않았으므로 캐시 키를 비운다.
fn move_file(tx: &Connection, file: PathId, book: BookId) -> Result<(), StoreError> {
    tx.execute(
        "UPDATE book_path SET book_id = ?2, size = NULL, mtime_ns = NULL, is_primary = 0
         WHERE id = ?1",
        [file.0, book.0],
    )?;
    Ok(())
}

/// `file`을 주 경로로, 나머지를 대체 경로로 만든다.
fn make_primary(tx: &Connection, book: BookId, file: PathId) -> Result<(), StoreError> {
    tx.execute(
        "UPDATE book_path SET is_primary = (id = ?2) WHERE book_id = ?1 AND is_primary <> (id = ?2)",
        [book.0, file.0],
    )?;
    Ok(())
}

/// 주 경로를 잃은 책의 대체 경로 하나를 주 경로로 올린다. 파일이 있는 것을 먼저 고른다.
fn promote_if_needed(tx: &Connection, book: BookId, missing: &[PathId]) -> Result<(), StoreError> {
    let has_primary: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM book_path WHERE book_id = ?1 AND is_primary = 1)",
        [book.0],
        |row| row.get(0),
    )?;
    if has_primary {
        return Ok(());
    }
    let files = files_of(tx, book)?;
    let present = files.iter().find(|file| !missing.contains(&file.id));
    match present.or(files.first()) {
        Some(file) => make_primary(tx, book, file.id),
        None => Ok(()),
    }
}

/// 지금 읽는 파일이 아니면서 파일이 없어진 경로를 지운다.
fn delete_missing(tx: &Connection, book: BookId, hashed: &Hashed<'_>) -> Result<(), StoreError> {
    for file in hashed.missing.iter().filter(|file| **file != hashed.file) {
        tx.execute(
            "DELETE FROM book_path WHERE id = ?1 AND book_id = ?2",
            [file.0, book.0],
        )?;
    }
    Ok(())
}

/// 이번에 확인하지 않은 경로의 캐시 키를 비운다.
fn clear_other_stamps(tx: &Connection, book: BookId, file: PathId) -> Result<(), StoreError> {
    tx.execute(
        "UPDATE book_path SET size = NULL, mtime_ns = NULL WHERE book_id = ?1 AND id <> ?2",
        [book.0, file.0],
    )?;
    Ok(())
}

fn write_stamp(tx: &Connection, file: PathId, stamp: Stamp) -> Result<(), StoreError> {
    tx.execute(
        "UPDATE book_path SET size = ?2, mtime_ns = ?3 WHERE id = ?1",
        [file.0, stamp.size, stamp.mtime_ns],
    )?;
    Ok(())
}

/// 딸린 줄(경로, 위치, 북마크)은 외래 키가 함께 지운다.
fn delete_book(tx: &Connection, book: BookId) -> Result<(), StoreError> {
    tx.execute("DELETE FROM book WHERE id = ?1", [book.0])?;
    Ok(())
}

fn work_of(conn: &Connection, book: BookId) -> Result<Option<(WorkId, String)>, StoreError> {
    let row = conn.query_row(
        "SELECT work.id, work.title FROM work JOIN book ON book.work_id = work.id
         WHERE book.id = ?1",
        [book.0],
        |row| Ok((WorkId(row.get(0)?), row.get(1)?)),
    );
    Ok(row.optional()?)
}

/// `from`을 작품에서 빼고, `to`가 작품에 없으면 그 자리를 잇게 한다.
/// `to`가 다른 작품에 있으면 원래 작품에서 한 권이 빠지므로 알릴 것을 돌려준다.
/// 빠져서 한 권만 남은 작품은 푼다.
fn hand_over_work(
    tx: &Connection,
    from: BookId,
    to: BookId,
) -> Result<Option<LeftWork>, StoreError> {
    let Some((work, work_title)) = work_of(tx, from)? else {
        return Ok(None);
    };
    let kept_in = work_of(tx, to)?;
    if kept_in.is_none() {
        tx.execute(
            "UPDATE book SET group_id = NULL, group_by_user = 0, (work_id, work_order) =
                 (SELECT work_id, work_order FROM book WHERE id = ?1)
             WHERE id = ?2",
            [from.0, to.0],
        )?;
    }
    tx.execute(
        "UPDATE book SET work_id = NULL, work_order = NULL WHERE id = ?1",
        [from.0],
    )?;
    // 자리를 이었으면 권수가 그대로다.
    let shrunk = kept_in.is_some();
    let left = kept_in.filter(|(kept_in, _)| *kept_in != work);
    // 외래 키가 아니라 직접 맞춘다. 남은 책이 이 작품에 없으면 가리킬 책이 없다.
    tx.execute(
        "UPDATE work SET last_book_id = ?3 WHERE id = ?1 AND last_book_id = ?2",
        params![work.0, from.0, left.is_none().then_some(to.0)],
    )?;
    if shrunk {
        works::dissolve_if_too_small(tx, work)?;
    }
    let Some((kept_in, kept_in_title)) = left else {
        return Ok(None);
    };
    let title: String = tx.query_row("SELECT title FROM book WHERE id = ?1", [from.0], |row| {
        row.get(0)
    })?;
    Ok(Some(LeftWork {
        work,
        work_title: Redacted::new(work_title),
        title: Redacted::new(title),
        book: to,
        kept_in,
        kept_in_title: Redacted::new(kept_in_title),
    }))
}

/// 곧 지울 O의 자리. 작품에 없으면 `None`이다.
fn opened_seat(tx: &Connection, opened: BookId) -> Result<Option<OpenedSeat>, StoreError> {
    let seat = tx.query_row(
        "SELECT work.id, work.title, work.created_at, coalesce(work_order, 1), book.title,
             work.last_book_id
         FROM book JOIN work ON work.id = work_id WHERE book.id = ?1",
        [opened.0],
        |row| {
            Ok(OpenedSeat {
                work: WorkId(row.get(0)?),
                work_title: row.get(1)?,
                created_at: row.get(2)?,
                order: row.get(3)?,
                title: Redacted::new(row.get(4)?),
                last_book: row.get(5)?,
                taken: false,
                rest: None,
            })
        },
    );
    let Some(mut seat) = seat.optional()? else {
        return Ok(None);
    };
    let rest = tx.query_row(
        "SELECT id, coalesce(work_order, 1) FROM book WHERE work_id = ?1 AND id <> ?2",
        [seat.work.0, opened.0],
        |row| Ok((BookId(row.get(0)?), row.get(1)?)),
    );
    seat.rest = rest.optional()?;
    Ok(Some(seat))
}

/// O의 자리를 진짜 책 Y(`into`)에 넘긴다. `book`은 잘못 고른 S다.
///
/// Y가 다른 작품에 있으면 O의 작품에서 한 권이 빠진 것이므로 알릴 것을 돌려준다.
/// 확인하는 동안 사용자가 묶음을 바꿨으면 바꾼 것을 따른다.
fn return_seat(
    tx: &Connection,
    seat: &OpenedSeat,
    book: BookId,
    into: BookId,
) -> Result<Option<LeftWork>, StoreError> {
    let work = seat.work;
    let mut order = seat.order;
    if seat.taken {
        let now: Option<i64> = tx
            .query_row(
                "SELECT coalesce(work_order, 1) FROM book WHERE id = ?1 AND work_id = ?2",
                [book.0, work.0],
                |row| row.get(0),
            )
            .optional()?;
        let Some(now) = now else {
            return Ok(None);
        };
        order = now;
        tx.execute(
            "UPDATE book SET work_id = NULL, work_order = NULL WHERE id = ?1",
            [book.0],
        )?;
        restore_last_book(tx, book, work, seat.last_book)?;
    }
    if let Some((kept_in, kept_in_title)) = work_of(tx, into)? {
        works::dissolve_if_too_small(tx, work)?;
        return Ok((kept_in != work).then(|| LeftWork {
            work,
            work_title: Redacted::new(seat.work_title.clone()),
            title: seat.title.clone(),
            book: into,
            kept_in,
            kept_in_title: Redacted::new(kept_in_title),
        }));
    }
    if !works::exists(tx, work)? {
        // 우리가 풀었고 남은 책이 아직 혼자일 때만 되살린다. 남은 책이 Y면 두 권이 한 권이 된 것이다.
        let Some((rest, rest_order)) = seat.rest.filter(|(rest, _)| *rest != into) else {
            return Ok(None);
        };
        if find_book(tx, rest)?.is_none() || work_of(tx, rest)?.is_some() {
            return Ok(None);
        }
        tx.execute(
            "INSERT INTO work (id, title, created_at) VALUES (?1, ?2, ?3)",
            params![work.0, seat.work_title, seat.created_at],
        )?;
        // 풀면서 남은 책에 넘긴 묶음이다. 그사이 사용자가 옮겼으면 옮긴 곳을 따른다.
        groups::of_book(tx, rest)?.give_to_work(tx, work)?;
        works::insert_at(tx, work, rest, rest_order)?;
    }
    works::insert_at(tx, work, into, order)?;
    Ok(None)
}

fn position_row(row: &Row<'_>) -> rusqlite::Result<PositionRow> {
    Ok(PositionRow {
        position: Position {
            byte: row.get(0)?,
            anchor: Redacted::new(row.get(1)?),
        },
        updated_at: row.get(2)?,
    })
}

fn find_position(conn: &Connection, book: BookId) -> Result<Option<PositionRow>, StoreError> {
    let row = conn.query_row(
        "SELECT byte, anchor, updated_at FROM reading_position WHERE book_id = ?1",
        [book.0],
        position_row,
    );
    Ok(row.optional()?)
}

/// 위치 줄을 만들거나 바꾼다. `updated_at`이 없으면 지금이다.
fn write_position(
    tx: &Connection,
    book: BookId,
    position: &Position,
    updated_at: Option<i64>,
) -> Result<(), StoreError> {
    tx.execute(
        &format!(
            "INSERT INTO reading_position (book_id, byte, anchor, updated_at)
             VALUES (?1, ?2, ?3, coalesce(?4, {NOW}))
             ON CONFLICT (book_id) DO UPDATE
             SET byte = excluded.byte, anchor = excluded.anchor, updated_at = excluded.updated_at"
        ),
        params![book.0, position.byte, position.anchor.expose(), updated_at],
    )?;
    Ok(())
}

/// Y(`into`)의 위치를 그대로 두고, 없을 때만 지금 읽는 위치나 S의 것을 적는다.
/// Y의 읽던 위치를 돌려준다.
fn keep_or_copy_position(
    tx: &Connection,
    hashed: &Hashed<'_>,
    into: BookId,
) -> Result<u64, StoreError> {
    if let Some(kept) = find_position(tx, into)? {
        return Ok(kept.position.byte);
    }
    if let Some(position) = hashed.before.and_then(|before| before.read_to.as_ref()) {
        write_position(tx, into, position, None)?;
        return Ok(position.byte);
    }
    let Some(row) = find_position(tx, hashed.book)? else {
        return Ok(0);
    };
    write_position(tx, into, &row.position, Some(row.updated_at))?;
    Ok(row.position.byte)
}

fn snapshot(conn: &Connection, book: BookId) -> Result<Before, StoreError> {
    let (last_opened_at, removed_at, finished, work_last_book, group) = conn.query_row(
        "SELECT last_opened_at, removed_at, finished_at IS NOT NULL, work.last_book_id,
                book.group_id, book.group_by_user
         FROM book LEFT JOIN work ON work.id = book.work_id WHERE book.id = ?1",
        [book.0],
        |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                groups::Placement::from_row(row, 4)?,
            ))
        },
    )?;
    let primary = conn.query_row(
        "SELECT id FROM book_path WHERE book_id = ?1 AND is_primary = 1",
        [book.0],
        |row| row.get(0).map(PathId),
    );
    Ok(Before {
        position: find_position(conn, book)?,
        primary: primary.optional()?,
        last_opened_at,
        removed_at,
        finished,
        work_last_book,
        group,
        lost_group: None,
        seat: None,
        chosen_with_record: false,
        read_to: None,
    })
}

fn restore(tx: &Connection, book: BookId, before: &Before) -> Result<(), StoreError> {
    match &before.position {
        Some(row) => write_position(tx, book, &row.position, Some(row.updated_at))?,
        None => {
            tx.execute("DELETE FROM reading_position WHERE book_id = ?1", [book.0])?;
        }
    }
    tx.execute(
        "UPDATE book SET last_opened_at = ?2, removed_at = ?3 WHERE id = ?1",
        params![book.0, before.last_opened_at, before.removed_at],
    )?;
    tx.execute(
        "UPDATE book_path SET is_primary = 1 WHERE id = ?2 AND book_id = ?1
         AND NOT EXISTS (SELECT 1 FROM book_path WHERE book_id = ?1 AND is_primary = 1)",
        params![book.0, before.primary.map(|file| file.0)],
    )?;
    if let Some((work, _)) = work_of(tx, book)? {
        restore_last_book(tx, book, work, before.work_last_book)?;
    }
    Ok(())
}

/// `work`에서 마지막으로 읽은 책이 `book`이면 앞의 책으로 되돌린다. 그 책이 그사이 지워졌거나 이 작품에
/// 없으면 비운다.
fn restore_last_book(
    tx: &Connection,
    book: BookId,
    work: WorkId,
    before: Option<i64>,
) -> Result<(), StoreError> {
    tx.execute(
        "UPDATE work SET last_book_id = (SELECT id FROM book WHERE id = ?3 AND work_id = work.id)
         WHERE id = ?2 AND last_book_id = ?1",
        params![book.0, work.0, before],
    )?;
    Ok(())
}

#[cfg(test)]
impl Store {
    /// 시험이 줄을 직접 넣고 본다.
    pub(crate) fn conn(&self) -> &Connection {
        &self.conn
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use moon_text::ident::aux_hash;
    use rusqlite::Connection;

    use super::{
        BookId, Hashed, Identified, Opening, PathId, Position, Settled, Stamp, identify, settle,
    };
    use crate::redact::Redacted;
    use crate::store::{Day, Store};

    fn open(dir: &Path) -> Store {
        Store::open(dir, &Day::parse("2026-12-23").unwrap()).unwrap()
    }

    /// 지금 꺼졌을 때 디스크에 남는 파일을 복사해 다시 연다.
    fn after_power_loss(data_dir: &Path) -> Vec<String> {
        let copy = tempfile::tempdir().unwrap();
        for name in ["library.db", "library.db-wal"] {
            fs::copy(data_dir.join(name), copy.path().join(name)).unwrap();
        }
        rows(open(copy.path()).conn())
    }

    fn rows(conn: &Connection) -> Vec<String> {
        let sql = "
            SELECT 'book ' || id || ' ' || quote(file_id) || ' ' || quote(work_id) FROM book
            UNION ALL SELECT 'path ' || id || ' ' || book_id || ' ' || quote(size) FROM book_path
            UNION ALL SELECT 'position ' || book_id || ' ' || byte FROM reading_position
            UNION ALL SELECT 'bookmark ' || book_id || ' ' || byte FROM bookmark
            ORDER BY 1";
        let mut statement = conn.prepare(sql).unwrap();
        let rows = statement.query_map([], |row| row.get(0)).unwrap();
        rows.collect::<Result<_, _>>().unwrap()
    }

    #[test]
    fn power_loss_before_the_commit_keeps_both_books() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = open(dir.path());
        let (old, new) = (aux_hash(b"old"), aux_hash(b"new"));
        store
            .conn
            .execute_batch(
                "INSERT INTO work (id, title, created_at) VALUES (1, '연작', 1);
                 INSERT INTO book (id, title, title_source, added_at, work_id)
                 VALUES (1, '달', 'user', 1, NULL), (2, '옮김', 'file_name', 1, 1);
                 INSERT INTO book_path (id, book_id, path, path_key, size, mtime_ns, is_primary)
                 VALUES (1, 1, 'a', 'a', 1, 1, 1), (2, 2, 'b', 'b', 1, 1, 1);
                 INSERT INTO reading_position VALUES (1, 4096, '달이 떴다', 1);
                 INSERT INTO bookmark (book_id, byte, snippet, created_at) VALUES (1, 10, '', 1);",
            )
            .unwrap();
        store
            .conn
            .execute(
                "UPDATE book SET file_id = ?1, aux_hash = ?1 WHERE id = 1",
                [old.as_bytes()],
            )
            .unwrap();
        let before = rows(&store.conn);

        let stamp = Stamp {
            size: 1,
            mtime_ns: 1,
        };
        let start = Position {
            byte: 0,
            anchor: Redacted::new(String::new()),
        };
        let tx = store.conn.transaction().unwrap();
        let opening = Opening {
            book: BookId(2),
            file: PathId(2),
            stamp,
            aux: &old,
            start: &start,
            missing: &[],
        };
        let Settled::Seat(seat) = settle(&tx, &opening, None).unwrap() else {
            panic!("책을 정하지 못했다");
        };
        assert_eq!(seat.book, BookId(1));
        let hashed = Hashed {
            book: seat.book,
            file: PathId(2),
            stamp,
            full: &new,
            aux: &old,
            before: Some(&seat.before),
            missing: &[],
        };
        assert_eq!(identify(&tx, &hashed).unwrap(), Identified::NewEdition);
        assert_ne!(rows(&tx), before);

        assert_eq!(after_power_loss(dir.path()), before, "커밋하기 전에 꺼졌다");
        tx.commit().unwrap();
        assert_ne!(after_power_loss(dir.path()), before, "커밋한 뒤에 꺼졌다");
    }
}
