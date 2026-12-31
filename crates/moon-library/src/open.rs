//! 책을 여는 흐름과 열린 책(세션).
//!
//! 전체 해시를 기다리지 않고 앞 64KB의 보조 해시로 책을 찾아 바로 연다. 전체 해시는 색인을 만드는
//! 뒤 작업에 태우고, 끝나면 같은 파일인지 새 판인지 다른 책과 합칠 것인지 정한다.
//! 갈래는 `docs/architecture.md` 5.2절 표 1·2다.

mod bookmark;
mod format;
mod position;
mod resume;
mod search;
mod shelf;
#[cfg(test)]
mod tests;
mod works;

use std::collections::{HashMap, VecDeque};
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;

use encoding_rs::Encoding;
use moon_text::chapter::{Toc, TocKind};
use moon_text::encoding::{DetectError, Detection, detect, read_head};
use moon_text::ident::{Digest, FileHasher, aux_hash};
use moon_text::scan::Format;
use moon_text::search::QueryError;
use moon_text::segment::{Place, Segment, Segments};

use crate::index::{Progress, build_index};
use crate::jobs::{Cancel, JobGroup, JobRunner};
use crate::redact::Redacted;
use crate::store::{
    Before, BookFile, BookId, Cache, Candidate, Hashed, Identified, IndexKey, LastVisit, LeftWork,
    MovedRows, Opening, Overrides, PathId, Pick, Position, Seat, Settled, Stamp, Store, StoreError,
};

pub use format::EncodingPreview;
use format::TextSource;
pub use resume::position_at;
pub use search::{MAX_HITS, SearchEvent, SearchId};
pub use shelf::{ContinueCard, LibraryItem, LibraryView, ShelfGroup};
pub use works::{HiddenWork, NextFile, Volume, WorkItem};

/// 여는 사이에 다른 열기가 책이나 위치를 바꾸면 다시 찾는다. 그 횟수의 상한이다.
const MAX_TRIES: usize = 3;

/// 열린 책 하나의 번호. 앱을 켠 동안 다시 쓰지 않는다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct SessionId(pub u64);

/// 두 DB를 잠가 쓰는 방법. 앱은 실패를 로그에 남기고 자기 오류로 바꾼다.
pub trait Databases: Send + Sync + 'static {
    type Error: Send + 'static;

    /// `library.db`로 일을 한다.
    ///
    /// # Errors
    ///
    /// 저장소를 쓸 수 없거나 `work`가 실패하면 오류다.
    fn with_store<T>(
        &self,
        work: impl FnOnce(&mut Store) -> Result<T, StoreError>,
    ) -> Result<T, Self::Error>;

    /// `cache.db`로 일을 한다.
    ///
    /// # Errors
    ///
    /// [`Databases::with_store`]와 같다.
    fn with_cache<T>(
        &self,
        work: impl FnOnce(&mut Cache) -> Result<T, StoreError>,
    ) -> Result<T, Self::Error>;
}

/// 책을 열거나 읽지 못한 까닭. 문구에 경로를 담지 않는다.
#[derive(Debug, thiserror::Error)]
pub enum OpenError<E> {
    #[error("서재에 없는 책이다")]
    NoSuchBook,
    #[error("열려 있지 않은 세션이다")]
    NoSuchSession,
    #[error("고른 책이 후보가 아니다")]
    NotCandidate,
    #[error("조각이나 장에 없는 자리다")]
    NoSuchPlace,
    /// 장 색인이 끝나야 할 수 있다.
    #[error("장 색인이 끝나지 않았다")]
    IndexPending,
    #[error("고를 수 없는 인코딩이다")]
    NoSuchEncoding,
    #[error("받을 수 없는 검색어다")]
    Query(QueryError),
    #[error("빈 파일이다")]
    EmptyFile,
    #[error("텍스트 파일이 아니다")]
    NotText,
    /// 여는 동안이나 읽는 동안 파일이 바뀌었다. 다시 열어야 한다.
    #[error("파일이 바뀌었다")]
    FileChanged,
    /// 원인의 문구에는 경로가 섞일 수 있다. 로그에는 종류만 적는다.
    #[error("파일을 읽지 못했다")]
    File(#[from] io::Error),
    #[error("저장소 작업에 실패했다")]
    Store(E),
}

/// 연 결과.
#[derive(Debug)]
pub enum Opened {
    Ready(Box<Ready>),
    /// 후보가 여럿이다. [`Reader::choose`]로 고를 때까지 아무 줄도 바꾸지 않는다.
    Choose {
        session: SessionId,
        candidates: Vec<Candidate>,
    },
}

/// 바로 읽을 수 있는 책.
#[derive(Debug)]
pub struct Ready {
    pub session: SessionId,
    /// 세션의 책. 열라고 한 책과 다를 수 있다.
    pub book: BookId,
    pub title: Redacted<String>,
    pub encoding: &'static Encoding,
    /// 하드 랩을 푸는지.
    pub unwrap: bool,
    /// 인코딩을 고르지 않았고 글자가 깨져 보일 것 같다.
    pub suspect: bool,
    /// 처음 보일 조각과 그 안의 자리.
    pub segment: Segment,
    pub place: Place,
    /// 그 자리의 원본 바이트.
    pub byte: u64,
    /// 원본의 크기(바이트).
    pub size: u64,
    /// 이번에 열기 전에 마지막으로 연 때. 유닉스 밀리초고, 처음 여는 책이면 `None`이다.
    pub last_opened_at: Option<i64>,
    /// 읽던 책을 이어서 열었을 때만 있다. 책의 첫 글자에서 열었으면 없다.
    pub resumed: Option<LastVisit>,
}

/// 열린 책이 알리는 것. [`Reader::open`]이 돌아오기 전에 올 수도 있다.
#[derive(Debug)]
pub enum Event<E> {
    IndexProgress(Progress),
    IndexReady(TocKind),
    /// 전체 해시가 끝났다.
    Identity(Identity),
    /// 책을 합치면서 작품에서 한 권이 빠졌다.
    LeftWork(LeftWork),
    /// 읽는 방법을 바꿔 북마크의 글을 다시 만들었다. 목록을 다시 받는다.
    BookmarksChanged,
    /// 원본이 바뀌었다. 다시 열어야 한다.
    FileChanged,
    /// 어느 책의 파일인지 확인하지 못했다. 이 세션의 위치는 저장소에 쓰지 않는다.
    /// 까닭은 이어서 오는 [`Event::JobFailed`]에 있다.
    PositionNotSaved,
    /// 뒤 작업이 실패했다. `None`은 패닉이다. 본문은 계속 읽을 수 있다.
    JobFailed(Option<OpenError<E>>),
}

/// 전체 해시로 알아낸 것. `book`은 지금 세션의 책이다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Identity {
    Same {
        book: BookId,
    },
    /// 저장된 파일 ID와 다르다. 같은 작품의 새 판일 수 있다.
    NewEdition {
        book: BookId,
    },
    /// 다른 책의 파일이었다. 세션의 책이 `book`으로 바뀌었다.
    Merged {
        book: BookId,
        /// `book`의 읽던 위치. 화면은 그대로 두므로 돌아갈 곳을 알린다.
        saved_byte: u64,
    },
}

