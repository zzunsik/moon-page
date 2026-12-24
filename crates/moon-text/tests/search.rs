//! 본문 검색(SEARCH-01). 결과의 바이트는 원본에서 글자가 시작하는 곳이다.

mod common;

use std::io::Cursor;
use std::ops::ControlFlow;

use encoding_rs::{EUC_KR, Encoding, UTF_8, UTF_16BE, UTF_16LE};
use moon_text::paragraph::{Form, Wrap, paragraphs};
use moon_text::scan::{BLOCK_LEN, Format};
use moon_text::search::{Hit, Query, QueryError, Step, search};
use moon_text::segment::Segments;

fn format(encoding: &'static Encoding, form: Form) -> Format {
    Format {
        encoding,
        start: 0,
        form,
    }
}

fn find(bytes: &[u8], format: Format, query: &str) -> Vec<Hit> {
    let mut hits = Vec::new();
    let query = Query::new(query).unwrap();
    search(&mut Cursor::new(bytes), format, &query, |step| {
        if let Step::Hit(hit) = step {
            hits.push(hit);
        }
        ControlFlow::Continue(())
    })
    .unwrap();
    hits
}

fn bytes_of(hits: &[Hit]) -> Vec<u64> {
    hits.iter().map(|hit| hit.byte).collect()
}

/// UTF-8 글을 줄마다 한 문단으로 보고 찾은 (바이트, 찾은 글).
fn find_in(text: &str, query: &str) -> Vec<(u64, String)> {
    let hits = find(
        text.as_bytes(),
        format(UTF_8, Form::LinePerParagraph),
        query,
    );
    hits.into_iter().map(|hit| (hit.byte, hit.text)).collect()
}

/// `needle`이 나오는 바이트를 글 전체에서 한 번에 찾은 것.
fn whole(text: &str, needle: &str) -> Vec<u64> {
    text.match_indices(needle)
        .map(|(at, _)| at as u64)
        .collect()
}

#[test]
fn matches_do_not_depend_on_block_boundaries() {
    let base = common::novel(3, 4_500).replace('\n', "\r\n");
    assert!(base.len() > 2 * BLOCK_LEN);
    let needle = "낡은 등대에서 편지를 펼쳐 읽었다.";
    // 앞에 1~6바이트를 더해, 블록 경계가 한글 세 바이트와 CRLF의 모든 자리에 걸리게 한다.
    for shift in 1..=6 {
        let text = format!("{}\r\n{base}", "a".repeat(shift));
        let hits = find(text.as_bytes(), format(UTF_8, Form::BlankLine), needle);
        assert!(hits.len() > 100);
        assert!(
            bytes_of(&hits) == whole(&text, needle),
            "앞에 {shift}바이트를 더했을 때 결과가 다르다"
        );
    }
}

