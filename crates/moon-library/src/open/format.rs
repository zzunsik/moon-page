//! 책을 읽는 방법 바꾸기: 인코딩(OPEN-07)과 하드 랩 풀기(OPEN-08).
//!
//! 원본과 저장한 바이트는 그대로 두고 글만 다시 만든다. 읽던 위치의 앵커와 북마크의 글은 새 글로 바꾼다.
//! 고른 것은 읽던 위치처럼 어느 책의 파일인지 확인한 뒤에 책 줄에 쓴다.

use std::collections::VecDeque;
use std::fs::File;
use std::io::{self, Read, Seek};
use std::path::PathBuf;
use std::sync::Arc;

use encoding_rs::Encoding;
use moon_text::encoding::CHOICES;
use moon_text::preview::first_lines;
use moon_text::scan::Format;
use moon_text::segment::{Place, Segment, Segments};

use super::bookmark::snippet;
use super::{Databases, Event, Events, OpenError, Reader, Session, SessionId, Slot, resume};
use crate::jobs::JobRunner;
use crate::redact::Redacted;
use crate::store::{BookId, Overrides, Position, Stamp};

/// 북마크의 글을 이만큼 만들 때마다 저장한다.
const REWRITTEN_AT_ONCE: usize = 50;

/// 고를 수 있는 인코딩과, 그것으로 읽은 첫 몇 줄.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EncodingPreview {
    pub encoding: &'static Encoding,
    pub lines: Redacted<Vec<String>>,
}

/// 바꾸기 전의 세션.
struct Current<E> {
    path: PathBuf,
    stamp: Stamp,
    format: Format,
    overrides: Overrides,
    file_id: Option<Vec<u8>>,
    byte: u64,
    events: Events<E>,
}

/// 북마크의 글을 다시 만들 책과 원본.
pub(super) struct TextSource {
    session: SessionId,
    book: BookId,
    file_id: Vec<u8>,
    path: PathBuf,
    stamp: Stamp,
    /// 본문이 시작하는 바이트.
    start: u64,
    detected: &'static Encoding,
}

/// 저장소와 세션을 잠그고 한 일.
enum Applied {
    /// 이미 그렇게 읽고 있다.
    Same,
    Changed,
    /// 그사이 책을 확인했거나 다른 것을 바꿨다.
    Moved,
}

impl<D: Databases> Reader<D> {
    /// 고를 수 있는 인코딩마다 첫 몇 줄을 읽는다. 아무것도 바꾸지 않는다.
    ///
    /// # Errors
    ///
    /// 원본이 바뀌었으면 [`OpenError::FileChanged`]다.
    pub fn encoding_previews(
        &self,
        session: SessionId,
    ) -> Result<Vec<EncodingPreview>, OpenError<D::Error>> {
        let (current, choices) =
            self.reading(session, |session| (session.current(), session.choices()))?;
        let mut file = open_unchanged(&current)?;
        let lines = first_lines(&mut file, current.format.start, current.byte, &choices)?;
        let previews = choices.into_iter().zip(lines);
        Ok(previews
            .map(|(encoding, lines)| EncodingPreview {
                encoding,
                lines: Redacted::new(lines),
            })
            .collect())
    }

    /// `encoding`(이름)으로 읽는다. 읽던 바이트가 든 조각과 그 안의 자리를 돌려준다.
    ///
    /// 지금 쓰는 인코딩을 골라도 고른 것으로 저장한다. 그러면 다시 열 때 깨짐을 의심하지 않는다.
    ///
    /// # Errors
    ///
    /// [`Reader::encoding_previews`]에 없는 이름이면 [`OpenError::NoSuchEncoding`]이다. 원본을 읽지 못하거나
    /// 저장하지 못해도 오류고, 그때는 아무것도 바꾸지 않는다.
    pub fn set_encoding(
        self: &Arc<Self>,
        jobs: &JobRunner,
        session: SessionId,
        encoding: &str,
    ) -> Result<(Segment, Place), OpenError<D::Error>> {
        let choices = self.reading(session, |session| session.choices())?;
        let encoding = choices.into_iter().find(|one| one.name() == encoding);
        let chosen = Overrides {
            encoding: Some(encoding.ok_or(OpenError::NoSuchEncoding)?),
            unwrap: None,
        };
        self.change(jobs, session, chosen)
    }

    /// 하드 랩을 풀지 정한다. 풀지 않으면 원본의 줄 하나가 문단 하나다.
    ///
    /// # Errors
    ///
    /// [`Reader::set_encoding`]과 같다.
    pub fn set_unwrap(
        self: &Arc<Self>,
        jobs: &JobRunner,
        session: SessionId,
        unwrap: bool,
    ) -> Result<(Segment, Place), OpenError<D::Error>> {
        let chosen = Overrides {
            encoding: None,
            unwrap: Some(unwrap),
        };
        self.change(jobs, session, chosen)
    }