/// 다음 조각이나 앞 조각.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    Next,
    Prev,
}

/// 옮겨 갈 곳.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target {
    /// 목차에서 몇 번째 장인지.
    Chapter(usize),
    /// 원본 바이트.
    Byte(u64),
    Start,
    End,
}

type Events<E> = Arc<dyn Fn(Event<E>) + Send + Sync>;

/// 책을 열고 열린 책을 들고 있는다.
///
/// 잠그는 순서는 저장소, 세션이다. 저장소를 쓰는 동안 세션의 책이 바뀌지 않게 하려는 것이다.
/// 세션을 잠근 채로 [`Databases`]를 부르지 않는다. 알림은 둘 다 놓은 뒤에 보낸다.
///
/// 책을 정하는 것과 세션을 넣는 것은 저장소를 한 번 잠그고 함께 한다. 사이에 놓으면 다른 세션이
/// 그 책을 합쳐 지울 때 아직 없는 세션을 옮기지 못한다.
pub struct Reader<D: Databases> {
    dbs: D,
    sessions: Mutex<Sessions<D::Error>>,
}

struct Sessions<E> {
    last_id: u64,
    last_search: u64,
    slots: HashMap<SessionId, Slot<E>>,
    /// 합치면서 지운 책 → 남은 책. 화면이 아직 옛 번호를 들고 있을 수 있다.
    replaced: HashMap<BookId, BookId>,
    /// 읽던 위치를 곧 쓰기로 했다.
    write_scheduled: bool,
    /// 확인하지 못하고 마지막으로 닫은 세션이 읽던 곳. 저장소에는 쓰지 않는다.
    left: Option<(SessionId, Left)>,
}

/// 어느 책의 파일인지 확인하지 못하고 닫은 세션이 읽던 곳.
#[derive(Clone)]
struct Left {
    book: BookId,
    file: PathId,
    stamp: Stamp,
    aux: Digest,
    position: Option<Position>,
    finished: bool,
    chosen: Overrides,
}

enum Slot<E> {
    Choosing(Box<Source>, Events<E>),
    Reading(Box<Session<E>>),
}

struct Session<E> {
    book: BookId,
    file: PathId,
    path: PathBuf,
    stamp: Stamp,
    aux: Digest,
    format: Format,
    /// 감지한 인코딩.
    detected: &'static Encoding,
    /// 책마다 고른 것. `format`에 이미 들어 있다.
    overrides: Overrides,
    /// 고르고 아직 쓰지 않은 것. 책을 확인하면 쓴다.
    chosen: Overrides,
    /// 읽는 자리의 원본 바이트. 읽는 방법을 바꿔 글자 가운데가 되어도 그대로 둔다.
    byte: u64,
    /// 확인한 파일 ID.
    file_id: Option<Vec<u8>>,
    toc: Option<Arc<Toc>>,
    /// 열기 전의 세션의 책. 확인이 끝났거나 세션의 책이 바뀌었으면 `None`이다.
    before: Option<Before>,
    /// 후보 가운데 고르면서 작품에서 한 권이 빠졌다. 잘못 골랐을 수 있어 확인한 뒤에 알린다.
    left_work: Option<LeftWork>,
    /// `book`의 파일인 것을 확인했다. 그 전에는 읽던 위치를 저장소에 쓰지 않는다.
    confirmed: bool,
    /// 화면이 알렸고 아직 쓰지 않은 위치.
    unsaved: Option<Position>,
    /// 책을 다 읽었고 아직 쓰지 않았다. 다른 책의 파일로 밝혀지면 그 책에 쓴다.
    finished: bool,
    /// 최근에 화면으로 보낸 조각. 화면의 자리를 원본 바이트로 바꿀 때 쓴다.
    sent: VecDeque<Segment>,
    events: Events<E>,
    /// 버리면 뒤 작업이 취소된다.
    jobs: JobGroup,
    /// 마지막으로 시작한 검색. 버리면 취소된다.
    search: Option<(SearchId, JobGroup)>,
    /// 받은 검색 가운데 가장 나중에 누른 것의 순번.
    search_order: u64,
}

