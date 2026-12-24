//! 본문을 흘려 읽으며 찾기(docs/architecture.md 2.5절).
//!
//! 화면에 보이는 문단에서 찾는다. 하드 랩으로 끊긴 낱말도 이어진 글로 찾고, 일치는 문단을 넘지 않는다.
//! 대소문자를 가리지 않고, 자모가 나뉜 한글(NFD)은 합친 글자와 같게 본다. 줄바꿈은 빈칸과 같다.

use std::borrow::Cow;
use std::io::{self, Read, Seek, SeekFrom};
use std::ops::{ControlFlow, Range};

use memchr::memmem::Finder;

use crate::paragraph::Paragraph;
use crate::scan::{BLOCK_LEN, Format, char_cut, find_newline};
use crate::segment::Source;

/// 검색어의 상한(유니코드 문자 수).
pub const MAX_QUERY_CHARS: usize = 1_000;

/// 1MB보다 긴 문단을 끊어 찾을 때 다음과 겹치는 바이트. 가장 긴 검색어와 뒤 문맥보다 길어야 한다.
/// 검색어 한 글자는 많아야 자모 셋이고, 자모 하나는 많아야 4바이트다.
const OVERLAP: usize = 32 * 1024;

/// 이어서 찾을 때 함께 넘기는, 이미 찾은 글의 바이트. 앞 문맥보다 길어야 한다. 하드 랩은 앞줄의 길이를 보고
/// 줄을 이으므로 가장 긴 줄보다도 넉넉히 길게 둔다.
const LEAD: usize = 4 * 1024;

/// 한글 한 글자를 이루는 자모의 최대 개수.
const MAX_JAMO: usize = 3;

/// 결과에 함께 담는 앞뒤 글의 길이(글자). 자모가 나뉜 한글은 합친 글자로 센다. 앞의 글은 글자를 200%로 키워도 찾은 말이 두 줄 안에 보일 만큼이다.
const BEFORE_CHARS: usize = 12;
const AFTER_CHARS: usize = 40;

/// 받지 않는 검색어.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum QueryError {
    #[error("검색어가 비었다")]
    Empty,
    #[error("검색어가 너무 길다")]
    TooLong,
}

/// 찾을 말.
pub struct Query {
    finder: Finder<'static>,
}

impl Query {
    /// 앞뒤 빈칸은 뗀다.
    ///
    /// # Errors
    ///
    /// 빈칸뿐이거나 [`MAX_QUERY_CHARS`]를 넘으면 오류다.
    pub fn new(text: &str) -> Result<Self, QueryError> {
        let text = text.trim();
        if text.is_empty() {
            return Err(QueryError::Empty);
        }
        if text.chars().count() > MAX_QUERY_CHARS {
            return Err(QueryError::TooLong);
        }
        let folded: String = folded(text).map(|(_, c)| c).collect();
        Ok(Self {
            finder: Finder::new(folded.as_bytes()).into_owned(),
        })
    }
}

/// 찾은 곳 하나. 글은 화면의 문단에 있는 그대로다.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    /// 첫 글자의 원본 바이트.
    pub byte: u64,
    pub before: String,
    pub text: String,
    pub after: String,
}

/// [`search`]가 차례로 알리는 것.
#[derive(Debug)]
pub enum Step {
    /// 블록을 읽었다. 값은 지금까지 읽은 원본 바이트다. 그 안의 결과는 이 뒤에 온다.
    Read(u64),
    Hit(Hit),
}

/// 파일 전체를 1MB씩 한 번 읽으며 찾는다. 책에 나오는 차례로 알리고, 겹치는 일치는 앞의 것만 센다.
/// `on_step`이 멈추라고 하면 거기서 끝낸다.
///
/// # Errors
///
/// 읽지 못하면 입출력 오류를 돌려준다.
pub fn search(
    reader: &mut (impl Read + Seek),
    format: Format,
    query: &Query,
    mut on_step: impl FnMut(Step) -> ControlFlow<()>,
) -> io::Result<()> {
    // 아직 찾지 않은 글과 새로 읽은 블록. 문단 가운데면 그 앞의 글도 조금 있다.
    let mut buffer = Vec::new();
    let mut buffer_start = 0;
    // `buffer`에서 글이 시작하는 곳과, 아직 찾지 않은 글이 시작하는 곳.
    let mut at = usize::try_from(format.start).map_err(io::Error::other)?;
    let mut from = at;
    reader.seek(SeekFrom::Start(0))?;
    loop {
        let read = reader
            .by_ref()
            .take(BLOCK_LEN as u64)
            .read_to_end(&mut buffer)?;
        let last = read < BLOCK_LEN;
        if on_step(Step::Read(buffer_start + buffer.len() as u64)).is_break() {
            return Ok(());
        }
        at = at.min(buffer.len());
        from = from.min(buffer.len());

        let part = Part::new(&format, &buffer[at..], from - at, last);
        let start = buffer_start + at as u64;
        let done = part.search(query, start, |hit| on_step(Step::Hit(hit)));
        let ControlFlow::Continue(done) = done else {
            return Ok(());
        };
        if last {
            return Ok(());
        }
        // 문단 가운데서 끊었으면 앞의 글을 조금 남긴다. 아니면 다음 글이 문단의 시작이라 남길 것이 없다.
        let done = at + done;
        let kept = match part.cut {
            true => at + char_cut(&format, &buffer[at..done], LEAD),
            false => done,
        };
        buffer.drain(..kept);
        buffer_start += kept as u64;
        at = 0;
        from = done - kept;
    }
}

