//! 바이트 범위를 읽어 문단 목록과 위치 대응표를 만든다.
//!
//! 조각의 크기와 경계는 `docs/architecture.md` 4.1절, 위치 변환은 4.4절이다.

use std::io::{self, Read, Seek, SeekFrom};
use std::iter::Peekable;
use std::ops::Range;

use encoding_rs::{Decoder, DecoderResult, Encoding, UTF_8};

use crate::chapter::{Toc, TocKind, heading};
use crate::encoding::decode;
use crate::paragraph::{Boundaries, Paragraph as Joined, is_blank, paragraphs};
use crate::scan::{Format, find_newline, is_utf16};

/// 조각 하나의 상한(디코드한 글자 수, 줄바꿈 포함).
pub const MAX_CHARS: usize = 43_000;

/// 조각을 만들려고 한 번에 읽는 바이트. 한글로 약 43,000자다.
const UTF8_WINDOW: u64 = 128 * 1024;
const TWO_BYTE_WINDOW: u64 = 86 * 1024;

/// 여러 바이트 글자의 최대 길이.
const MAX_CHAR_LEN: u64 = 4;

/// 원본의 바이트 범위 하나를 문단으로 나눈 것.
#[derive(Debug, Clone)]
pub struct Segment {
    /// 원본에서의 범위. 보통 줄머리에서 시작하고, 상한보다 긴 줄을 나눴을 때만 줄 중간이다.
    pub range: Range<u64>,
    /// 목차에서 몇 번째 항목인지. 목차가 없거나 첫 항목보다 앞이면 `None`이다.
    pub chapter: Option<usize>,
    /// 상한보다 긴 줄을 나눈 곳에서 시작한다. 첫 문단은 앞 조각의 마지막 문단에서 이어진다.
    pub continued: bool,
    pub paragraphs: Vec<Paragraph>,
    source: Source,
}

/// 화면에 그릴 문단.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Paragraph {
    /// 첫 글자의 원본 바이트.
    pub byte: u64,
    pub text: String,
    /// 장 제목이다.
    pub heading: bool,
}

/// 조각 안의 자리.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Place {
    /// 조각 안 문단 번호.
    pub paragraph: usize,
    /// 문단 안 글자 위치. JS 문자열처럼 UTF-16 단위로 센다.
    pub unit: usize,
}

/// 위치 대응표. 디코드한 글, 줄마다의 원본 위치, 문단을 이룬 줄 조각을 들고 있다.
#[derive(Debug, Clone)]
pub(crate) struct Source {
    encoding: &'static Encoding,
    raw: Vec<u8>,
    decoded: Decoded,
    pub joined: Vec<Joined>,
}

/// 줄마다 따로 디코드해 LF로 이은 글. 줄 단위로 나눠 두면 원본 위치를 줄 하나 안에서만 찾으면 된다.
#[derive(Debug, Clone)]
struct Decoded {
    text: String,
    lines: Vec<Line>,
}

#[derive(Debug, Clone)]
struct Line {
    /// 줄머리가 디코드한 글에서 있는 바이트 위치.
    text: usize,
    /// 줄바꿈을 뺀 줄이 원본에서 있는 범위.
    raw: Range<usize>,
}

/// 책 하나에서 조각을 읽는다.
///
/// 목차가 있으면 조각은 장 하나고, 없으면 요청한 곳 근처의 창이다. 어느 쪽이든 [`MAX_CHARS`]를
/// 넘지 않게 문단 경계에서 나눈다. 문단 하나가 상한을 넘으면 줄머리, 문장 끝, 빈칸, 글자 경계
/// 순으로 나눌 곳을 찾는다.
///
/// 읽는 양은 파일 크기와 무관하다.
pub struct Segments<'a, R> {
    reader: &'a mut R,
    format: Format,
    len: u64,
    toc: Option<&'a Toc>,
}

impl<'a, R: Read + Seek> Segments<'a, R> {
    /// 목차는 색인이 끝나기 전이면 `None`이다.
    ///
    /// # Errors
    ///
    /// 파일 크기를 알 수 없으면 입출력 오류를 돌려준다.
    pub fn new(reader: &'a mut R, format: Format, toc: Option<&'a Toc>) -> io::Result<Self> {
        let len = reader.seek(SeekFrom::End(0))?.max(format.start);
        Ok(Self {
            reader,
            format,
            len,
            toc,
        })
    }

