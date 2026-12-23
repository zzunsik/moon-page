//! 파일을 한 번 훑어 목차를 만든다.
//!
//! 디코드하기 전의 바이트에서 줄을 나눈다. 그래야 줄머리의 원본 위치를 바로 안다.
//! 방법과 근거는 `docs/formats.md` 7장이다.

use std::io::{self, Read, Seek, SeekFrom};
use std::ops::{ControlFlow, Range};

use encoding_rs::{Encoding, UTF_16BE, UTF_16LE};

use crate::chapter::{Toc, TocBuilder};
use crate::encoding::decode;
use crate::paragraph::{Form, measure};
use crate::segment::char_starts;

/// 한 번에 읽는 양(1MB). 취소와 진행률도 이 단위로 본다.
pub const BLOCK_LEN: usize = 1024 * 1024;

/// 긴 줄을 끊을 때 다음으로 넘기는 바이트. 남은 조각이 장 제목으로 보일 만큼 짧아지지 않게 한다.
const LONG_LINE_TAIL: usize = 1024;

/// 원본 바이트를 본문으로 읽는 방법.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Format {
    pub encoding: &'static Encoding,
    /// 본문이 시작하는 바이트. BOM이 있으면 그 뒤다.
    pub start: u64,
    pub form: Form,
}

impl Format {
    /// 파일 앞부분(1MB까지)의 줄로 문단 형태를 판정한다.
    /// `encoding`과 `bom_len`은 [`crate::encoding::detect`]의 결과다.
    ///
    /// # Errors
    ///
    /// 읽지 못하면 입출력 오류를 돌려준다.
    pub fn read(
        reader: &mut (impl Read + Seek),
        encoding: &'static Encoding,
        bom_len: usize,
    ) -> io::Result<Self> {
        let start = bom_len as u64;
        let mut head = Vec::new();
        reader.seek(SeekFrom::Start(start))?;
        reader.take(BLOCK_LEN as u64).read_to_end(&mut head)?;
        if head.len() == BLOCK_LEN {
            // 잘린 마지막 줄은 길이를 잘못 재게 하므로 뺀다. 줄 하나뿐이면 그대로 쓴다.
            let mut whole = 0;
            while let Some(newline) = find_newline(encoding, &head, whole) {
                whole = newline.end;
            }
            if whole > 0 {
                head.truncate(whole);
            }
        }
        Ok(Self {
            encoding,
            start,
            form: measure(&decode(encoding, &head)).form(),
        })
    }

    /// 하드 랩을 풀지 않고 원본의 줄 하나를 문단 하나로 본다(OPEN-08).
    #[must_use]
    pub fn keep_lines(self) -> Self {
        Self {
            form: Form::LinePerParagraph,
            ..self
        }
    }

    /// `bytes[at]`에서 글자가 시작하는 것이 확실한지 본다. `bytes[0]`은 원본에서 본문 시작과
    /// 짝이 맞는 자리(UTF-16)여야 한다.
    ///
    /// CP949 같은 인코딩은 둘째 바이트가 첫 바이트와 겹쳐 뒤로 읽어서는 경계를 모른다.
    /// 0x80보다 작은 바이트는 ASCII든 둘째 바이트든 글자의 끝이므로 그 다음은 확실하다.
    /// 숫자만 예외다. GB18030의 4바이트 글자는 둘째 바이트도 숫자다: <https://encoding.spec.whatwg.org/#gb18030-decoder>
    pub(crate) fn surely_starts_char(&self, bytes: &[u8], at: usize) -> bool {
        if is_utf16(self.encoding) {
            at.is_multiple_of(2)
                && bytes
                    .get(at..at + 2)
                    .is_none_or(|unit| !(0xdc00..0xe000).contains(&self.utf16_unit(unit)))
        } else if self.encoding == encoding_rs::UTF_8 {
            bytes.get(at).is_none_or(|byte| byte & 0xc0 != 0x80)
        } else {
            self.encoding.is_single_byte()
                || at
                    .checked_sub(1)
                    .and_then(|before| bytes.get(before))
                    .is_some_and(|before| before.is_ascii() && !before.is_ascii_digit())
        }
    }

    fn utf16_unit(&self, unit: &[u8]) -> u16 {
        let unit = [unit[0], unit[1]];
        if self.encoding == UTF_16LE {
            u16::from_le_bytes(unit)
        } else {
            u16::from_be_bytes(unit)
        }
    }
}

pub(crate) fn is_utf16(encoding: &Encoding) -> bool {
    encoding == UTF_16LE || encoding == UTF_16BE
}