/// [`Reader::start`]의 결과.
enum Started {
    Ready(Box<Ready>),
    Choose(Vec<Candidate>),
    /// 그사이 책이나 파일이 바뀌었다.
    Moved,
    NotCandidate,
}

/// 열려는 책의 파일에서 알아낸 것.
struct Source {
    book: BookId,
    file: PathId,
    path: PathBuf,
    stamp: Stamp,
    format: Format,
    aux: Digest,
    start: Position,
    missing: Vec<PathId>,
    /// 감지한 인코딩으로 읽으면 깨져 보일 것 같다.
    suspect: bool,
    /// 다시 연 것이고 파일이 그대로면 앞 세션이 읽던 곳.
    left: Option<Left>,
}

/// 읽는 중인 원본.
struct Reading {
    stamp: Stamp,
    format: Format,
    toc: Option<Arc<Toc>>,
}

/// 뒤 작업이 읽을 파일.
struct Task {
    session: SessionId,
    file: PathId,
    path: PathBuf,
    stamp: Stamp,
    format: Format,
    unwrap: bool,
    aux: Digest,
    /// 이미 확인한 파일 ID. 있으면 해시하지 않고 색인만 만든다.
    verified: Option<Vec<u8>>,
}

/// 전체 해시로 책을 확인한 결과.
struct Checked {
    identified: Identified,
    /// 고른 것이 확인을 기다렸으면 북마크의 글도 아직 옛 글이다. 그 글을 고칠 책이다.
    stale: Option<TextSource>,
}

impl<E> Sessions<E> {
    fn next_id(&mut self) -> SessionId {
        self.last_id += 1;
        SessionId(self.last_id)
    }

    fn reading(&self) -> impl Iterator<Item = &Session<E>> {
        self.slots.values().filter_map(|slot| match slot {
            Slot::Reading(session) => Some(&**session),
            Slot::Choosing(..) => None,
        })
    }

    /// `book`으로 `file`을 읽는 세션이 들고 있는 열기 전의 값.
    fn before(&self, book: BookId, file: PathId) -> Option<Before> {
        self.reading()
            .filter(|session| session.book == book && session.file == file)
            .find_map(|session| session.before.clone())
    }

    /// `book`으로 열린 세션 가운데 `file`을 읽는 것을 `into`로 옮긴다.
    /// `book`을 지웠으면 다른 파일을 읽는 세션도 옮긴다.
    fn redirect(&mut self, book: BookId, file: PathId, into: BookId, deleted: bool) {
        for slot in self.slots.values_mut() {
            if let Slot::Reading(session) = slot
                && session.book == book
                && (deleted || session.file == file)
            {
                session.book = into;
                session.before = None;
                session.unsaved = None;
                // 저장소가 다시 정했고, 먼저 확인한 세션이 알린다.
                session.left_work = None;
            }
        }
        if deleted {
            self.replaced.insert(book, into);
        }
    }

    /// 폴더의 새 자리를 적은 뒤, 거기 있는 책을 읽는 세션이 새 자리에서 읽게 한다.
    fn follow_folders(&mut self, rows: &MovedRows) {
        for each in &rows.merged {
            self.redirect(each.book, each.file, each.into, true);
        }
        for slot in self.slots.values_mut() {
            let (file, path) = match slot {
                Slot::Reading(session) => (&mut session.file, &mut session.path),
                Slot::Choosing(source, _) => (&mut source.file, &mut source.path),
            };
            if let Some(merged) = rows.merged.iter().find(|each| each.file == *file) {
                *file = merged.kept;
            }
            if let Some(to) = rows.files.get(file) {
                path.clone_from(to);
            }
        }
    }
}

impl<E> Session<E> {
    /// `format`으로 읽은 조각을 기억한다. 그사이 읽는 방법을 바꿨으면 화면이 버리는 조각이다.
    fn remember(&mut self, segment: Segment, format: Format) {
        if format != self.format {
            return;
        }
        if self.sent.len() == position::REMEMBERED {
            self.sent.pop_front();
        }
        self.sent.push_back(segment);
    }
}

impl<D: Databases> Reader<D> {
    #[must_use]
    pub fn new(dbs: D) -> Self {
        Self {
            dbs,
            sessions: Mutex::new(Sessions {
                last_id: 0,
                last_search: 0,
                slots: HashMap::new(),
                replaced: HashMap::new(),
                write_scheduled: false,
                left: None,
            }),
        }
    }

    #[must_use]
    pub fn databases(&self) -> &D {
        &self.dbs
    }

    /// 책을 연다. 전체 해시와 색인은 `jobs`에 맡기고 기다리지 않는다.
    ///
    /// # Errors
    ///
    /// 파일을 읽을 수 없거나 텍스트가 아니면 오류고, 아무 줄도 바꾸지 않는다.
    pub fn open(
        self: &Arc<Self>,
        jobs: &JobRunner,
        book: BookId,
        events: impl Fn(Event<D::Error>) + Send + Sync + 'static,
    ) -> Result<Opened, OpenError<D::Error>> {
        self.open_after(jobs, book, None, Arc::new(events))
    }

    /// 닫은 세션 `last`의 책을 다시 연다.
    ///
    /// `last`가 어느 책의 파일인지 확인하지 못해 위치를 쓰지 않았으면 그 자리에서 연다. 그사이 파일이나
    /// 책이 바뀌었으면 저장된 곳에서 연다. 이어받은 위치도 확인한 뒤에만 쓴다.
    ///
    /// # Errors
    ///
    /// [`Reader::open`]과 같다. 실패해도 `last`로 다시 열 수 있다.
    pub fn reopen(
        self: &Arc<Self>,
        jobs: &JobRunner,
        book: BookId,
        last: SessionId,
        events: impl Fn(Event<D::Error>) + Send + Sync + 'static,
    ) -> Result<Opened, OpenError<D::Error>> {
        self.open_after(jobs, book, Some(last), Arc::new(events))
    }