    /// `byte`에 있는 글자가 든 조각. 파일 밖이면 가까운 끝으로 맞춘다.
    /// 그 자리에 빈 줄뿐이면 옆 조각을 돌려준다.
    ///
    /// # Errors
    ///
    /// 읽지 못하면 입출력 오류를 돌려준다. 읽는 사이 파일이 짧아진 때도 같다.
    pub fn at(&mut self, byte: u64) -> io::Result<Segment> {
        let byte = self.char_start(byte.min(self.len.saturating_sub(1)))?;
        let limits = self.chapter_range(byte);
        let mut start = self.start_before(byte, limits.start, MAX_CHARS / 2)?;
        // 장이 통째로 들어가면 나누지 않는다.
        if start > limits.start && self.end_after(limits.start, limits.end)? == limits.end {
            start = limits.start;
        }
        let mut end = self.end_after(start, limits.end)?;
        // 앞쪽 문단에서 잘려 `byte`까지 오지 못했으면 거기서 다시 시작한다.
        while end <= byte && end < limits.end {
            start = end;
            end = self.end_after(start, limits.end)?;
        }
        let segment = self.read_segment(start..end)?;
        if !segment.paragraphs.is_empty() {
            return Ok(segment);
        }
        if let Some(next) = self.next(end)? {
            return Ok(next);
        }
        Ok(self.prev(start)?.unwrap_or(segment))
    }

    /// `from`에서 시작하는 다음 조각. 남은 글이 없으면 `None`이다. 빈 줄뿐인 곳은 건너뛴다.
    ///
    /// # Errors
    ///
    /// [`Segments::at`]과 같다.
    pub fn next(&mut self, from: u64) -> io::Result<Option<Segment>> {
        let mut start = self.char_start(from)?;
        while start < self.len {
            let end = self.end_after(start, self.chapter_range(start).end)?;
            let segment = self.read_segment(start..end)?;
            if !segment.paragraphs.is_empty() {
                return Ok(Some(segment));
            }
            start = end;
        }
        Ok(None)
    }

    /// `from`에서 끝나는 앞 조각. 앞에 글이 없으면 `None`이다. 빈 줄뿐인 곳은 건너뛴다.
    ///
    /// # Errors
    ///
    /// [`Segments::at`]과 같다.
    pub fn prev(&mut self, from: u64) -> io::Result<Option<Segment>> {
        let mut end = self.char_start(from)?;
        while end > self.format.start {
            let start = self.start_before(end, self.chapter_range(end - 1).start, MAX_CHARS)?;
            let segment = self.read_segment(start..end)?;
            if !segment.paragraphs.is_empty() {
                return Ok(Some(segment));
            }
            end = start;
        }
        Ok(None)
    }

    /// `byte`가 든 장의 번호. 첫 장보다 앞이면 `None`이다.
    fn chapter(&self, byte: u64) -> Option<usize> {
        let entries = &self.toc?.entries;
        entries
            .partition_point(|entry| entry.offset <= byte)
            .checked_sub(1)
    }

    /// `byte`가 든 장의 범위. 목차가 없으면 본문 전체다.
    fn chapter_range(&self, byte: u64) -> Range<u64> {
        let entries = self.toc.map_or(&[][..], |toc| &toc.entries);
        let next = entries.partition_point(|entry| entry.offset <= byte);
        let offset = |index: usize| entries.get(index).map(|entry| entry.offset);
        let start = next.checked_sub(1).and_then(offset);
        start.unwrap_or(self.format.start)..offset(next).unwrap_or(self.len).min(self.len)
    }

