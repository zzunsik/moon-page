//! 인코딩을 고를 때 보일 미리보기(OPEN-07, `docs/formats.md` 4.7절).

use std::io::{self, Read, Seek, SeekFrom};

use encoding_rs::Encoding;

use crate::encoding::SAMPLE_LEN;
use crate::paragraph::{is_blank, lines};
use crate::scan::is_utf16;

/// 후보마다 보이는 줄 수와 한 줄의 글자 수.
const LINES: usize = 3;
const LINE_CHARS: usize = 60;
/// 후보마다 디코드하는 바이트. 빈 줄이 많아도 세 줄은 나온다.
const DECODE_LEN: usize = 4 * 1024;

/// 같은 곳을 `encodings`마다 읽은 첫 몇 줄. 빈 줄은 뺀다. 원본은 많아야 표본([`SAMPLE_LEN`]) 둘만 읽는다.
///
/// ASCII는 어느 인코딩으로 읽어도 거의 같아 고르는 데 도움이 되지 않는다. 그래서 비ASCII 글자가 처음 나오는
/// 줄부터 보인다. `body`(본문이 시작하는 바이트)의 표본이 ASCII뿐이면 `near`의 표본에서 찾는다.
///
/// # Errors
///
/// 읽지 못하면 입출력 오류를 돌려준다.
pub fn first_lines(
    reader: &mut (impl Read + Seek),
    body: u64,
    near: u64,
    encodings: &[&'static Encoding],
) -> io::Result<Vec<Vec<String>>> {
    let mut start = body;
    let mut sample = read_sample(reader, body)?;
    let mut ascii_len = Encoding::ascii_valid_up_to(&sample);
    if ascii_len == sample.len() && near > body {
        let other = read_sample(reader, near)?;
        let other_len = Encoding::ascii_valid_up_to(&other);
        if other_len < other.len() {
            (start, sample, ascii_len) = (near, other, other_len);
        }
    }
    let line = if ascii_len == sample.len() {
        0
    } else {
        sample[..ascii_len]
            .iter()
            .rposition(|byte| b"\r\n".contains(byte))
            .map_or(0, |newline| newline + 1)
    };
    Ok(encodings
        .iter()
        .map(|encoding| {
            // UTF-16은 본문 시작에서 짝수만큼 떨어진 곳에서 읽어야 한다.
            let odd = (start - body + line as u64) % 2 == 1;
            let from = line + usize::from(odd && is_utf16(encoding));
            read_lines(encoding, sample.get(from..).unwrap_or_default())
        })
        .collect())
}

fn read_sample(reader: &mut (impl Read + Seek), start: u64) -> io::Result<Vec<u8>> {
    let mut sample = Vec::new();
    reader.seek(SeekFrom::Start(start))?;
    reader.take(SAMPLE_LEN as u64).read_to_end(&mut sample)?;
    Ok(sample)
}

fn read_lines(encoding: &'static Encoding, bytes: &[u8]) -> Vec<String> {
    let bytes = &bytes[..bytes.len().min(DECODE_LEN)];
    let mut decoder = encoding.new_decoder_without_bom_handling();
    let capacity = decoder
        .max_utf8_buffer_length(bytes.len())
        .expect("4KB라 넘치지 않는다");
    let mut text = String::with_capacity(capacity);
    // 끝에서 잘린 글자는 깨진 글자가 아니다.
    let _ = decoder.decode_to_string(bytes, &mut text, false);
    lines(&text)
        .filter(|line| !is_blank(line.text))
        .take(LINES)
        .map(|line| {
            let shown = line.text.trim().chars().take(LINE_CHARS);
            // 보이지 않는 제어 문자도 깨진 것으로 보인다.
            shown
                .map(|c| match c {
                    '\t' => ' ',
                    c if c.is_control() => char::REPLACEMENT_CHARACTER,
                    c => c,
                })
                .collect()
        })
        .collect()
}