    fn open_after(
        self: &Arc<Self>,
        jobs: &JobRunner,
        book: BookId,
        last: Option<SessionId>,
        events: Events<D::Error>,
    ) -> Result<Opened, OpenError<D::Error>> {
        for _ in 0..MAX_TRIES {
            let (mut source, mut file) = self.find_source(book)?;
            source.left = self.left_by(last, &source);
            match self.start(jobs, &source, &mut file, None, &events)? {
                Started::Ready(ready) => return Ok(Opened::Ready(ready)),
                Started::Choose(candidates) => {
                    let mut sessions = self.sessions();
                    let session = sessions.next_id();
                    let slot = Slot::Choosing(Box::new(source), events);
                    sessions.slots.insert(session, slot);
                    return Ok(Opened::Choose {
                        session,
                        candidates,
                    });
                }
                Started::Moved | Started::NotCandidate => {}
            }
        }
        Err(OpenError::NoSuchBook)
    }

    /// 후보가 여럿이라 기다리는 세션에서 책을 고른다.
    ///
    /// # Errors
    ///
    /// 그사이 파일이 바뀌었거나 다른 책으로 갔으면 [`OpenError::FileChanged`]다. 다시 열어야 한다.
    /// 실패하면 아무 줄도 바꾸지 않고, 다시 고를 수 있다.
    pub fn choose(
        self: &Arc<Self>,
        jobs: &JobRunner,
        session: SessionId,
        pick: Pick,
    ) -> Result<Ready, OpenError<D::Error>> {
        let (source, events) = {
            let mut sessions = self.sessions();
            match sessions.slots.remove(&session) {
                Some(Slot::Choosing(source, events)) => (source, events),
                Some(reading) => {
                    sessions.slots.insert(session, reading);
                    return Err(OpenError::NoSuchSession);
                }
                None => return Err(OpenError::NoSuchSession),
            }
        };
        let started = source
            .reopen()
            .and_then(|mut file| self.start(jobs, &source, &mut file, Some(pick), &events));
        let error = match started {
            Ok(Started::Ready(ready)) => return Ok(*ready),
            Ok(Started::NotCandidate) => OpenError::NotCandidate,
            Ok(Started::Moved | Started::Choose(_)) => OpenError::FileChanged,
            Err(error) => error,
        };
        let slot = Slot::Choosing(source, events);
        self.sessions().slots.insert(session, slot);
        Err(error)
    }

    /// 책을 닫는다. 읽던 위치는 바로 쓰고, 끝나지 않은 뒤 작업은 취소한다.
    ///
    /// 어느 책의 파일인지 확인하기 전이면 위치를 쓰지 않고, [`Reader::reopen`]으로 다시 열 때만 쓰게
    /// 메모리에 둔다. 쓰지 못하면 저장소가 로그에 남긴다.
    pub fn close(&self, session: SessionId) {
        let mut sessions = self.sessions();
        let Some(Slot::Reading(closed)) = sessions.slots.remove(&session) else {
            return;
        };
        if !closed.confirmed {
            if closed.unsaved.is_some() || closed.finished || closed.chosen != Overrides::default()
            {
                let left = Left {
                    book: closed.book,
                    file: closed.file,
                    stamp: closed.stamp,
                    aux: closed.aux,
                    position: closed.unsaved,
                    finished: closed.finished,
                    chosen: closed.chosen,
                };
                sessions.left = Some((session, left));
            }
            return;
        }
        drop(sessions);
        let _ = self.with_store(|store| {
            closed.write_to(store)?;
            store.leave(closed.book)
        });
    }

    /// 앱을 끝낼 때 열려 있는 책에서 떠난 때를 적는다. [`Reader::close`]를 거치지 않기 때문이다.
    /// 쓰지 못하면 저장소가 로그에 남긴다.
    pub fn leave_all(&self) {
        let sessions = self.sessions();
        let confirmed = sessions.reading().filter(|session| session.confirmed);
        let books: Vec<BookId> = confirmed.map(|session| session.book).collect();
        drop(sessions);
        if !books.is_empty() {
            let _ = self.with_store(|store| books.iter().try_for_each(|book| store.leave(*book)));
        }
    }

    /// `last`가 읽던 곳. `source`의 파일이 그때와 같을 때만 있다.
    fn left_by(&self, last: Option<SessionId>, source: &Source) -> Option<Left> {
        let sessions = self.sessions();
        let (session, left) = sessions.left.as_ref()?;
        let same = Some(*session) == last
            && (left.file, left.stamp, left.aux) == (source.file, source.stamp, source.aux);
        same.then(|| left.clone())
    }

    /// 지금 세션의 책. 합치면 바뀐다.
    #[must_use]
    pub fn book(&self, session: SessionId) -> Option<BookId> {
        match self.sessions().slots.get(&session)? {
            Slot::Reading(session) => Some(session.book),
            Slot::Choosing(..) => None,
        }
    }

    /// `from`에서 이어지는 조각. 책의 끝이나 처음이면 `None`이다.
    ///
    /// # Errors
    ///
    /// 원본이 바뀌었으면 읽지 않고 [`OpenError::FileChanged`]를 돌려주며, 알림도 보낸다.
    pub fn segment(
        &self,
        session: SessionId,
        from: u64,
        direction: Direction,
    ) -> Result<Option<Segment>, OpenError<D::Error>> {
        let (segment, format) = self.read(session, |segments, source| {
            let segment = match direction {
                Direction::Next => segments.next(from)?,
                Direction::Prev => segments.prev(from)?,
            };
            Ok((segment, source.format))
        })?;
        if let Some(segment) = &segment {
            self.reading(session, |session| session.remember(segment.clone(), format))?;
        }
        Ok(segment)
    }