    /// `start`에서 시작하는 조각이 끝날 곳. `limit`을 넘지 않는다.
    fn end_after(&mut self, start: u64, limit: u64) -> io::Result<u64> {
        let window_end = limit.min(start + self.window());
        let raw = self.read(start..window_end)?;
        let decoded = Decoded::new(self.format.encoding, &raw);
        let (text, lines) = (decoded.text.as_str(), &decoded.lines);
        let cap = text.char_indices().nth(MAX_CHARS).map(|(at, _)| at);
        if window_end == limit && cap.is_none() {
            return Ok(limit);
        }
        let cap = cap.unwrap_or(text.len());

        // 글이 있는 첫 줄 뒤에서만 나눈다. 앞의 빈 줄만으로 조각을 만들지 않는다.
        let filled = (0..lines.partition_point(|line| line.text < cap))
            .find(|&index| !is_blank(decoded.line(index)))
            .unwrap_or(0);
        let heads = filled + 1..lines.partition_point(|line| line.text <= cap);
        let starts = self.paragraph_starts(&decoded);
        // 창이 줄 중간에서 끝나면 마지막 줄의 길이를 몰라 거기서 문단이 시작하는지도 모른다.
        let known = if window_end == limit {
            lines.len()
        } else {
            lines.len() - 1
        };
        let last_start = heads
            .clone()
            .rev()
            .find(|&index| index < known && starts[index]);
        // 앞에 빈 줄이 있으면 빈 줄만 남기고 나눈다. 문단 안에서 나누지 않아도 된다.
        let after_blank = (filled > 0).then_some(filled);
        let cut = last_start
            .or(after_blank)
            .or_else(|| heads.last())
            .map(|index| lines[index].raw.start);
        let cut = cut.or_else(|| {
            let line = &lines[filled];
            let half = line.text + (cap - line.text) / 2;
            decoded.cut_inside(self.format.encoding, &raw, line, half..cap, Side::Last)
        });
        Ok(cut.map_or(window_end, |at| start + at as u64))
    }

    /// `end`에서 끝나는 조각이 시작할 곳. `limit`보다 앞이 아니고, `chars`자를 넘지 않는다.
    fn start_before(&mut self, end: u64, limit: u64, chars: usize) -> io::Result<u64> {
        let from = limit.max(end.saturating_sub(self.window()));
        let window_start = if from > limit {
            self.char_start(from)?.max(limit)
        } else {
            limit
        };
        let raw = self.read(window_start..end)?;
        let decoded = Decoded::new(self.format.encoding, &raw);
        let (text, lines) = (decoded.text.as_str(), &decoded.lines);
        // 상한 밖의 첫 글자가 끝나는 곳.
        let cap = text.char_indices().rev().nth(chars);
        let cap = cap.map(|(at, c)| at + c.len_utf8());
        if window_start == limit && cap.is_none() {
            return Ok(limit);
        }
        let cap = cap.unwrap_or(0);

        // 글이 있는 마지막 줄까지에서만 나눈다. 뒤의 빈 줄만으로 조각을 만들지 않는다.
        let filled = (0..lines.len())
            .rfind(|&index| !is_blank(decoded.line(index)))
            .filter(|&index| lines[index].text + decoded.line(index).len() > cap)
            .unwrap_or(lines.len() - 1);
        let first = lines.partition_point(|line| line.text < cap).max(1);
        let heads = first..filled + 1;
        let starts = self.paragraph_starts(&decoded);
        // 창이 줄 중간에서 시작하면 첫 줄의 길이를 몰라 둘째 줄이 문단 시작인지도 모른다.
        let known = if window_start == limit { 1 } else { 2 };
        // 뒤에 빈 줄이 있으면 빈 줄만 남기고 나눈다. 문단 안에서 나누지 않아도 된다.
        let before_blank = lines
            .get(filled + 1)
            .filter(|line| line.raw.start < raw.len())
            .map(|_| filled + 1);
        let cut = heads
            .clone()
            .find(|&index| index >= known && starts[index])
            .or(before_blank)
            .or_else(|| heads.clone().next())
            .map(|index| lines[index].raw.start);
        let cut = cut.or_else(|| {
            let line = &lines[filled];
            let from = cap.max(line.text + 1);
            let half = from + (text.len() - from) / 2;
            decoded.cut_inside(self.format.encoding, &raw, line, from..half, Side::First)
        });
        Ok(cut.map_or(window_start, |at| window_start + at as u64))
    }

