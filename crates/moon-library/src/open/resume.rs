//! 읽던 위치에서 이어 읽기. 위치가 어긋났으면 앵커 글로 바로잡는다(`docs/architecture.md` 4.4절).

use std::io::{self, Read, Seek};

use moon_text::chapter::Toc;
use moon_text::scan::Format;
use moon_text::segment::{Place, Segment, Segments};

use crate::redact::Redacted;
use crate::store::Position;

pub(super) const FIRST: Place = Place {
    paragraph: 0,
    unit: 0,
};

/// 앵커 글의 길이(글자).
const ANCHOR_CHARS: usize = 40;
/// 앵커 글을 찾는 범위. 저장된 바이트의 앞뒤로 이만큼 본다.
const SEARCH_BYTES: u64 = 64 * 1024;

/// 조각 안의 자리를 저장할 위치로 바꾼다. 없는 자리면 `None`이다.
#[must_use]
pub fn position_at(segment: &Segment, place: Place) -> Option<Position> {
    Some(Position {
        byte: segment.byte_at(place)?,
        anchor: anchor_at(segment, place),
    })
}

/// 그 자리에서 시작하는 앵커 글.
pub(super) fn anchor_at(segment: &Segment, place: Place) -> Redacted<String> {
    let text = text_from(segment, place);
    Redacted::new(text.chars().take(ANCHOR_CHARS).collect())
}

/// `position`을 포함한 조각과 그 안의 자리.
pub(super) fn resume(
    file: &mut (impl Read + Seek),
    format: Format,
    toc: Option<&Toc>,
    position: &Position,
) -> io::Result<(Segment, Place)> {
    let mut segments = Segments::new(file, format, toc)?;
    let (segment, place) = open_at(&mut segments, position.byte)?;
    let anchor = position.anchor.expose();
    let text = text_from(&segment, place);
    // 조각이 나뉜 자리가 달라졌으면 문단의 남은 글이 앵커보다 짧을 수 있다.
    if text.starts_with(anchor) || (!text.is_empty() && anchor.starts_with(&text)) {
        return Ok((segment, place));
    }
    match find_anchor(&mut segments, position.byte, anchor)? {
        Some(byte) => open_at(&mut segments, byte),
        None => Ok((segment, place)),
    }
}

pub(super) fn open_at<R: Read + Seek>(
    segments: &mut Segments<'_, R>,
    byte: u64,
) -> io::Result<(Segment, Place)> {
    let segment = segments.at(byte)?;
    // 빈 줄뿐인 자리면 옆 조각이 온다.
    let inside = byte.clamp(segment.range.start, segment.range.end);
    let place = segment.place_of(inside).unwrap_or(FIRST);
    Ok((segment, place))
}

/// `byte`에서 가장 가까운 앵커 글의 위치.
fn find_anchor<R: Read + Seek>(
    segments: &mut Segments<'_, R>,
    byte: u64,
    anchor: &str,
) -> io::Result<Option<u64>> {
    let mut nearest: Option<u64> = None;
    let mut segment = Some(segments.at(byte.saturating_sub(SEARCH_BYTES))?);
    while let Some(current) = segment.filter(|one| one.range.start <= byte + SEARCH_BYTES) {
        for (index, paragraph) in current.paragraphs.iter().enumerate() {
            for (at, _) in paragraph.text.match_indices(anchor) {
                let place = Place {
                    paragraph: index,
                    unit: paragraph.text[..at].encode_utf16().count(),
                };
                nearest = current
                    .byte_at(place)
                    .into_iter()
                    .chain(nearest)
                    .filter(|found| found.abs_diff(byte) <= SEARCH_BYTES)
                    .min_by_key(|found| found.abs_diff(byte));
            }
        }
        segment = segments.next(current.range.end)?;
    }
    Ok(nearest)
}

/// `place`부터 문단 끝까지의 글.
fn text_from(segment: &Segment, place: Place) -> String {
    let Some(paragraph) = segment.paragraphs.get(place.paragraph) else {
        return String::new();
    };
    let units: Vec<u16> = paragraph.text.encode_utf16().skip(place.unit).collect();
    String::from_utf16_lossy(&units)
}