    fn change(
        self: &Arc<Self>,
        jobs: &JobRunner,
        session: SessionId,
        chosen: Overrides,
    ) -> Result<(Segment, Place), OpenError<D::Error>> {
        loop {
            let current = self.reading(session, |session| session.current())?;
            let overrides = chosen.or(current.overrides);
            let unwrap = overrides.unwrap.unwrap_or(true);
            let mut file = open_unchanged(&current)?;
            let format = read(&mut file, current.format, overrides)?;
            let toc = current
                .file_id
                .as_deref()
                .and_then(|file_id| self.cached_toc(file_id, format, unwrap));
            let mut segments = Segments::new(&mut file, format, toc.as_ref())?;
            let (segment, place) = resume::open_at(&mut segments, current.byte)?;

            let toc_kind = toc.as_ref().map(|toc| toc.kind);
            let mut rewrites = false;
            let applied = self.with_store(|store| {
                let mut sessions = self.sessions();
                let Some(Slot::Reading(reading)) = sessions.slots.get_mut(&session) else {
                    return Ok(None);
                };
                if !reading.is_still(&current) {
                    return Ok(Some(Applied::Moved));
                }
                if reading.confirmed {
                    let before = store.overrides(reading.book)?;
                    store.save_overrides(reading.book, chosen)?;
                    // 다른 창에서 다르게 읽을 수 있어 세션이 아니라 저장한 것끼리 견준다.
                    rewrites = reading.reads(before) != reading.reads(chosen.or(before));
                } else {
                    reading.chosen = chosen.or(reading.chosen);
                }
                let same = format == reading.format && unwrap == reading.unwrap();
                // 저장된 것과 다르게 읽는 동안 넣은 북마크의 글은 이 세션의 옛 글이다.
                rewrites |= reading.confirmed && !same;
                reading.overrides = overrides;
                if same {
                    reading.remember(segment.clone(), format);
                    return Ok(Some(Applied::Same));
                }
                reading.format = format;
                reading.toc = toc.map(Arc::new);
                // 옛 글의 조각으로는 새 글의 자리를 찾을 수 없다.
                reading.sent = VecDeque::from([segment.clone()]);
                // 다시 열 때 옛 글을 찾아 다른 곳으로 가지 않게 앵커도 바꾼다.
                reading.unsaved = Some(Position {
                    byte: reading.byte,
                    anchor: resume::anchor_at(&segment, place),
                });
                // 앞의 작업은 취소된다.
                reading.jobs = jobs.group();
                // 하던 검색도 끊는다. 옛 글에서 찾은 것이다.
                reading.search = None;
                Ok(Some(Applied::Changed))
            })?;
            let applied = applied.ok_or(OpenError::NoSuchSession)?;
            if rewrites {
                self.spawn_rewrite(jobs, session);
            }
            match applied {
                Applied::Moved => continue,
                Applied::Same => {}
                Applied::Changed => {
                    self.write_soon();
                    match toc_kind {
                        Some(kind) if current.file_id.is_some() => {
                            (current.events)(Event::IndexReady(kind));
                        }
                        _ => self.spawn_index(session, &current.events),
                    }
                }
            }
            return Ok((segment, place));
        }
    }

    /// 북마크의 글을 뒤에서 고친다. 책을 확인하기 전이면 확인한 뒤에 고친다.
    pub(super) fn spawn_rewrite(self: &Arc<Self>, jobs: &JobRunner, session: SessionId) {
        let source = self.reading(session, |reading| {
            (reading.text_source(session), Arc::clone(&reading.events))
        });
        if let Ok((Some(source), events)) = source {
            let reader = Arc::clone(self);
            jobs.spawn(move || reader.rewrite_snippets(&source, &events));
        }
    }

    /// 북마크의 글을 책에 저장한 읽는 방법으로 다시 만든다. 오래 걸릴 수 있어 뒤 작업에서 부른다.
    ///
    /// 도는 동안 읽는 방법을 또 바꾸면 멈춘다. 그때 맡긴 작업이 처음부터 다시 만든다. 책을 닫아도
    /// 끝까지 한다. 실패하면 옛 글이 남을 뿐이고 바이트는 그대로다.
    pub(super) fn rewrite_snippets(&self, source: &TextSource, events: &Events<D::Error>) {
        // 실패해도 앞의 묶음은 바꿨을 수 있다.
        let changed = self.try_rewrite_snippets(source).unwrap_or(true);
        if changed && self.book(source.session).is_some() {
            events(Event::BookmarksChanged);
        }
    }