    /// `to`가 있는 조각과 그 안의 자리.
    ///
    /// # Errors
    ///
    /// 색인이 끝나기 전의 장이면 [`OpenError::IndexPending`]이다. 나머지는 [`Reader::segment`]와 같다.
    pub fn seek(
        &self,
        session: SessionId,
        to: Target,
    ) -> Result<(Segment, Place), OpenError<D::Error>> {
        let (segment, byte, format) = self.read(session, |segments, source| {
            let format = source.format;
            let start = format.start;
            let byte = match to {
                Target::Chapter(chapter) => {
                    let toc = source.toc.as_deref().ok_or(OpenError::IndexPending)?;
                    let entry = toc.entries.get(chapter).ok_or(OpenError::NoSuchPlace)?;
                    entry.offset
                }
                Target::Byte(byte) => byte,
                Target::Start => start,
                Target::End => {
                    let end = u64::try_from(source.stamp.size).unwrap_or(start);
                    if let Some(last) = segments.prev(end)? {
                        let byte = last.range.end;
                        return Ok((last, byte, format));
                    }
                    start
                }
            };
            Ok((segments.at(byte)?, byte, format))
        })?;
        // 빈 줄뿐인 자리면 옆 조각이 온다.
        let inside = byte.clamp(segment.range.start, segment.range.end);
        let place = segment.place_of(inside).unwrap_or(resume::FIRST);
        self.reading(session, |session| session.remember(segment.clone(), format))?;
        Ok((segment, place))
    }

    /// 책의 목차. 장 색인이 끝나기 전이면 `None`이다.
    ///
    /// # Errors
    ///
    /// 읽는 중인 세션이 아니면 [`OpenError::NoSuchSession`]이다.
    pub fn toc(&self, session: SessionId) -> Result<Option<Arc<Toc>>, OpenError<D::Error>> {
        self.reading(session, |session| session.toc.clone())
    }

    /// 읽는 중인 세션으로 일을 한다.
    fn reading<T>(
        &self,
        session: SessionId,
        work: impl FnOnce(&mut Session<D::Error>) -> T,
    ) -> Result<T, OpenError<D::Error>> {
        match self.sessions().slots.get_mut(&session) {
            Some(Slot::Reading(session)) => Ok(work(session)),
            _ => Err(OpenError::NoSuchSession),
        }
    }