/// 한 번에 찾는 글.
struct Part {
    source: Source,
    /// 여기부터 찾는다. 앞은 이미 찾은 글이고, 결과의 앞 문맥에만 쓴다.
    from: usize,
    /// 여기 앞에서 시작하는 일치만 센다. 나머지는 다음에 읽을 글과 함께 다시 본다.
    limit: usize,
    /// `limit`이 문단의 가운데다.
    cut: bool,
}

impl Part {
    /// `last`가 아니면 뒤에 글이 더 있다.
    fn new(format: &Format, bytes: &[u8], from: usize, last: bool) -> Self {
        if last {
            return Self {
                source: Source::new(format, bytes.to_vec()),
                from,
                limit: bytes.len(),
                cut: false,
            };
        }
        let lines = whole_lines(format, bytes);
        let source = Source::new(format, bytes[..lines].to_vec());
        // 마지막 문단은 다음 블록으로 이어질 수 있다.
        let open = source.joined.last().map(|one| one.pieces[0].source);
        let limit = open.map_or(lines, |open| source.line_start(open));
        if limit > from || bytes.len() <= BLOCK_LEN {
            return Self {
                source,
                from,
                limit: limit.max(from),
                cut: false,
            };
        }

        // 1MB보다 긴 문단이다. 글자 사이에서 끊고, 끊은 곳에 걸친 일치를 놓치지 않게 겹쳐 본다.
        let source = Source::new(format, bytes.to_vec());
        let cut = source.text_at(char_cut(format, bytes, OVERLAP));
        let limit = source.raw_at(whole_char(source.text(), cut));
        Self {
            source,
            from,
            limit,
            cut: true,
        }
    }

    /// 찾은 것을 차례로 알린다. `start`는 이 글이 시작하는 원본 바이트다. 다음에 찾기 시작할 곳이
    /// 이 글에서 어디인지 돌려준다.
    fn search(
        &self,
        query: &Query,
        start: u64,
        mut on_hit: impl FnMut(Hit) -> ControlFlow<()>,
    ) -> ControlFlow<(), usize> {
        let mut cursor = self.source.cursor();
        let from = self.source.text_at(self.from);
        let mut done = self.limit;
        for paragraph in &self.source.joined {
            let from = paragraph.at(from);
            for found in matches(&paragraph.text[from..], query) {
                let found = from + found.start..from + found.end;
                let raw = cursor.raw_at(paragraph.source_at(found.start));
                if raw >= self.limit {
                    return ControlFlow::Continue(done);
                }
                done = done.max(cursor.raw_at(paragraph.source_at(found.end)));
                on_hit(hit(start + raw as u64, &paragraph.text, found))?;
            }
        }
        ControlFlow::Continue(done)
    }
}

/// 줄바꿈까지 다 읽은 줄들의 길이.
fn whole_lines(format: &Format, bytes: &[u8]) -> usize {
    let mut end = 0;
    while let Some(newline) = find_newline(format.encoding, bytes, end) {
        // 끝의 CR은 다음 블록의 LF와 한 줄바꿈일 수 있다.
        if newline.end == bytes.len() {
            break;
        }
        end = newline.end;
    }
    end
}

impl Paragraph {
    /// 문단 안 위치가 원래 글에서 있는 위치.
    fn source_at(&self, at: usize) -> usize {
        let piece = self.pieces[self.pieces.partition_point(|piece| piece.at <= at) - 1];
        piece.source + at - piece.at
    }
}

fn hit(byte: u64, paragraph: &str, found: Range<usize>) -> Hit {
    let before = tail(&paragraph[..found.start], (BEFORE_CHARS + 1) * MAX_JAMO);
    // 자모 가운데서 잘린 앞머리는 세는 글자보다 앞에 있다.
    let starts: Vec<usize> = folded(before).map(|(at, _)| at).collect();
    let from = starts.len().checked_sub(BEFORE_CHARS);
    let after = &paragraph[found.end..];
    let to = folded(after).nth(AFTER_CHARS);
    Hit {
        byte,
        before: before[from.map_or(0, |from| starts[from])..].to_owned(),
        text: paragraph[found].to_owned(),
        after: after[..to.map_or(after.len(), |(at, _)| at)].to_owned(),
    }
}

