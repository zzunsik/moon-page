//! 1MB씩 읽어 목차 만들기(docs/formats.md 7장).

mod common;

use std::io::Cursor;
use std::ops::ControlFlow;

use encoding_rs::{EUC_KR, Encoding, UTF_8, UTF_16BE, UTF_16LE};
use moon_text::chapter::{Toc, TocBuilder, TocKind};
use moon_text::paragraph::{Form, lines};
use moon_text::scan::{BLOCK_LEN, Format, build_toc};

fn format(encoding: &'static Encoding, form: Form) -> Format {
    Format {
        encoding,
        start: 0,
        form,
    }
}

fn scan(bytes: &[u8], format: Format) -> Toc {
    build_toc(&mut Cursor::new(bytes), format, |_| {
        ControlFlow::Continue(())
    })
    .unwrap()
    .expect("멈추지 않았다")
}

/// 글 전체를 한 번에 나눠 만든 목차. 위치는 UTF-8 바이트다.
fn whole(text: &str, form: Form) -> Toc {
    let mut builder = TocBuilder::new(form);
    for line in lines(text) {
        builder.push_line(line.start as u64, line.text);
    }
    builder.finish()
}

#[test]
fn toc_does_not_depend_on_block_boundaries() {
    let base = common::novel(3, 4_500).replace('\n', "\r\n");
    assert!(base.len() > 2 * BLOCK_LEN);
    // 앞에 1~6바이트를 더해, 블록 경계가 한글 세 바이트와 CRLF의 모든 자리에 걸리게 한다.
    for shift in 1..=6 {
        let text = format!("{}\r\n{base}", "a".repeat(shift));
        let expected = whole(&text, Form::BlankLine);
        assert_eq!(expected.kind, TocKind::Chapters);
        assert!(
            scan(text.as_bytes(), format(UTF_8, Form::BlankLine)) == expected,
            "앞에 {shift}바이트를 더했을 때 목차가 다르다"
        );
    }
}

#[test]
fn newline_split_across_blocks_is_one_newline() {
    let head = "a".repeat(BLOCK_LEN - 1);
    // CR은 첫 블록의 마지막 바이트고 LF는 다음 블록의 첫 바이트다.
    let text = format!("{head}\r\n1화\r\n\r\n바람이 불었다.\r\n");
    assert_eq!(text.as_bytes()[BLOCK_LEN - 1], b'\r');
    let toc = scan(text.as_bytes(), format(UTF_8, Form::LinePerParagraph));
    assert_eq!(toc, whole(&text, Form::LinePerParagraph));

    // 줄바꿈을 둘로 세면 빈 줄이 생겨 이어지는 줄에서 새 문단이 시작한다.
    let next = "b".repeat(20_000);
    let text = format!("{head}\r\n{next}\r\n\u{3000}{next}\r\n");
    let toc = scan(text.as_bytes(), format(UTF_8, Form::Indent));
    assert_eq!(toc, whole(&text, Form::Indent));
}

#[test]
fn offsets_point_at_titles_in_every_encoding() {
    let text = common::novel(9, 3_000);
    let titles: Vec<String> = whole(&text, Form::BlankLine)
        .entries
        .into_iter()
        .map(|entry| entry.title)
        .collect();
    assert_eq!(titles.len(), 3_002, "프롤로그와 에필로그가 있다");
    let cases = [
        (EUC_KR, common::encode(EUC_KR, &text)),
        (UTF_16LE, common::utf16le(&text)),
        (UTF_16BE, common::utf16be(&text)),
    ];
    for (encoding, bytes) in cases {
        assert!(bytes.len() > BLOCK_LEN, "블록이 둘 이상이어야 한다");
        let toc = scan(&bytes, format(encoding, Form::BlankLine));
        assert_eq!(toc.entries.len(), titles.len(), "{}", encoding.name());
        for (entry, title) in toc.entries.iter().zip(&titles) {
            assert_eq!(&entry.title, title);
            let after = &bytes[entry.offset as usize..];
            let after = &after[..after.len().min(4 * title.len())];
            let (found, _) = encoding.decode_without_bom_handling(after);
            assert!(found.starts_with(title), "{title}의 위치가 어긋났다");
        }
    }
}

#[test]
fn blocks_are_the_file_in_order() {
    let mut bytes = b"\xef\xbb\xbf".to_vec();
    bytes.extend(common::novel(5, 6_000).into_bytes());
    let mut format = format(UTF_8, Form::BlankLine);
    format.start = 3;
    let (mut seen, mut blocks) = (Vec::new(), 0);
    build_toc(&mut Cursor::new(&bytes), format, |block| {
        assert!(!block.is_empty() && block.len() <= BLOCK_LEN);
        seen.extend_from_slice(block);
        blocks += 1;
        ControlFlow::Continue(())
    })
    .unwrap();
    assert!(seen == bytes, "해시에 넣을 바이트가 원본과 다르다");
    assert_eq!(blocks, bytes.len().div_ceil(BLOCK_LEN));
}

#[test]
fn stops_at_the_block_that_asks_to_stop() {
    let bytes = vec![b'a'; 5 * BLOCK_LEN];
    let mut blocks = 0;
    let toc = build_toc(
        &mut Cursor::new(&bytes),
        format(UTF_8, Form::LinePerParagraph),
        |_| {
            blocks += 1;
            if blocks == 2 {
                ControlFlow::Break(())
            } else {
                ControlFlow::Continue(())
            }
        },
    );
    assert_eq!(toc.unwrap(), None);
    assert_eq!(blocks, 2, "멈추라고 한 뒤에 더 읽었다");
}

#[test]
fn file_without_newlines_is_split_at_characters() {
    let text = common::novel(7, 9_000).replace('\n', " ");
    for (encoding, bytes) in [
        (UTF_8, text.clone().into_bytes()),
        (EUC_KR, common::encode(EUC_KR, &text)),
        (UTF_16LE, common::utf16le(&text)),
        // 확실한 글자 경계가 하나도 없는 줄
        (EUC_KR, common::encode(EUC_KR, &"가".repeat(1_500_000))),
    ] {
        assert!(bytes.len() > 2 * BLOCK_LEN);
        // 앱처럼 파일 앞부분을 보고 문단 형태를 정한다. 1MB 안에 줄바꿈이 없어 줄 하나만 보인다.
        let format = Format::read(&mut Cursor::new(&bytes), encoding, 0).unwrap();
        let toc = scan(&bytes, format);
        assert_eq!(toc.kind, TocKind::Parts);
        assert!(
            toc.entries.len() > 1,
            "{}: 긴 줄을 나누지 않았다. 형태 {:?}",
            encoding.name(),
            format.form
        );
        for entry in &toc.entries {
            let tail = &bytes[entry.offset as usize..];
            let (decoded, broken) =
                encoding.decode_without_bom_handling(&tail[..tail.len() / 2 * 2]);
            assert!(!broken, "글자 중간에서 끊었다");
            assert!(!decoded.is_empty());
        }
    }
}