    /// 줄마다 거기서 문단이 시작하는지. 문단을 나눌 때와 같은 판정을 쓴다.
    fn paragraph_starts(&self, decoded: &Decoded) -> Vec<bool> {
        let mut boundaries = Boundaries::new(self.format.form);
        (0..decoded.lines.len())
            .map(|index| boundaries.starts(decoded.line(index)))
            .collect()
    }

    fn read_segment(&mut self, range: Range<u64>) -> io::Result<Segment> {
        let raw = self.read(range.clone())?;
        let source = Source::new(&self.format, raw);
        let starts_line = self.starts_line(range.start)?;
        let paragraphs = source
            .joined
            .iter()
            .map(|joined| {
                let line = source.decoded.line_at(joined.pieces[0].source);
                let line_start = range.start + source.decoded.lines[line].raw.start as u64;
                Paragraph {
                    byte: range.start + source.raw_at(joined.pieces[0].source) as u64,
                    text: joined.text.clone(),
                    // 하드 랩에서 제목처럼 시작한 줄이 다음 줄로 이어지면 본문이다.
                    heading: (line > 0 || starts_line)
                        && joined.pieces.len() == 1
                        && self.is_heading(line_start, source.decoded.line(line)),
                }
            })
            .collect();
        Ok(Segment {
            chapter: self.chapter(range.start),
            continued: !starts_line,
            range,
            paragraphs,
            source,
        })
    }

    /// 줄이 장 제목인지. 목차가 장이면 목차를 따르고, 아니면 줄의 모양만 본다.
    fn is_heading(&self, line_start: u64, line: &str) -> bool {
        match self.toc {
            Some(toc) if toc.kind == TocKind::Chapters => toc
                .entries
                .binary_search_by_key(&line_start, |entry| entry.offset)
                .is_ok(),
            _ => heading(line).is_some(),
        }
    }

    /// `at`이 줄머리인지 본다. 아주 긴 줄을 나눈 조각은 줄 중간에서 시작한다.
    fn starts_line(&mut self, at: u64) -> io::Result<bool> {
        let width = if is_utf16(self.format.encoding) { 2 } else { 1 };
        if at < self.format.start + width {
            return Ok(true);
        }
        let before = self.read(at - width..at)?;
        Ok(find_newline(self.format.encoding, &before, 0).is_some())
    }

    /// `at`에 있는 글자가 시작하는 바이트. 본문 밖이면 가까운 끝이다.
    fn char_start(&mut self, at: u64) -> io::Result<u64> {
        let body = self.format.start;
        if at <= body || at >= self.len {
            return Ok(at.clamp(body, self.len));
        }
        // 확실한 경계가 나올 때까지 점점 멀리 물러난 뒤, 거기서부터 글자를 센다.
        let mut back = 64;
        loop {
            // UTF-16의 짝이 어긋나지 않게 본문 시작에서 짝수만큼 떨어진 곳부터 읽는다.
            let from = body + ((at - body).saturating_sub(back) & !1);
            let raw = self.read(from..self.len.min(at + MAX_CHAR_LEN))?;
            let target = usize::try_from(at - from).map_err(io::Error::other)?;
            let sure = (1..=target)
                .rev()
                .find(|&index| self.format.surely_starts_char(&raw, index));
            if let Some(sure) = sure.or((from == body).then_some(0)) {
                let start = char_starts(self.format.encoding, &raw[sure..])
                    .map(|start| sure + start.raw)
                    .take_while(|&start| start <= target)
                    .last();
                return Ok(from + start.unwrap_or(target) as u64);
            }
            back *= 8;
        }
    }

    fn window(&self) -> u64 {
        if self.format.encoding == UTF_8 {
            UTF8_WINDOW
        } else {
            TWO_BYTE_WINDOW
        }
    }

    fn read(&mut self, range: Range<u64>) -> io::Result<Vec<u8>> {
        let len = usize::try_from(range.end.saturating_sub(range.start));
        let mut raw = vec![0; len.map_err(io::Error::other)?];
        self.reader.seek(SeekFrom::Start(range.start))?;
        self.reader.read_exact(&mut raw)?;
        Ok(raw)
    }
}