/// `bytes[from..]`에서 처음 나오는 줄바꿈(CRLF, CR, LF)의 범위.
///
/// CR과 LF는 여러 바이트 글자의 둘째 바이트로 나오지 않아 디코드하지 않고 찾을 수 있다.
/// UTF-16은 2바이트 단위로 본다. `from`은 글자가 시작하는 자리여야 한다.
pub(crate) fn find_newline(encoding: &Encoding, bytes: &[u8], from: usize) -> Option<Range<usize>> {
    let rest = &bytes[from..];
    let utf16 = is_utf16(encoding);
    // 그 자리의 글자가 CR이나 LF면 그 바이트를 돌려준다.
    let newline_at = |at: usize| {
        if !utf16 {
            return rest.get(at).copied().filter(|byte| b"\r\n".contains(byte));
        }
        let unit = rest.get(at..at + 2)?;
        let (low, high) = if encoding == UTF_16LE {
            (unit[0], unit[1])
        } else {
            (unit[1], unit[0])
        };
        (high == 0 && b"\r\n".contains(&low)).then_some(low)
    };
    let width = if utf16 { 2 } else { 1 };
    memchr::memchr2_iter(b'\r', b'\n', rest)
        .map(|at| at / width * width)
        .find_map(|at| {
            let first = newline_at(at)?;
            let pair = first == b'\r' && newline_at(at + width) == Some(b'\n');
            let len = if pair { 2 * width } else { width };
            Some(from + at..from + at + len)
        })
}

/// 파일 전체를 1MB씩 한 번 읽어 목차를 만든다. `on_block`이 멈추라고 하면 `None`이다.
///
/// `on_block`은 블록을 읽을 때마다 처리하기 전에 불린다. BOM을 포함한 원본 바이트를 순서대로
/// 빠짐없이 받으므로 전체 해시와 진행률을 여기에 태운다(`docs/architecture.md` 5.1절).
///
/// 후보 줄만이 아니라 모든 줄을 디코드한다. 글자 수로 나누는 데 모든 줄의 글자 수와 문단 경계가 필요하다.
///
/// # Errors
///
/// 읽지 못하면 입출력 오류를 돌려준다.
pub fn build_toc(
    reader: &mut (impl Read + Seek),
    format: Format,
    mut on_block: impl FnMut(&[u8]) -> ControlFlow<()>,
) -> io::Result<Option<Toc>> {
    let mut builder = TocBuilder::new(format.form);
    // 아직 끝나지 않은 줄과 새로 읽은 블록.
    let mut buffer = Vec::new();
    let mut buffer_start = 0;
    let mut at = usize::try_from(format.start).map_err(io::Error::other)?;
    reader.seek(SeekFrom::Start(0))?;
    loop {
        let kept = buffer.len();
        let read = reader
            .by_ref()
            .take(BLOCK_LEN as u64)
            .read_to_end(&mut buffer)?;
        if read > 0 && on_block(&buffer[kept..]).is_break() {
            return Ok(None);
        }
        let last = read < BLOCK_LEN;
        at = at.min(buffer.len());

        let mut push = |line: Range<usize>| {
            let offset = buffer_start + line.start as u64;
            builder.push_line(offset, &decode(format.encoding, &buffer[line]));
        };
        while let Some(newline) = find_newline(format.encoding, &buffer, at) {
            // 블록 끝의 CR은 다음 블록의 LF와 한 줄바꿈일 수 있어 다음에 본다.
            if newline.end == buffer.len() && !last {
                break;
            }
            push(at..newline.start);
            at = newline.end;
        }
        if last {
            if at < buffer.len() {
                push(at..buffer.len());
            }
            return Ok(Some(builder.finish()));
        }
        // 줄바꿈이 없는 파일을 통째로 들고 있지 않게, 아주 긴 줄은 끊어서 넣는다.
        if buffer.len() - at > BLOCK_LEN {
            let cut = char_cut(&format, &buffer[at..], LONG_LINE_TAIL);
            push(at..at + cut);
            at += cut;
        }
        buffer.drain(..at);
        buffer_start += at as u64;
        at = 0;
    }
}

/// 긴 글을 끊을 글자 경계. 뒤에 `tail`바이트 넘게 남긴다.
pub(crate) fn char_cut(format: &Format, bytes: &[u8], tail: usize) -> usize {
    let target = bytes.len() - tail;
    let sure = (1..=target)
        .rev()
        .find(|&at| format.surely_starts_char(bytes, at))
        .unwrap_or(0);
    char_starts(format.encoding, &bytes[sure..])
        .map(|start| sure + start.raw)
        .take_while(|&at| at <= target)
        .last()
        .unwrap_or(target)
}