    /// 세션의 원본을 읽는다. 읽는 동안에는 아무것도 잠그지 않는다.
    fn read<T>(
        &self,
        session: SessionId,
        work: impl FnOnce(&mut Segments<'_, File>, &Reading) -> Result<T, OpenError<D::Error>>,
    ) -> Result<T, OpenError<D::Error>> {
        let (path, source, events) = self.reading(session, |session| {
            let source = Reading {
                stamp: session.stamp,
                format: session.format,
                toc: session.toc.clone(),
            };
            (session.path.clone(), source, Arc::clone(&session.events))
        })?;
        let mut file = File::open(&path)?;
        if Stamp::of(&file.metadata()?)? != source.stamp {
            events(Event::FileChanged);
            return Err(OpenError::FileChanged);
        }
        let mut segments = Segments::new(&mut file, source.format, source.toc.as_deref())?;
        work(&mut segments, &source)
    }

    fn sessions(&self) -> MutexGuard<'_, Sessions<D::Error>> {
        self.sessions.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn with_store<T>(
        &self,
        work: impl FnOnce(&mut Store) -> Result<T, StoreError>,
    ) -> Result<T, OpenError<D::Error>> {
        self.dbs.with_store(work).map_err(OpenError::Store)
    }

    /// 읽을 파일을 골라 열고 앞부분을 읽는다.
    fn find_source(&self, book: BookId) -> Result<(Source, File), OpenError<D::Error>> {
        let found = self.with_store(|store| {
            let mut book = book;
            let mut hops = self.sessions().replaced.len();
            while !store.has_book(book)? {
                match self.sessions().replaced.get(&book) {
                    Some(next) if hops > 0 => book = *next,
                    _ => return Ok(None),
                }
                hops -= 1;
            }
            Ok(Some((book, store.book_files(book)?)))
        })?;
        let (book, files) = found.ok_or(OpenError::NoSuchBook)?;
        let missing = missing(&files);
        // 주 경로의 파일이 없으면 있는 대체 경로로 연다.
        let file = files
            .into_iter()
            .find(|file| !missing.contains(&file.id))
            .ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))?;
        Source::read(book, file, missing)
    }

    /// 책을 정해 읽던 곳에서 열고 뒤 작업을 맡긴다. `file`은 `source`의 파일이다.
    ///
    /// 처음 보일 조각을 먼저 읽고 줄을 바꾼다. 읽지 못하면 아무 줄도 바뀌지 않는다. 읽는 동안에는
    /// 저장소를 잠그지 않는다. 네트워크 드라이브는 오래 걸릴 수 있다.
    fn start(
        self: &Arc<Self>,
        jobs: &JobRunner,
        source: &Source,
        file: &mut File,
        pick: Option<Pick>,
        events: &Events<D::Error>,
    ) -> Result<Started, OpenError<D::Error>> {
        let opening = source.opening();
        for _ in 0..MAX_TRIES {
            let seat = match self.with_store(|store| store.preview(&opening, pick))? {
                Settled::Seat(seat) => seat,
                other => return Ok(other.into()),
            };
            let left = source.left.as_ref().filter(|left| left.book == seat.book);
            let chosen = left.map(|left| left.chosen).unwrap_or_default();
            let overrides = chosen.or(seat.overrides);
            let unwrap = overrides.unwrap.unwrap_or(true);
            let format = source.format_with(file, overrides)?;
            let toc = seat
                .verified
                .as_deref()
                .and_then(|file_id| self.cached_toc(file_id, format, unwrap));
            let unsaved = left.and_then(|left| left.position.clone());
            let position = unsaved.as_ref().unwrap_or(&seat.position);
            let (segment, place) = resume::resume(file, format, toc.as_ref(), position)?;
            let byte = segment.byte_at(place).unwrap_or(segment.range.start);
            // 저장한 바이트가 이 글자의 가운데면 저장한 것을 지킨다.
            let kept = if segment.place_of(position.byte) == Some(place) {
                position.byte
            } else {
                byte
            };

            let toc_kind = toc.as_ref().map(|toc| toc.kind);
            let toc = toc.map(Arc::new);
            let group = jobs.group();
            let settled = self.with_store(|store| {
                let Some(settled) = store.settle(&opening, pick, &seat)? else {
                    return Ok(None);
                };
                Ok(Some(match settled {
                    Settled::Seat(seat) => {
                        let first = segment.clone();
                        let confirmed = seat.verified.is_some();
                        if confirmed {
                            store.save_overrides(seat.book, chosen)?;
                        }
                        let session = self.register(source, &seat, first, toc, group, events);
                        if let Some(Slot::Reading(session)) =
                            self.sessions().slots.get_mut(&session)
                        {
                            session.format = format;
                            session.overrides = overrides;
                            if !confirmed {
                                session.chosen = chosen;
                            }
                            session.byte = kept;
                            session.unsaved = unsaved;
                            session.finished = left.is_some_and(|left| left.finished);
                            session.left_work = seat.left_work.clone().filter(|_| pick.is_some());
                        }
                        Ok((session, seat))
                    }
                    other => Err(other),
                }))
            })?;
            let (session, mut seat) = match settled {
                Some(Ok(registered)) => registered,
                Some(Err(other)) => return Ok(other.into()),
                None => continue,
            };

            // 확인된 책이면 이어받은 위치를 바로 쓴다. 실패하면 다음 위치와 함께 다시 쓴다.
            let _ = self.flush();
            if chosen != Overrides::default() {
                self.spawn_rewrite(jobs, session);
            }
            if pick.is_none()
                && let Some(left_work) = seat.left_work.take()
            {
                events(Event::LeftWork(left_work));
            }
            match toc_kind {
                Some(kind) => events(Event::IndexReady(kind)),
                None => self.spawn_index(session, events),
            }
            return Ok(Started::Ready(Box::new(Ready {
                byte,
                size: u64::try_from(source.stamp.size).unwrap_or(0),
                last_opened_at: seat.before.last_opened_at(),
                resumed: (byte > source.start.byte)
                    .then(|| seat.before.last_visit())
                    .flatten(),
                session,
                book: seat.book,
                title: seat.title,
                encoding: format.encoding,
                unwrap,
                suspect: source.suspect && overrides.encoding.is_none(),
                segment,
                place,
            })));
        }
        Ok(Started::Moved)
    }

    /// 정해진 책의 세션을 넣는다. 저장소를 잠근 채로 부른다.
    fn register(
        &self,
        source: &Source,
        seat: &Seat,
        first: Segment,
        toc: Option<Arc<Toc>>,
        jobs: JobGroup,
        events: &Events<D::Error>,
    ) -> SessionId {
        let mut sessions = self.sessions();
        if seat.deleted_opened {
            sessions.replaced.insert(source.book, seat.book);
        }
        // 같은 파일을 이미 읽는 세션이 있으면 그 세션이 열기 전의 값이 진짜 값이다.
        let before = sessions
            .before(seat.book, source.file)
            .unwrap_or_else(|| seat.before.clone());
        let slot = Slot::Reading(Box::new(Session {
            book: seat.book,
            file: source.file,
            path: source.path.clone(),
            stamp: source.stamp,
            aux: source.aux,
            format: source.format,
            detected: source.format.encoding,
            overrides: Overrides::default(),
            chosen: Overrides::default(),
            byte: first.range.start,
            file_id: seat.verified.clone(),
            toc,
            before: Some(before),
            left_work: None,
            confirmed: seat.verified.is_some(),
            unsaved: None,
            finished: false,
            sent: VecDeque::from([first]),
            events: Arc::clone(events),
            jobs,
            search: None,
            search_order: 0,
        }));
        let session = sessions.next_id();
        sessions.slots.insert(session, slot);
        session
    }

    /// 색인을 뒤 작업으로 맡긴다. 책을 확인하지 않았으면 전체 해시도 함께 구한다.
    fn spawn_index(self: &Arc<Self>, session: SessionId, events: &Events<D::Error>) {
        let reader = Arc::clone(self);
        let events = Arc::clone(events);
        if let Some(Slot::Reading(reading)) = self.sessions().slots.get(&session) {
            let task = Task {
                session,
                file: reading.file,
                path: reading.path.clone(),
                stamp: reading.stamp,
                format: reading.format,
                unwrap: reading.unwrap(),
                aux: reading.aux,
                verified: reading.file_id.clone(),
            };
            reading
                .jobs
                .spawn(move |cancel| reader.run(&task, cancel, &events));
        }
    }

    /// 저장해 둔 장 색인. 읽지 못하면 다시 만들면 된다.
    fn cached_toc(&self, file_id: &[u8], format: Format, unwrap: bool) -> Option<Toc> {
        let read = |cache: &mut Cache| cache.index(index_key(file_id, format, unwrap));
        self.dbs.with_cache(read).ok().flatten()
    }

    /// 뒤 작업: 색인을 만들며 전체 해시를 구하고 책을 확인한다.
    fn run(&self, task: &Task, cancel: &Cancel, events: &Events<D::Error>) {
        let failed = |error| {
            self.tell_left_work(task.session, events);
            // 닫힌 세션은 알릴 것이 없다.
            if let Ok(false) = self.reading(task.session, |session| session.confirmed) {
                events(Event::PositionNotSaved);
            }
            events(Event::JobFailed(error));
        };
        let _notice = PanicNotice(&failed);
        let mut stale = None;
        match self.index_and_identify(task, cancel, events, &mut stale) {
            Ok(()) => {}
            Err(_) if cancel.is_cancelled() => {}
            Err(OpenError::FileChanged) => {
                self.tell_left_work(task.session, events);
                events(Event::FileChanged);
            }
            Err(error) => failed(Some(error)),
        }
        // 목차를 기다리게 하지 않는다. 그사이 닫았어도 저장한 인코딩은 새것이라 글을 맞춘다.
        if let Some(source) = stale {
            self.rewrite_snippets(&source, events);
        }
    }

    /// 고른 책이 맞았거나 끝내 확인하지 못했으면 고른 대로 알린다.
    fn tell_left_work(&self, session: SessionId, events: &Events<D::Error>) {
        let left_work = self.reading(session, |session| session.left_work.take());
        if let Ok(Some(left_work)) = left_work {
            events(Event::LeftWork(left_work));
        }
    }

    /// 확인을 기다리던 인코딩이나 줄 잇기를 썼으면 북마크의 글을 고칠 책을 `stale`에 적는다.
    fn index_and_identify(
        &self,
        task: &Task,
        cancel: &Cancel,
        events: &Events<D::Error>,
        stale: &mut Option<TextSource>,
    ) -> Result<(), OpenError<D::Error>> {
        if cancel.is_cancelled() {
            return Ok(());
        }
        let mut file = File::open(&task.path)?;
        if Stamp::of(&file.metadata()?)? != task.stamp {
            return Err(OpenError::FileChanged);
        }
        let mut hasher = task.verified.is_none().then(FileHasher::default);
        let toc = build_index(
            &mut file,
            task.format,
            cancel,
            |block| {
                if let Some(hasher) = &mut hasher {
                    hasher.update(block);
                }
            },
            |progress| events(Event::IndexProgress(progress)),
        )?;
        let Some(toc) = toc else { return Ok(()) };
        // 읽는 동안 고쳤거나 다른 파일로 바꿨으면 해시와 색인이 지금 파일의 것이 아니다.
        if Stamp::read(&task.path)? != task.stamp {
            return Err(OpenError::FileChanged);
        }

        let full = hasher.map(|hasher| hasher.finish());
        if let Some(full) = &full {
            let Some(checked) = self.identify(task, full, cancel)? else {
                return Ok(());
            };
            *stale = checked.stale;
            // 확인하는 동안 읽은 위치를 이제 쓴다. 쓰지 못하면 다음 위치와 함께 다시 쓴다.
            let _ = self.flush();
            self.report(task.session, checked.identified, events);
        }
        let file_id = full.as_ref().map(Digest::as_bytes);
        if let Some(file_id) = file_id.or(task.verified.as_deref()) {
            let key = index_key(file_id, task.format, task.unwrap);
            let save = |cache: &mut Cache| cache.save_index(key, &toc);
            // 저장하지 못해도 이번에는 만든 색인을 쓰고, 다음에 다시 만든다.
            let _ = self.dbs.with_cache(save);
        }
        let kind = toc.kind;
        match self.sessions().slots.get_mut(&task.session) {
            // 읽는 방법을 바꾸면 이 작업을 취소하고 새 작업이 새 목차를 만든다.
            Some(Slot::Reading(session)) if !cancel.is_cancelled() => {
                session.toc = Some(Arc::new(toc));
            }
            _ => return Ok(()),
        }
        events(Event::IndexReady(kind));
        Ok(())
    }

    /// 전체 해시로 책을 확인하고 세션의 책을 맞춘다. 닫혔으면 아무것도 바꾸지 않고 `None`이다.
    ///
    /// 해시하는 동안 다른 세션이 파일을 다른 책으로 옮겼으면 그 책의 파일로 보고 확인한다.
    fn identify(
        &self,
        task: &Task,
        full: &Digest,
        cancel: &Cancel,
    ) -> Result<Option<Checked>, OpenError<D::Error>> {
        // 파일이 있는지는 저장소를 잠그지 않고 본다. 네트워크 드라이브는 오래 걸릴 수 있다.
        let Some(book) = self.book(task.session) else {
            return Ok(None);
        };
        let files = self.with_store(|store| {
            let owner = store.owner(task.file)?.unwrap_or(book);
            let mut files = store.book_files(owner)?;
            files.extend(store.files_with_id(full)?);
            Ok(files)
        })?;
        let missing = missing(&files);

        self.with_store(|store| {
            let mut sessions = self.sessions();
            let session = match sessions.slots.get(&task.session) {
                Some(Slot::Reading(session)) if !cancel.is_cancelled() => session,
                _ => return Ok(None),
            };
            let file = session.file;
            let book = store.owner(file)?.unwrap_or(session.book);
            let mut before = if book == session.book {
                session.before.clone()
            } else {
                sessions.before(book, file)
            };
            let unsaved = session.unsaved.clone().filter(|_| book == session.book);
            let chosen = session.chosen;
            if let Some(before) = &mut before {
                before.read_to.clone_from(&unsaved);
            }
            let identified = store.identify(
                &Hashed {
                    book,
                    file,
                    stamp: task.stamp,
                    full,
                    aux: &task.aux,
                    before: before.as_ref(),
                    missing: &missing,
                },
                chosen,
            )?;
            if let Some(Slot::Reading(session)) = sessions.slots.get_mut(&task.session) {
                session.book = book;
                session.before = None;
                session.confirmed = true;
                session.file_id = Some(full.as_bytes().to_vec());
                session.chosen = Overrides::default();
                session.unsaved = unsaved;
            }
            if let Identified::Merged { into, deleted, .. } = &identified {
                sessions.redirect(book, file, *into, *deleted);
            }
            let stale = match sessions.slots.get(&task.session) {
                Some(Slot::Reading(session)) if chosen != Overrides::default() => {
                    session.text_source(task.session)
                }
                _ => None,
            };
            Ok(Some(Checked { identified, stale }))
        })
    }

    fn report(&self, session: SessionId, identified: Identified, events: &Events<D::Error>) {
        let Some(book) = self.book(session) else {
            return;
        };
        if identified != Identified::Gone {
            self.tell_left_work(session, events);
        }
        let identity = match identified {
            Identified::Same => Identity::Same { book },
            Identified::NewEdition => Identity::NewEdition { book },
            Identified::Merged {
                into,
                saved_byte,
                left_work,
                ..
            } => {
                if let Some(left_work) = left_work {
                    events(Event::LeftWork(left_work));
                }
                Identity::Merged {
                    book: into,
                    saved_byte,
                }
            }
            Identified::Gone => return,
        };
        events(Event::Identity(identity));
    }
}