impl Segment {
    /// 조각 안의 자리를 원본 바이트로 바꾼다. 문단 끝이면 마지막 글자 바로 뒤다.
    /// 없는 자리면 `None`이다.
    #[must_use]
    pub fn byte_at(&self, place: Place) -> Option<u64> {
        let joined = self.source.joined.get(place.paragraph)?;
        let mut units = 0;
        let at = joined
            .text
            .char_indices()
            .find(|(_, c)| {
                units += c.len_utf16();
                units > place.unit
            })
            .map(|(at, _)| at)
            .or((units == place.unit).then_some(joined.text.len()))?;
        let piece = joined.pieces.partition_point(|piece| piece.at <= at) - 1;
        let piece = joined.pieces[piece];
        Some(self.range.start + self.source.raw_at(piece.source + at - piece.at) as u64)
    }

    /// 원본 바이트를 조각 안의 자리로 바꾼다. 문단에 들지 않는 곳(빈 줄, 들여쓰기)이면
    /// 다음 글자의 자리고, 뒤에 글자가 없으면 마지막 문단의 끝이다.
    /// 조각 밖이거나 문단이 없으면 `None`이다.
    #[must_use]
    pub fn place_of(&self, byte: u64) -> Option<Place> {
        if !(self.range.start..=self.range.end).contains(&byte) {
            return None;
        }
        let raw = usize::try_from(byte - self.range.start).ok()?;
        let decoded = self.source.text_at(raw);
        let joined = &self.source.joined;
        // 문단 끝이 이 자리보다 뒤인 첫 문단.
        let paragraph = joined.partition_point(|one| one.source_end() <= decoded);
        let Some(one) = joined.get(paragraph) else {
            let last = joined.last()?;
            return Some(Place {
                paragraph: joined.len() - 1,
                unit: last.text.encode_utf16().count(),
            });
        };
        Some(Place {
            paragraph,
            unit: one.text[..one.at(decoded)].encode_utf16().count(),
        })
    }
}

impl Joined {
    /// 마지막 글자 바로 뒤가 디코드한 글에서 있는 위치.
    fn source_end(&self) -> usize {
        self.pieces
            .last()
            .map_or(0, |piece| piece.source + self.text.len() - piece.at)
    }

    /// 디코드한 글의 위치가 이 문단에서 어디인지. 문단에 들지 않는 곳이면 다음 글자고, 문단보다 뒤면
    /// 문단의 끝이다.
    pub fn at(&self, decoded: usize) -> usize {
        let next = self.pieces.partition_point(|piece| piece.source <= decoded);
        let limit = self
            .pieces
            .get(next)
            .map_or(self.text.len(), |piece| piece.at);
        next.checked_sub(1).map_or(0, |piece| {
            let piece = self.pieces[piece];
            (piece.at + decoded - piece.source).min(limit)
        })
    }
}

impl Source {
    pub fn new(format: &Format, raw: Vec<u8>) -> Self {
        let decoded = Decoded::new(format.encoding, &raw);
        let joined = paragraphs(&decoded.text, format.form);
        Self {
            encoding: format.encoding,
            raw,
            decoded,
            joined,
        }
    }

    /// 디코드한 글의 위치가 든 줄이 원본에서 시작하는 곳.
    pub fn line_start(&self, text: usize) -> usize {
        self.decoded.lines[self.decoded.line_at(text)].raw.start
    }

    /// 앞에서부터 차례로 물을 때 쓰는 [`Source::raw_at`].
    pub fn cursor(&self) -> RawCursor<'_> {
        RawCursor {
            source: self,
            line: None,
        }
    }

    /// 디코드한 글 전체.
    pub fn text(&self) -> &str {
        &self.decoded.text
    }

    /// 디코드한 글의 위치를 원본 위치로 바꾼다.
    pub fn raw_at(&self, text: usize) -> usize {
        let line = &self.decoded.lines[self.decoded.line_at(text)];
        char_starts(self.encoding, &self.raw[line.raw.clone()])
            .take_while(|start| line.text + start.text <= text)
            .last()
            .filter(|start| line.text + start.text == text)
            .map_or(line.raw.end, |start| line.raw.start + start.raw)
    }

    /// 원본 위치에 있는 글자를 디코드한 글에서 찾는다. 줄바꿈이면 줄 끝이다.
    pub fn text_at(&self, raw: usize) -> usize {
        let lines = &self.decoded.lines;
        let index = lines.partition_point(|line| line.raw.start <= raw);
        let Some(line) = index.checked_sub(1).map(|index| &lines[index]) else {
            return 0;
        };
        if raw >= line.raw.end {
            return line.text + self.decoded.line(index - 1).len();
        }
        char_starts(self.encoding, &self.raw[line.raw.clone()])
            .take_while(|start| line.raw.start + start.raw <= raw)
            .last()
            .map_or(line.text, |start| line.text + start.text)
    }
}

