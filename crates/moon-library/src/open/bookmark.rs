//! 북마크(MARK-01). 원본 바이트와 그 자리의 글을 저장소에만 쓴다(MARK-03).

use moon_text::segment::{Place, Segment};

use super::{Databases, OpenError, Reader, SessionId};
use crate::redact::Redacted;
use crate::store::{BookId, Bookmark, BookmarkId};

/// 목록에서 알아볼 수 있게 저장하는 글의 길이(글자).
const SNIPPET_CHARS: usize = 40;

impl<D: Databases> Reader<D> {
    /// 화면의 자리에 북마크를 더한다. `segment`는 조각이 시작하는 바이트다. 같은 바이트에 이미 있으면
    /// 그것을 돌려준다.
    ///
    /// 책을 확인하기 전에도 바로 쓴다. 다른 책의 파일로 밝혀져 합치면 그 책으로 따라간다.
    ///
    /// # Errors
    ///
    /// [`Reader::save_position`]과 같다.
    pub fn add_bookmark(
        &self,
        session: SessionId,
        segment: u64,
        place: Place,
    ) -> Result<Bookmark, OpenError<D::Error>> {
        let format = self.reading(session, |session| session.format)?;
        let (byte, snippet) = self.in_segment(session, segment, |shown| {
            Some((shown.byte_at(place)?, snippet(shown, place)))
        })?;
        self.with_store(|store| {
            let now = self.reading(session, |session| (session.book, session.format));
            Ok(match now {
                // 그사이 읽는 방법을 바꿨으면 옛 글이고, 뒤에서 고칠 목록에도 들지 못했다.
                Ok((_, now)) if now != format => Err(OpenError::NoSuchPlace),
                Ok((book, _)) => Ok(store.add_bookmark(book, byte, &snippet)?),
                Err(error) => Err(error),
            })
        })?
    }

    /// 책의 북마크. 책에 나오는 차례다.
    ///
    /// # Errors
    ///
    /// 저장소를 읽지 못하면 오류다.
    pub fn bookmarks(&self, book: BookId) -> Result<Vec<Bookmark>, OpenError<D::Error>> {
        self.with_store(|store| store.bookmarks(book))
    }

    /// 북마크를 지운다. 이미 없으면 아무것도 하지 않는다.
    ///
    /// # Errors
    ///
    /// 저장소에 쓰지 못하면 오류다.
    pub fn remove_bookmark(&self, bookmark: BookmarkId) -> Result<(), OpenError<D::Error>> {
        self.with_store(|store| store.remove_bookmark(bookmark))
    }

    /// 원본 바이트마다 `segment`에서 시작하는 조각 안의 자리.
    ///
    /// # Errors
    ///
    /// 하나라도 그 조각 밖이면 [`OpenError::NoSuchPlace`]다. 나머지는 [`Reader::save_position`]과 같다.
    pub fn places(
        &self,
        session: SessionId,
        segment: u64,
        bytes: &[u64],
    ) -> Result<Vec<Place>, OpenError<D::Error>> {
        self.in_segment(session, segment, |shown| {
            bytes.iter().map(|byte| shown.place_of(*byte)).collect()
        })
    }
}

/// `place`부터의 글. 조각의 끝이라 모자라면 앞의 글로 채운다.
pub(super) fn snippet(segment: &Segment, place: Place) -> Redacted<String> {
    let mut text: Vec<char> = Vec::new();
    let mut at = 0;
    for (index, paragraph) in segment.paragraphs.iter().enumerate() {
        if index > 0 {
            text.push(' ');
        }
        if index == place.paragraph {
            let mut units = 0;
            let before = paragraph.text.chars().take_while(|c| {
                units += c.len_utf16();
                units <= place.unit
            });
            at = text.len() + before.count();
        }
        text.extend(paragraph.text.chars());
    }
    let end = text.len().min(at + SNIPPET_CHARS);
    let start = at.min(end.saturating_sub(SNIPPET_CHARS));
    let snippet: String = text[start..end].iter().collect();
    Redacted::new(snippet.trim().to_owned())
}