impl From<Settled> for Started {
    /// 책을 정하지 못한 까닭.
    fn from(settled: Settled) -> Self {
        match settled {
            Settled::Choose(candidates) => Self::Choose(candidates),
            Settled::NotCandidate => Self::NotCandidate,
            Settled::Moved | Settled::Seat(_) => Self::Moved,
        }
    }
}

impl Source {
    fn opening(&self) -> Opening<'_> {
        Opening {
            book: self.book,
            file: self.file,
            stamp: self.stamp,
            aux: &self.aux,
            start: &self.start,
            missing: &self.missing,
        }
    }

    /// 고른 것을 따라 읽는 방법.
    fn format_with(&self, file: &mut File, overrides: Overrides) -> io::Result<Format> {
        format::read(file, self.format, overrides)
    }

    /// 알아낸 뒤로 바뀌지 않은 파일을 다시 연다.
    fn reopen<E>(&self) -> Result<File, OpenError<E>> {
        let file = File::open(&self.path)?;
        if Stamp::of(&file.metadata()?)? != self.stamp {
            return Err(OpenError::FileChanged);
        }
        Ok(file)
    }

    fn read<E>(
        book: BookId,
        file: BookFile,
        missing: Vec<PathId>,
    ) -> Result<(Self, File), OpenError<E>> {
        let BookFile { id, path } = file;
        let Start {
            mut file,
            stamp,
            head,
            found,
        } = Start::read(&path)?;
        let format = Format::read(&mut file, found.encoding, found.bom_len)?;
        let first = Segments::new(&mut file, format, None)?.at(format.start)?;
        let source = Self {
            book,
            file: id,
            path,
            stamp,
            format,
            aux: aux_hash(&head),
            start: position_at(&first, resume::FIRST).unwrap_or(Position {
                byte: format.start,
                anchor: Redacted::new(String::new()),
            }),
            missing,
            suspect: found.is_suspect(),
            left: None,
        };
        Ok((source, file))
    }
}