/// 디코드한 글의 위치를 차례로 원본 위치로 바꾼다. 긴 줄 하나에 물을 곳이 많아도 그 줄을 한 번만 센다.
pub(crate) struct RawCursor<'a> {
    source: &'a Source,
    /// 세는 중인 줄의 번호와 아직 지나지 않은 글자.
    line: Option<(usize, Peekable<CharStarts<'a>>)>,
}

impl RawCursor<'_> {
    /// `text`는 앞에서 물은 것보다 작으면 안 된다. 줄바꿈이면 줄 끝이다.
    pub fn raw_at(&mut self, text: usize) -> usize {
        let source = self.source;
        let index = source.decoded.line_at(text);
        let line = &source.decoded.lines[index];
        let (_, starts) = match &mut self.line {
            Some(known) if known.0 == index => known,
            other => {
                let raw = &source.raw[line.raw.clone()];
                other.insert((index, char_starts(source.encoding, raw).peekable()))
            }
        };
        while starts
            .next_if(|start| line.text + start.text < text)
            .is_some()
        {}
        starts
            .peek()
            .map_or(line.raw.end, |start| line.raw.start + start.raw)
    }
}

/// 긴 줄에서 나눌 곳을 고를 때 어느 쪽 끝을 먼저 볼지.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Side {
    First,
    Last,
}

impl Decoded {
    fn new(encoding: &'static Encoding, raw: &[u8]) -> Self {
        let mut text = String::with_capacity(raw.len());
        let mut lines = Vec::new();
        let mut start = 0;
        while start < raw.len() {
            let newline = find_newline(encoding, raw, start);
            let end = newline.as_ref().map_or(raw.len(), |newline| newline.start);
            lines.push(Line {
                text: text.len(),
                raw: start..end,
            });
            text.push_str(&decode(encoding, &raw[start..end]));
            start = match newline {
                Some(newline) => {
                    text.push('\n');
                    newline.end
                }
                None => raw.len(),
            };
        }
        Self { text, lines }
    }

    /// 줄바꿈을 뺀 줄의 글.
    fn line(&self, index: usize) -> &str {
        let start = self.lines[index].text;
        let end = self.lines.get(index + 1).map(|next| next.text);
        let line = &self.text[start..end.unwrap_or(self.text.len())];
        line.strip_suffix('\n').unwrap_or(line)
    }

    /// 디코드한 글의 위치가 든 줄의 번호.
    fn line_at(&self, text: usize) -> usize {
        self.lines.partition_point(|line| line.text <= text) - 1
    }

    /// 한 줄 안에서 나눌 곳의 원본 위치. `within`(디코드한 글의 범위)에서 문장 끝 뒤의 빈칸,
    /// 빈칸, 아무 글자 순으로 찾는다. 빈칸은 앞 조각에 남긴다.
    fn cut_inside(
        &self,
        encoding: &'static Encoding,
        raw: &[u8],
        line: &Line,
        within: Range<usize>,
        side: Side,
    ) -> Option<usize> {
        let mut best: Option<(u8, usize)> = None;
        // 앞의 두 글자.
        let mut before = [' '; 2];
        for start in char_starts(encoding, &raw[line.raw.clone()]) {
            let at = line.text + start.text;
            if at >= within.end {
                break;
            }
            let c = self.text[at..].chars().next()?;
            if at >= within.start && at > line.text {
                // 빈칸이 이어지면 마지막 빈칸 뒤에서 나눈다.
                let rank = match before {
                    _ if c.is_whitespace() => 0,
                    [end, space] if space.is_whitespace() && ends_sentence(end) => 3,
                    [_, space] if space.is_whitespace() => 2,
                    _ => 1,
                };
                let better = best.is_none_or(|(found, _)| match side {
                    Side::First => rank > found,
                    Side::Last => rank >= found,
                });
                if better {
                    best = Some((rank, line.raw.start + start.raw));
                }
            }
            before = [before[1], c];
        }
        best.map(|(_, at)| at)
    }
}

