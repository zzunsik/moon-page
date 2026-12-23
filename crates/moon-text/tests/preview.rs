//! 인코딩 미리보기와 배너를 띄울 신호(docs/formats.md 4.7절).

mod common;

use std::io::Cursor;

use common::{encode, novel, utf16be, utf16le};
use encoding_rs::{
    BIG5, EUC_KR, Encoding, GBK, SHIFT_JIS, UTF_8, UTF_16BE, UTF_16LE, WINDOWS_1252,
};
use moon_text::encoding::{CHOICES, detect, read_head};
use moon_text::preview::first_lines;

const TEXT: &str = "첫 번째 등불이 켜졌다.\n\n둘째 줄이다.\n셋째 줄이다.\n넷째 줄이다.\n";
const LINES: [&str; 3] = ["첫 번째 등불이 켜졌다.", "둘째 줄이다.", "셋째 줄이다."];

fn lines_of(bytes: &[u8], body: u64, near: u64, encoding: &'static Encoding) -> Vec<String> {
    let mut file = Cursor::new(bytes);
    let mut found = first_lines(&mut file, body, near, &[encoding]).unwrap();
    found.remove(0)
}

fn suspect(bytes: &[u8]) -> bool {
    let mut file = Cursor::new(bytes);
    let head = read_head(&mut file).unwrap();
    detect(&head, &mut file).unwrap().is_suspect()
}

#[test]
fn right_encoding_shows_the_first_lines() {
    for (encoding, bytes) in [
        (UTF_8, TEXT.as_bytes().to_vec()),
        (EUC_KR, encode(EUC_KR, TEXT)),
        (UTF_16LE, utf16le(TEXT)),
        (UTF_16BE, utf16be(TEXT)),
    ] {
        assert_eq!(lines_of(&bytes, 0, 0, encoding), LINES, "{encoding:?}");
    }
}

#[test]
fn wrong_encoding_shows_what_the_reader_would_see() {
    let bytes = encode(EUC_KR, TEXT);

    let shown = lines_of(&bytes, 0, 0, UTF_8);

    assert!(shown[0].contains('\u{fffd}'), "{shown:?}");
    assert_ne!(lines_of(&bytes, 0, 0, GBK), LINES);
}

#[test]
fn bom_is_not_part_of_the_preview() {
    let mut bytes = b"\xEF\xBB\xBF".to_vec();
    bytes.extend_from_slice(TEXT.as_bytes());

    assert_eq!(lines_of(&bytes, 3, 3, UTF_8), LINES);
}

#[test]
fn preview_starts_at_the_first_line_that_can_tell_encodings_apart() {
    for newline in ["\n", "\r\n", "\r"] {
        let head = format!("CHAPTER ONE{newline}").repeat(400);
        let mut bytes = head.into_bytes();
        bytes.extend(encode(EUC_KR, "No. 1 첫 번째 등불\n둘째 줄이다.\n"));

        let shown = lines_of(&bytes, 0, 0, EUC_KR);

        assert_eq!(shown, ["No. 1 첫 번째 등불", "둘째 줄이다."]);
    }
}

#[test]
fn ascii_front_is_replaced_by_the_place_being_read() {
    let mut bytes = b"plain line\n".repeat(20_000);
    let near = bytes.len() as u64;
    bytes.extend(encode(EUC_KR, TEXT));

    assert_eq!(lines_of(&bytes, 0, near, EUC_KR), LINES);
    assert_eq!(
        lines_of(&bytes, 0, 11, EUC_KR),
        ["plain line"; 3],
        "둘 다 ASCII뿐이면 처음을 보인다"
    );
}

#[test]
fn long_lines_and_control_characters_stay_readable() {
    let long = "가".repeat(10_000);
    assert_eq!(lines_of(long.as_bytes(), 0, 0, UTF_8), ["가".repeat(60)]);
    assert_eq!(
        lines_of("가\u{0}나\t다\n".as_bytes(), 0, 0, UTF_8),
        ["가\u{fffd}나 다"]
    );
}

/// 큰 파일도 표본 하나만 읽는다.
#[test]
fn only_a_bounded_part_is_read() {
    struct Counting(Cursor<Vec<u8>>, usize);
    impl std::io::Read for Counting {
        fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
            let read = self.0.read(buffer)?;
            self.1 += read;
            Ok(read)
        }
    }
    impl std::io::Seek for Counting {
        fn seek(&mut self, to: std::io::SeekFrom) -> std::io::Result<u64> {
            self.0.seek(to)
        }
    }
    let mut file = Counting(Cursor::new(b"plain line\n".repeat(500_000)), 0);

    first_lines(&mut file, 0, 3_000_000, &CHOICES).unwrap();

    assert!(file.1 <= 128 * 1024, "{}바이트를 읽었다", file.1);
}

#[test]
fn normal_books_are_not_suspected() {
    let body = novel(24, 10);
    let hanja = "天地玄黃 宇宙洪荒 日月明暗 山川草木이라 하였다.\n".repeat(80);
    let marks = "◆◇◆ ─────── ★ 제1화 ★ ─────── ◆◇◆\n「……」 『──』 ※ ♥ ♪\n".repeat(80);
    for (name, text) in [("본문", &body), ("한자", &hanja), ("기호", &marks)] {
        for (encoding, bytes) in [
            ("CP949", encode(EUC_KR, text)),
            ("UTF-8", text.as_bytes().to_vec()),
            ("UTF-16LE", utf16le(text)),
            ("UTF-16BE", utf16be(text)),
        ] {
            assert!(!suspect(&bytes), "{encoding}로 쓴 {name}");
        }
    }
    assert!(!suspect(b"Plain English text.\n"));
    assert!(!suspect("Déjà vu, naïve café.\n".as_bytes()));
}

#[test]
fn one_cut_character_at_the_end_is_not_suspected() {
    let mut bytes = encode(EUC_KR, "등불이 켜졌다.");
    bytes.push(0xb0);

    assert!(!suspect(&bytes));
}

#[test]
fn broken_books_are_suspected() {
    let body = novel(24, 10);
    let mut mixed = body.as_bytes().to_vec();
    mixed.extend(encode(EUC_KR, &body));
    assert!(suspect(&mixed), "두 인코딩이 섞인 글");

    for encoding in [GBK, SHIFT_JIS, BIG5, WINDOWS_1252] {
        let found = moon_text::encoding::Detection {
            encoding,
            bom_len: 0,
            quality: moon_text::encoding::Quality {
                chars: 1000,
                replacements: 0,
                hangul: 0,
            },
        };
        assert!(found.is_suspect(), "한글이 없는 {}", encoding.name());
    }
}