/// 연 파일과 그 앞부분에서 알아낸 것.
pub(crate) struct Start {
    file: File,
    pub(crate) stamp: Stamp,
    head: Vec<u8>,
    found: Detection,
}

impl Start {
    /// 파일을 읽기 전용으로 열어 읽을 수 있는 텍스트인지 본다.
    pub(crate) fn read<E>(path: &Path) -> Result<Self, OpenError<E>> {
        // Windows는 폴더를 열면 권한 오류를 내서 먼저 가른다.
        if !fs::metadata(path)?.is_file() {
            return Err(OpenError::NotText);
        }
        let mut file = File::open(path)?;
        let stamp = Stamp::of(&file.metadata()?)?;
        let head = read_head(&mut file)?;
        if head.is_empty() {
            return Err(OpenError::EmptyFile);
        }
        let found = detect(&head, &mut file).map_err(|error| match error {
            DetectError::NotText => OpenError::NotText,
            DetectError::Io(error) => OpenError::File(error),
        })?;
        Ok(Self {
            file,
            stamp,
            head,
            found,
        })
    }
}

/// 뒤 작업이 패닉하면 알린다. 패닉 자체는 `JobRunner`가 잡는다.
struct PanicNotice<'a, E>(&'a dyn Fn(Option<OpenError<E>>));

impl<E> Drop for PanicNotice<'_, E> {
    fn drop(&mut self) {
        if thread::panicking() {
            (self.0)(None);
        }
    }
}

fn index_key(file_id: &[u8], format: Format, unwrap: bool) -> IndexKey<'_> {
    IndexKey {
        file_id,
        encoding: format.encoding.name(),
        unwrap,
    }
}

/// 파일이 없는 경로. 권한이 없거나 잠긴 파일은 있는 것으로 본다.
fn missing(files: &[BookFile]) -> Vec<PathId> {
    let is_missing = |path: &Path| matches!(path.try_exists(), Ok(false));
    files
        .iter()
        .filter(|file| is_missing(&file.path))
        .map(|file| file.id)
        .collect()
}