fn ends_sentence(c: char) -> bool {
    matches!(
        c,
        '.' | '!' | '?' | '…' | '"' | '”' | '’' | '」' | '』' | '。' | '！' | '？'
    )
}

/// 글자 하나가 시작하는 곳.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct CharStart {
    /// 원본 바이트 위치.
    pub raw: usize,
    /// 디코드한 글(UTF-8)의 바이트 위치.
    pub text: usize,
}

/// 글자가 시작하는 곳을 차례로 준다. 깨진 바이트는 [`decode`]처럼 U+FFFD 하나로 센다.
pub(crate) fn char_starts<'a>(encoding: &'static Encoding, raw: &'a [u8]) -> CharStarts<'a> {
    CharStarts {
        decoder: encoding.new_decoder_without_bom_handling(),
        raw,
        read: 0,
        char_raw: 0,
        text: 0,
        ready: ReadyChars::default(),
        finished: false,
    }
}

/// 한 바이트씩 디코드해 글자가 끝난 순간을 알아낸다. 글자마다 길이를 아는 방법은
/// encoding_rs에 없다.
pub(crate) struct CharStarts<'a> {
    decoder: Decoder,
    raw: &'a [u8],
    /// 디코더에 넣은 바이트 수.
    read: usize,
    /// 아직 끝나지 않은 글자가 시작한 곳.
    char_raw: usize,
    text: usize,
    ready: ReadyChars,
    finished: bool,
}

/// 디코드했지만 아직 내주지 않은 글자.
#[derive(Default)]
struct ReadyChars {
    buffer: [u8; 16],
    range: Range<usize>,
    raw: usize,
    /// 뒤이어 내줄 깨진 글자의 원본 위치.
    malformed: Option<usize>,
}

impl Iterator for CharStarts<'_> {
    type Item = CharStart;

    fn next(&mut self) -> Option<CharStart> {
        loop {
            if let Some(&lead) = self.ready.buffer[self.ready.range.clone()].first() {
                let len = match lead {
                    0..0x80 => 1,
                    0x80..0xe0 => 2,
                    0xe0..0xf0 => 3,
                    _ => 4,
                };
                self.ready.range.start += len;
                return Some(self.emit(self.ready.raw, len));
            }
            if let Some(raw) = self.ready.malformed.take() {
                return Some(self.emit(raw, char::REPLACEMENT_CHARACTER.len_utf8()));
            }
            if self.finished {
                return None;
            }
            self.feed();
        }
    }
}

impl CharStarts<'_> {
    fn emit(&mut self, raw: usize, len: usize) -> CharStart {
        let start = CharStart {
            raw,
            text: self.text,
        };
        self.text += len;
        start
    }

    fn feed(&mut self) {
        let end = self.raw.len().min(self.read + 1);
        let last = self.read == self.raw.len();
        let (result, read, written) = self.decoder.decode_to_utf8_without_replacement(
            &self.raw[self.read..end],
            &mut self.ready.buffer,
            last,
        );
        self.read += read;
        self.ready.range = 0..written;
        self.ready.raw = self.char_raw;
        if written > 0 {
            self.char_raw = self.read;
        }
        match result {
            // 버퍼는 한 바이트가 낼 수 있는 글보다 커서 꽉 차지 않는다.
            DecoderResult::InputEmpty | DecoderResult::OutputFull => self.finished = last,
            DecoderResult::Malformed(len, after) => {
                let after = usize::from(after);
                self.char_raw = self.read - after;
                self.ready.malformed = Some(self.char_raw - usize::from(len));
            }
        }
    }
}