    /// 바꾼 글이 있으면 `true`다.
    fn try_rewrite_snippets(&self, source: &TextSource) -> Result<bool, OpenError<D::Error>> {
        let book = source.book;
        let found = self.with_store(|store| store.bookmarks_to_rewrite(book))?;
        let Some((basis, bookmarks)) = found else {
            return Ok(false);
        };
        if bookmarks.is_empty() || basis.file_id.as_ref() != Some(&source.file_id) {
            return Ok(false);
        }
        let mut file = File::open(&source.path)?;
        let start = usize::try_from(source.start).map_err(io::Error::other)?;
        let format = Format::read(&mut file, source.detected, start)?;
        let format = read(&mut file, format, basis.overrides)?;
        let mut last: Option<Segment> = None;
        let mut any = false;
        // 나눠 저장해 저장소를 오래 잠그지 않고, 읽는 방법을 또 바꿨는지 자주 본다.
        for bookmarks in bookmarks.chunks(REWRITTEN_AT_ONCE) {
            let mut snippets = Vec::new();
            let mut segments = Segments::new(&mut file, format, None)?;
            for bookmark in bookmarks {
                // 책에 나오는 차례라 같은 조각에 든 것이 이어진다.
                let segment = match last.take() {
                    Some(segment) if segment.range.contains(&bookmark.byte) => segment,
                    _ => segments.at(bookmark.byte)?,
                };
                if let Some(place) = segment.place_of(bookmark.byte) {
                    let text = snippet(&segment, place);
                    if text != bookmark.snippet {
                        snippets.push((bookmark.id, text));
                    }
                }
                last = Some(segment);
            }
            // 읽는 동안 고친 파일의 글은 쓰지 않는다. 읽기 화면이 따로 알린다.
            if Stamp::of(&file.metadata()?)? != source.stamp
                || !self.with_store(|store| store.save_snippets(book, &basis, &snippets))?
            {
                break;
            }
            any |= !snippets.is_empty();
        }
        Ok(any)
    }
}

impl<E> Session<E> {
    /// 하드 랩을 푸는지.
    pub(super) fn unwrap(&self) -> bool {
        self.overrides.unwrap.unwrap_or(true)
    }

    /// `overrides`면 어떻게 읽는지.
    fn reads(&self, overrides: Overrides) -> (&'static Encoding, bool) {
        let encoding = overrides.encoding.unwrap_or(self.detected);
        (encoding, overrides.unwrap.unwrap_or(true))
    }

    /// 책을 확인하기 전이면 `None`이다.
    pub(super) fn text_source(&self, session: SessionId) -> Option<TextSource> {
        Some(TextSource {
            session,
            book: self.book,
            file_id: self.file_id.clone()?,
            path: self.path.clone(),
            stamp: self.stamp,
            start: self.format.start,
            detected: self.detected,
        })
    }

    fn current(&self) -> Current<E> {
        Current {
            path: self.path.clone(),
            stamp: self.stamp,
            format: self.format,
            overrides: self.overrides,
            file_id: self.file_id.clone(),
            byte: self.byte,
            events: Arc::clone(&self.events),
        }
    }

    fn is_still(&self, before: &Current<E>) -> bool {
        (self.format, self.overrides, &self.file_id)
            == (before.format, before.overrides, &before.file_id)
    }

    /// 고를 수 있는 인코딩. 감지한 것과 지금 쓰는 것은 늘 든다.
    fn choices(&self) -> Vec<&'static Encoding> {
        let mut choices = CHOICES.to_vec();
        for encoding in [self.detected, self.format.encoding] {
            if !choices.contains(&encoding) {
                choices.push(encoding);
            }
        }
        choices
    }
}

/// `format`을 고른 것에 맞춰 바꾼다. 본문이 시작하는 바이트는 그대로다. BOM은 어떤 인코딩을 골라도 본문이 아니다.
pub(super) fn read(
    file: &mut (impl Read + Seek),
    format: Format,
    overrides: Overrides,
) -> io::Result<Format> {
    if overrides == Overrides::default() {
        return Ok(format);
    }
    let encoding = overrides.encoding.unwrap_or(format.encoding);
    let start = usize::try_from(format.start).map_err(io::Error::other)?;
    let format = Format::read(file, encoding, start)?;
    Ok(if overrides.unwrap == Some(false) {
        format.keep_lines()
    } else {
        format
    })
}

/// 열 때와 같은 원본을 연다. 바뀌었으면 화면에도 알린다.
fn open_unchanged<E>(current: &Current<E>) -> Result<File, OpenError<E>> {
    let file = File::open(&current.path)?;
    if Stamp::of(&file.metadata()?)? != current.stamp {
        (current.events)(Event::FileChanged);
        return Err(OpenError::FileChanged);
    }
    Ok(file)
}