/// `text`의 마지막 `chars`자.
fn tail(text: &str, chars: usize) -> &str {
    let from = text.char_indices().rev().nth(chars - 1);
    &text[from.map_or(0, |(at, _)| at)..]
}

/// `at`이 나뉜 자모의 가운데면 그 글자의 처음, 아니면 `at`.
fn whole_char(text: &str, at: usize) -> usize {
    let start = at - tail(&text[..at], MAX_JAMO - 1).len();
    folded(&text[start..])
        .map(|(offset, _)| start + offset)
        .take_while(|&start| start <= at)
        .last()
        .unwrap_or(at)
}

/// `text`에서 찾은 범위. 앞에서부터이고 겹치지 않는다.
fn matches(text: &str, query: &Query) -> impl Iterator<Item = Range<usize>> {
    let same = is_folded(text);
    let haystack: Cow<str> = if same {
        text.into()
    } else {
        folded(text).map(|(_, c)| c).collect()
    };
    let len = query.finder.needle().len();
    let mut chars = folded(text);
    // `chars`가 지나온 만큼의 길이.
    let mut passed = 0;
    // 견주는 글의 위치를 `text`의 위치로 바꾼다. 앞에서부터 차례로만 묻는다.
    let mut original = move |target: usize| {
        while passed < target {
            passed += chars.next().map_or(target, |(_, c)| c.len_utf8());
        }
        chars.clone().next().map_or(text.len(), |(at, _)| at)
    };
    let mut from = 0;
    std::iter::from_fn(move || {
        let at = from + query.finder.find(&haystack.as_bytes()[from..])?;
        from = at + len;
        Some(if same {
            at..from
        } else {
            original(at)..original(from)
        })
    })
}

/// 견줄 글자와 그 글자가 `text`에서 시작하는 곳. 자모를 합치고 소문자로 바꾼다.
fn folded(text: &str) -> impl Iterator<Item = (usize, char)> + Clone {
    let mut chars = text.char_indices().peekable();
    std::iter::from_fn(move || {
        let (at, mut c) = chars.next()?;
        while let Some(joined) = chars.peek().and_then(|&(_, next)| compose(c, next)) {
            c = joined;
            chars.next();
        }
        Some((at, fold(c)))
    })
}

/// 바꿀 글자가 없어 그대로 견줘도 되는지. 빨리 보려고 UTF-8 바이트로 판단한다. 한글과 흔한 문장 부호만
/// 있는 글이면 `true`고, 확실하지 않으면 `false`다.
fn is_folded(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.iter().enumerate().all(|(i, byte)| match byte {
        b'\n' | b'A'..=b'Z' => false,
        // 나머지 ASCII, 글자의 둘째 바이트부터, U+3000~U+9FFF, 한글 음절.
        ..=0xbf | 0xe3..=0xe9 | 0xeb..=0xed => true,
        // U+2000~U+203F(따옴표, 줄임표).
        0xe2 => bytes[i + 1] == 0x80,
        // 앞쪽(U+A000~U+ABFF)에는 대소문자가 있는 글자가 있다.
        0xea => bytes[i + 1] >= 0xb0,
        _ => false,
    })
}

fn fold(c: char) -> char {
    match c {
        '\n' => ' ',
        _ if c.is_ascii() => c.to_ascii_lowercase(),
        // 한중일 글자에는 대소문자가 없다.
        '\u{3000}'..='\u{9fff}' | '가'..='힣' => c,
        _ => {
            let mut lower = c.to_lowercase();
            match (lower.next(), lower.next()) {
                (Some(one), None) => one,
                _ => c,
            }
        }
    }
}

/// 이어진 한글 자모를 한 글자로 합친다(Unicode Standard 3.12절, Hangul Syllable Composition).
fn compose(first: char, next: char) -> Option<char> {
    const SYLLABLES: u32 = 0xac00;
    const VOWELS: u32 = 21;
    const TAILS: u32 = 28;
    let (first, next) = (u32::from(first), u32::from(next));
    let joined = match (first, next) {
        (0x1100..0x1113, 0x1161..0x1176) => {
            SYLLABLES + ((first - 0x1100) * VOWELS + next - 0x1161) * TAILS
        }
        (SYLLABLES..0xd7a4, 0x11a8..0x11c3) if (first - SYLLABLES).is_multiple_of(TAILS) => {
            first + next - 0x11a7
        }
        _ => return None,
    };
    char::from_u32(joined)
}

#[cfg(test)]
mod tests {
    use super::{folded, is_folded};

    #[test]
    fn text_called_folded_does_not_change_when_folded() {
        for c in '\0'..=char::MAX {
            // 앞뒤 글자와 합쳐지는지도 본다.
            for text in [format!("가{c}"), format!("{c}가")] {
                let same = folded(&text).map(|(_, c)| c).eq(text.chars());
                assert!(!is_folded(&text) || same, "{text:?}");
            }
        }
        assert!(is_folded("“달이 떴다…” 3번째, 漢字 ㅋㅋ"));
    }
}