#[test]
fn match_across_a_block_is_found_in_every_encoding() {
    let needle = "달빛이 등대를 비췄다";
    type Encoder = (&'static Encoding, fn(&str) -> Vec<u8>);
    let encoders: [Encoder; 4] = [
        (UTF_8, |text| text.as_bytes().to_vec()),
        (EUC_KR, |text| common::encode(EUC_KR, text)),
        (UTF_16LE, common::utf16le),
        (UTF_16BE, common::utf16be),
    ];
    for (encoding, encode) in encoders {
        let word = encode(needle);
        let unit = encode("a").len();
        // 짧은 줄로 채우면 디버그 빌드에서 오래 걸린다.
        let line = encode(&format!("{}\n", "바람이 불었다. ".repeat(400)));
        // 찾을 글의 모든 바이트가 한 번씩 블록의 첫 바이트가 된다.
        for inside in (0..=word.len()).step_by(unit) {
            let at = BLOCK_LEN - inside;
            let mut bytes = line.repeat(at / line.len());
            bytes.extend(encode("a").repeat((at - bytes.len()) / unit));
            assert_eq!(bytes.len(), at);
            bytes.extend(&word);
            bytes.extend(encode(".\n끝.\n"));

            let hits = find(&bytes, format(encoding, Form::LinePerParagraph), needle);

            assert_eq!(bytes_of(&hits), [at as u64], "{} {inside}", encoding.name());
            assert_eq!((&*hits[0].text, &*hits[0].after), (needle, "."));
        }
    }
}

#[test]
fn line_longer_than_many_blocks_loses_and_repeats_nothing() {
    // 줄바꿈 하나 없는 2.5MB. 찾을 말은 허용하는 가장 긴 것이다.
    let long: String = common::novel(5, 40).replace('\n', " ");
    let needle: String = long.chars().skip(500).take(1_000).collect();
    let needle = needle.trim();
    let filler = "바람이 불었다. ".repeat(1_400);
    let mut text = String::new();
    while text.len() < 5 * BLOCK_LEN / 2 {
        text.push_str(&filler);
        text.push_str(needle);
        text.push('.');
    }
    let expected = whole(&text, needle);
    assert!(expected.len() > 50);
    let hits = find(
        text.as_bytes(),
        format(UTF_8, Form::LinePerParagraph),
        needle,
    );
    assert!(bytes_of(&hits) == expected, "UTF-8");

    let mut at = 0;
    let expected: Vec<u64> = text
        .split(needle)
        .map(|between| {
            let found = at + common::encode(EUC_KR, between).len();
            at = found + common::encode(EUC_KR, needle).len();
            found as u64
        })
        .collect();
    let bytes = common::encode(EUC_KR, &text);
    let hits = find(&bytes, format(EUC_KR, Form::LinePerParagraph), needle);
    // 마지막 조각 뒤에는 찾을 말이 없다.
    assert!(bytes_of(&hits) == expected[..expected.len() - 1], "CP949");
}

#[test]
fn matches_do_not_overlap_where_a_long_paragraph_is_cut() {
    // 앞의 글자 수를 바꿔, 끊는 자리가 일치의 처음, 가운데, 끝에 한 번씩 오게 한다.
    for shift in 0..3 {
        let text = format!("{}{}", "나".repeat(shift), "아".repeat(800_000));
        assert!(text.len() > 2 * BLOCK_LEN);
        let hits = find(
            text.as_bytes(),
            format(UTF_8, Form::LinePerParagraph),
            "아아아",
        );
        assert!(
            bytes_of(&hits) == whole(&text, "아아아"),
            "앞에 {shift}자: {}개",
            hits.len()
        );
    }
}

/// 한글 음절을 자모로 나눈 글(NFD).
fn split_jamo(text: &str) -> String {
    let split = |c: char| {
        let index = u32::from(c).wrapping_sub(0xac00);
        let parts = if index < 11_172 {
            let tail = (!index.is_multiple_of(28)).then_some(0x11a7 + index % 28);
            [
                Some(0x1100 + index / 588),
                Some(0x1161 + index % 588 / 28),
                tail,
            ]
        } else {
            [Some(u32::from(c)), None, None]
        };
        parts.into_iter().flatten().filter_map(char::from_u32)
    };
    text.chars().flat_map(split).collect()
}

#[test]
fn text_around_a_match_is_whole_where_a_long_paragraph_is_cut() {
    // 열두 글자 안에 하나씩 나와, 어디서 끊어도 바로 뒤에 찾을 말이 있다. 번호가 있어 어긋나면 드러난다.
    let words: Vec<String> = (0..150_000).map(|i| format!("등불{i} 꺼진")).collect();
    let forms = [
        (Form::LinePerParagraph, " "),
        (Form::BlankLine, "\n"),
        (Form::HardWrap(Wrap::Words { width: 10 }), "\n"),
        (Form::HardWrap(Wrap::Chars { width: 10 }), " \n"),
    ];
    for (form, between) in forms {
        let text = words.join(between);
        assert!(text.len() > 2 * BLOCK_LEN);
        let [paragraph] = &paragraphs(&text, form)[..] else {
            panic!("{form:?}: 한 문단이어야 한다")
        };
        let shown = &paragraph.text;
        let expected: Vec<[String; 3]> = whole(shown, "등불")
            .into_iter()
            .map(|at| {
                let (before, rest) = shown.split_at(usize::try_from(at).unwrap());
                let from = before.char_indices().rev().nth(11);
                let (found, after) = rest.split_at("등불".len());
                [
                    before[from.map_or(0, |(at, _)| at)..].to_owned(),
                    found.to_owned(),
                    after.chars().take(40).collect(),
                ]
            })
            .collect();
        for split in [false, true] {
            let as_saved = |text: &str| match split {
                true => split_jamo(text),
                false => text.to_owned(),
            };
            let text = as_saved(&text);
            let hits = find(text.as_bytes(), format(UTF_8, form), "등불");
            assert_eq!(hits.len(), expected.len(), "{form:?} {split}");
            for (hit, expected) in hits.iter().zip(&expected) {
                let found = [&hit.before, &hit.text, &hit.after].map(String::as_str);
                assert_eq!(
                    found,
                    expected.each_ref().map(|one| as_saved(one)),
                    "{form:?}, 자모를 나눔: {split}, {}바이트",
                    hit.byte
                );
            }
        }
    }
}

#[test]
fn paragraph_of_many_lines_longer_than_a_block_is_searched_whole() {
    // 앞에만 빈 줄이 있고 뒤로는 없는 파일이다.
    let line = "바람이 등대를 흔들었다";
    let text = format!("첫 줄\n\n{}", format!("{line}\n").repeat(80_000));
    assert!(text.len() > 2 * BLOCK_LEN);
    let hits = find(
        text.as_bytes(),
        format(UTF_8, Form::BlankLine),
        "흔들었다 바람이",
    );
    // 줄바꿈은 빈칸과 같고, 앞의 일치가 다음 줄의 머리를 쓴다.
    assert_eq!(hits.len(), 79_999);
    assert_eq!(hits[0].text, "흔들었다\n바람이");
}

#[test]
fn unwrapped_lines_are_searched_as_they_are_shown() {
    let chars = Form::HardWrap(Wrap::Chars { width: 20 });
    let words = Form::HardWrap(Wrap::Words { width: 20 });
    // 스무 글자에서 끊은 줄. 낱말 가운데서 끊겼다.
    let text = "바람이 불자 등대의 불빛이 흔들렸고 달\n빛이 물결 위에 길게 내려앉아 있었다.\n";
    assert_eq!(text.lines().next().unwrap().chars().count(), 21);
    let hits = find(text.as_bytes(), format(UTF_8, chars), "달빛이 물결");
    assert_eq!(bytes_of(&hits), whole(text, "달\n빛이"));
    assert_eq!(hits[0].text, "달빛이 물결");

    let text = "바람이 불자 등대의 불빛이  \n흔들렸고 달빛이 물결 위에\n내려앉았다.\n";
    let joined = &paragraphs(text, words)[0].text;
    assert!(joined.contains("불빛이 흔들렸고"), "{joined}");
    let hits = find(text.as_bytes(), format(UTF_8, words), "불빛이 흔들렸고");
    assert_eq!(bytes_of(&hits), whole(text, "불빛이"));

    // 문단 사이는 넘지 않는다.
    let text = "바람이 불었다.\n\n달이 떴다.\n";
    let hits = find(
        text.as_bytes(),
        format(UTF_8, Form::BlankLine),
        "불었다. 달이",
    );
    assert_eq!(hits, []);
}

#[test]
fn case_and_split_jamo_do_not_matter() {
    // 앞의 글자들은 소문자로 바꾸면 길이가 달라지거나 두 글자가 된다.
    let text = "ȺİMoon moon MOON ΜΟΟΝ";
    let expected = [("Moon", 4), ("moon", 9), ("MOON", 14)];
    let expected = expected.map(|(found, at)| (at, found.to_owned()));
    assert_eq!(find_in(text, "mOOn"), expected);

    // "각하 가"를 자모로 나눈 글.
    let split = "\u{1100}\u{1161}\u{11a8}\u{1112}\u{1161} \u{1100}\u{1161}";
    assert_eq!(find_in(split, "각하"), [(0, split[..15].to_owned())]);
    assert_eq!(find_in(split, "가"), [(16, split[16..].to_owned())]);
    assert_eq!(find_in("나는 각하 가", split), [(7, "각하 가".to_owned())]);
    // 받침만 나뉜 글자.
    assert_eq!(find_in("가\u{11a8}", "각"), [(0, "가\u{11a8}".to_owned())]);
    // 전각과 반각은 다르다.
    assert_eq!(find_in("ＭＯＯＮ", "moon"), []);
    assert_eq!(find_in("ＭＯＯＮ", "ｍｏｏｎ").len(), 1);
}

#[test]
fn overlapping_matches_count_once() {
    let found = |text| bytes_of(&find(text, format(UTF_8, Form::LinePerParagraph), "아아"));
    assert_eq!(found("아아아".as_bytes()), [0]);
    assert_eq!(found("아아아아".as_bytes()), [0, 6]);
}

#[test]
fn malformed_bytes_do_not_shift_the_matches_after_them() {
    let mut bytes = "달\n바람 ".as_bytes().to_vec();
    bytes.extend([0xff, 0xec, 0x9d]);
    bytes.extend("달이 떴다".as_bytes());
    let hits = find(&bytes, format(UTF_8, Form::LinePerParagraph), "달이");
    assert_eq!(bytes_of(&hits), [14]);
    assert_eq!(hits[0].before, "바람 \u{fffd}\u{fffd}");
}

#[test]
fn match_comes_with_the_text_around_it_in_the_same_paragraph() {
    let long = "가나다라마바사아자차".repeat(6);
    let text = format!("앞 문단\n{long}등대{long}\n뒤 문단\n");
    let hits = find(
        text.as_bytes(),
        format(UTF_8, Form::LinePerParagraph),
        "등대",
    );
    let [hit] = &hits[..] else { panic!("{hits:?}") };
    assert_eq!(hit.before, "자차가나다라마바사아자차");
    assert_eq!(hit.after, "가나다라마바사아자차".repeat(4));
}

#[test]
fn found_byte_leads_back_to_the_same_text_on_screen() {
    let text = format!("\u{feff}{}", common::novel(7, 60));
    let format = Format {
        encoding: UTF_8,
        start: 3,
        form: Form::BlankLine,
    };
    let hits = find(text.as_bytes(), format, "오래된 시계탑");
    assert!(hits.len() > 20);
    let mut file = Cursor::new(text.as_bytes());
    let mut segments = Segments::new(&mut file, format, None).unwrap();
    for hit in hits {
        let segment = segments.at(hit.byte).unwrap();
        let place = segment.place_of(hit.byte).unwrap();
        let paragraph = &segment.paragraphs[place.paragraph].text;
        let units: Vec<u16> = paragraph.encode_utf16().skip(place.unit).collect();
        assert!(String::from_utf16_lossy(&units).starts_with(&hit.text));
    }
}

#[test]
fn search_stops_when_told() {
    let text = "달이 떴다.\n".repeat(200_000);
    let mut steps = Vec::new();
    let query = Query::new("달").unwrap();
    let format = format(UTF_8, Form::LinePerParagraph);
    search(&mut Cursor::new(&text), format, &query, |step| {
        steps.push(step);
        match steps.len() {
            3 => ControlFlow::Break(()),
            _ => ControlFlow::Continue(()),
        }
    })
    .unwrap();
    assert!(
        matches!(&steps[..], [Step::Read(read), Step::Hit(_), Step::Hit(_)] if *read == BLOCK_LEN as u64),
        "{} 걸음",
        steps.len()
    );
}

#[test]
fn query_is_trimmed_and_counted_in_characters() {
    let checked = |text: &str| Query::new(text).err();
    assert_eq!(checked(" \t\u{3000}\n"), Some(QueryError::Empty));
    assert_eq!(checked(""), Some(QueryError::Empty));
    // 이모지는 UTF-16으로 둘, UTF-8로 넷이지만 한 글자다.
    let longest = "🌙".repeat(1_000);
    assert_eq!(checked(&format!("  {longest}\n")), None);
    assert_eq!(checked(&format!("{longest}달")), Some(QueryError::TooLong));

    assert_eq!(find_in("바람 달 바람", " 달 "), [(7, "달".to_owned())]);
    assert_eq!(find_in(&longest, &longest).len(), 1);
}

#[test]
fn part_of_a_letter_is_not_found_where_a_long_paragraph_is_cut() {
    // 끊는 곳이 나뉜 자모의 어느 자리에 오든, `한`에서 모음이나 받침만 찾아지지 않는다.
    // 두 번 끊기는 길이다. 한 번만 끊기는 길이로는 틀려도 드러나지 않는다.
    let letter = split_jamo("한");
    assert_eq!(letter, "\u{1112}\u{1161}\u{11ab}");
    let count = 9 * BLOCK_LEN / 4 / letter.len();
    for shift in [0, 3, 6] {
        let text = ".".repeat(shift) + &letter.repeat(count);
        for part in ["\u{1161}", "\u{11ab}"] {
            assert_eq!(find_in(&text, part), [], "앞에 {shift}바이트, {part:?}");
        }
        assert_eq!(find_in(&text, "한").len(), count, "앞에 {shift}바이트");
    }
}
