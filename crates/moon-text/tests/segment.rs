//! 조각 만들기와 위치 대응표(docs/architecture.md 4.1절, 4.4절).

mod common;
mod prose;

use std::io::{self, Cursor, Read, Seek, SeekFrom};
use std::ops::ControlFlow;

use encoding_rs::{EUC_KR, Encoding, GBK, SHIFT_JIS, UTF_8, UTF_16BE, UTF_16LE};
use moon_text::chapter::{Toc, TocKind};
use moon_text::encoding::{decode, detect, read_head};
use moon_text::paragraph::{Form, Wrap, paragraphs};
use moon_text::scan::{Format, build_toc};
use moon_text::segment::{MAX_CHARS, Place, Segment, Segments};
use prose::{Prose, wrap_chars, wrap_words};

/// 인코딩마다 시험을 따로 만든다. nextest가 나눠 돌려 오래 걸리지 않는다.
macro_rules! for_each_encoding {
    ($($name:ident),+ $(,)?) => {
        mod utf8 { $(#[test] fn $name() { super::$name(encoding_rs::UTF_8); })+ }
        mod cp949 { $(#[test] fn $name() { super::$name(encoding_rs::EUC_KR); })+ }
        mod utf16le { $(#[test] fn $name() { super::$name(encoding_rs::UTF_16LE); })+ }
        mod utf16be { $(#[test] fn $name() { super::$name(encoding_rs::UTF_16BE); })+ }
    };
}

for_each_encoding!(
    chained_segments_equal_the_whole_text,
    every_character_maps_to_its_source_byte_and_back,
    paragraphs_over_the_limit_are_split_without_losing_text,
    blank_run_near_the_limit_keeps_the_next_long_line_whole,
    random_texts_with_long_blank_runs_lose_nothing,
    saved_position_opens_the_segment_with_that_character,
);

const ENCODINGS: [&Encoding; 4] = [UTF_8, EUC_KR, UTF_16LE, UTF_16BE];

/// 시험할 책 하나.
struct Book {
    file: Cursor<Vec<u8>>,
    format: Format,
}

impl Book {
    fn new(encoding: &'static Encoding, text: &str) -> Self {
        Self::from_bytes(encoding, 0, encode(encoding, text))
    }

    fn from_bytes(encoding: &'static Encoding, bom_len: usize, bytes: Vec<u8>) -> Self {
        let mut file = Cursor::new(bytes);
        let format = Format::read(&mut file, encoding, bom_len).unwrap();
        Self { file, format }
    }

    fn bytes(&self) -> &[u8] {
        self.file.get_ref()
    }

    fn len(&self) -> u64 {
        self.bytes().len() as u64
    }

    fn toc(&mut self) -> Toc {
        build_toc(&mut self.file, self.format, |_| ControlFlow::Continue(()))
            .unwrap()
            .expect("멈추지 않았다")
    }

    fn segments<'a>(&'a mut self, toc: Option<&'a Toc>) -> Segments<'a, Cursor<Vec<u8>>> {
        Segments::new(&mut self.file, self.format, toc).unwrap()
    }

    /// 처음부터 "다음"으로 끝까지 받는다.
    fn forward(&mut self, toc: Option<&Toc>) -> Vec<Segment> {
        let mut from = self.format.start;
        let mut segments = self.segments(toc);
        let mut found = Vec::new();
        while let Some(segment) = segments.next(from).unwrap() {
            assert!(segment.range.end > from, "앞으로 나아가지 않았다");
            from = segment.range.end;
            found.push(segment);
        }
        found
    }

    /// 끝부터 "이전"으로 처음까지 받아 앞에서부터 늘어놓는다.
    fn backward(&mut self, toc: Option<&Toc>) -> Vec<Segment> {
        let mut from = self.len();
        let mut segments = self.segments(toc);
        let mut found = Vec::new();
        while let Some(segment) = segments.prev(from).unwrap() {
            assert!(segment.range.start < from, "뒤로 나아가지 않았다");
            from = segment.range.start;
            found.push(segment);
        }
        found.reverse();
        found
    }
}

/// encoding_rs는 UTF-16으로 쓰지 않으므로 따로 바꾼다.
fn encode(encoding: &'static Encoding, text: &str) -> Vec<u8> {
    if encoding == UTF_16LE {
        common::utf16le(text)
    } else if encoding == UTF_16BE {
        common::utf16be(text)
    } else {
        common::encode(encoding, text)
    }
}

fn texts(segments: &[Segment]) -> Vec<&str> {
    let paragraphs = segments.iter().flat_map(|one| &one.paragraphs);
    paragraphs.map(|one| one.text.as_str()).collect()
}

fn without_spaces<'a>(texts: impl IntoIterator<Item = &'a str>) -> String {
    let chars = texts.into_iter().flat_map(str::chars);
    chars.filter(|c| !c.is_whitespace()).collect()
}

/// 상한에 견줄 글자 수. 줄바꿈은 종류와 관계없이 하나로 센다.
fn chars_in(book: &Book, range: &std::ops::Range<u64>) -> usize {
    let raw = &book.bytes()[range.start as usize..range.end as usize];
    let text = decode(book.format.encoding, raw);
    text.replace("\r\n", "\n").chars().count()
}

/// 조각이 처음부터 끝까지 빈틈없이 이어지고 모두 상한 안인지 본다.
#[track_caller]
fn assert_seamless(segments: &[Segment], book: &Book) {
    let mut at = book.format.start;
    for segment in segments {
        assert_eq!(segment.range.start, at, "조각 사이가 비었거나 겹쳤다");
        at = segment.range.end;
        let chars = chars_in(book, &segment.range);
        assert!(chars <= MAX_CHARS, "{chars}자라 상한을 넘었다");
    }
    assert_eq!(at, book.len(), "끝까지 오지 않았다");
}

/// 조각의 모든 글자를 원본 바이트로 바꿔, 그 바이트에 같은 글자가 있고 되돌리면 같은 자리인지 본다.
#[track_caller]
fn assert_places(segment: &Segment, bytes: &[u8], encoding: &'static Encoding) {
    for (paragraph, one) in segment.paragraphs.iter().enumerate() {
        let mut unit = 0;
        for c in one.text.chars() {
            let place = Place { paragraph, unit };
            let byte = segment.byte_at(place).expect("있는 자리다");
            let after = &bytes[byte as usize..bytes.len().min(byte as usize + 4)];
            let found = decode(encoding, after).chars().next();
            let newline = found.is_some_and(|found| "\r\n".contains(found));
            // 하드 랩을 이을 때 넣은 빈칸은 원본의 줄바꿈이나 줄 끝 빈칸 자리다.
            let same = found == Some(c)
                || (c.is_whitespace() && (newline || found.is_some_and(char::is_whitespace)));
            assert!(same, "{place:?} {c:?}의 바이트 {byte}에 {found:?}가 있다");
            if !newline {
                assert_eq!(
                    segment.place_of(byte),
                    Some(place),
                    "{c:?}가 있는 바이트 {byte}"
                );
            }
            unit += c.len_utf16();
        }
        assert_eq!(
            segment.byte_at(Place { paragraph, unit: 0 }),
            Some(one.byte),
            "문단의 시작 바이트"
        );
        assert_eq!(
            segment.byte_at(Place {
                paragraph,
                unit: unit + 1
            }),
            None,
            "문단 밖의 자리"
        );
    }
}

/// 문단 형태마다 조각이 둘 이상 나오는 크기의 글.
fn shaped_texts() -> Vec<(&'static str, String)> {
    let paragraphs = Prose::new(27).paragraphs(1_500);
    let join = |separator: &str, shape: &dyn Fn(&str) -> String| {
        let shaped: Vec<String> = paragraphs.iter().map(|one| shape(one)).collect();
        shaped.join(separator) + "\n"
    };
    vec![
        ("빈 줄", join("\n\n", &str::to_owned)),
        ("들여쓰기", join("\r\n", &|one| format!("\u{3000}{one}"))),
        ("한 줄 한 문단", join("\r", &str::to_owned)),
        ("글자 수 하드 랩", join("\n\n", &|one| wrap_chars(one, 35))),
        (
            "낱말 하드 랩",
            join("\r\n\r\n", &|one| wrap_words(one, 40).replace('\n', "\r\n")),
        ),
    ]
}

#[track_caller]
fn chained_segments_equal_the_whole_text(encoding: &'static Encoding) {
    for (name, text) in shaped_texts() {
        let mut book = Book::new(encoding, &text);
        let whole = paragraphs(&text, book.format.form);
        let whole: Vec<&str> = whole.iter().map(|one| one.text.as_str()).collect();
        for (way, segments) in [("다음", book.forward(None)), ("이전", book.backward(None))] {
            let label = format!("{name}, {}, {way}", encoding.name());
            assert!(segments.len() > 2, "{label}: 조각 하나로는 경계를 못 본다");
            assert_seamless(&segments, &book);
            assert!(
                texts(&segments) == whole,
                "{label}: 이은 문단이 글 전체를 나눈 문단과 다르다"
            );
        }
    }
}

#[track_caller]
fn every_character_maps_to_its_source_byte_and_back(encoding: &'static Encoding) {
    for (_, text) in shaped_texts() {
        // 조각 하나만 본다. 위치 대응표는 조각마다 따로다.
        let text: String = text.chars().take(4_000).collect();
        let mut book = Book::new(encoding, &text);
        let segment = book.segments(None).at(0).unwrap();
        assert_places(&segment, book.bytes(), encoding);
    }
}

#[test]
fn indented_continuation_lines_keep_their_source() {
    let lines = [
        "\t바람이 멎고 나자 언덕 아래에서 종소리가 들려",
        "\t왔다. 이안은 젖은 외투를 벗어 난로 옆에 걸고",
        " 창가에 앉아 식은 차를 마셨다. 문밖에서 누군가 ",
        "  \t조용히 이름을 불렀지만 대답하지 않았다.",
    ];
    for newline in ["\n", "\r\n"] {
        let text = lines.join(newline);
        for wrap in [Wrap::Chars { width: 26 }, Wrap::Words { width: 26 }] {
            for encoding in ENCODINGS {
                let mut book = Book::new(encoding, &text);
                book.format.form = Form::HardWrap(wrap);
                let segment = book.segments(None).at(0).unwrap();
                assert!(
                    segment.paragraphs.len() < lines.len(),
                    "줄을 잇지 않아 시험이 되지 않는다: {:?}",
                    segment.paragraphs
                );
                assert_places(&segment, book.bytes(), encoding);
            }
        }
    }
}

/// 대사와 지문을 한 줄씩 쓴 글. 화면은 이 LF에서 줄을 바꾼다(#239).
#[test]
fn line_breaks_inside_paragraphs_stay_and_keep_their_source() {
    let scenes: Vec<String> = (1..=60)
        .map(|i| {
            format!(
                "“{i}번째 배가 보여?”\n이안이 물었다.  \n     별 {i}개\n\t노인은 대답하지 않았다."
            )
        })
        .collect();
    let indented: Vec<String> = scenes
        .iter()
        .map(|scene| {
            let (first, _) = scene.split_once('\n').unwrap();
            format!("\u{3000}{scene}\n\u{3000}{first}\n\u{3000}{first}\n\u{3000}{first}\n\u{3000}{first}")
        })
        .collect();
    for (form, text) in [
        (Form::BlankLine, scenes.join("\n\n")),
        (Form::Indent, indented.join("\n")),
    ] {
        for newline in ["\n", "\r\n", "\r"] {
            for encoding in ENCODINGS {
                let mut book = Book::new(encoding, &text.replace('\n', newline));
                assert_eq!(book.format.form, form, "문단 형태를 잘못 판정했다");
                let segment = book.segments(None).at(0).unwrap();
                let found: Vec<&str> = segment
                    .paragraphs
                    .iter()
                    .map(|one| one.text.as_str())
                    .filter(|text| text.contains('\n'))
                    .collect();
                assert_eq!(found, scenes, "{newline:?}: 문단 안의 줄이 파일과 다르다");
                assert_places(&segment, book.bytes(), encoding);
            }
        }
    }
}

#[test]
fn broken_bytes_and_surrogate_pairs_do_not_shift_places() {
    // "가", 깨진 첫 바이트, "나", 깨진 두 바이트, "다."
    let cp949 = b"\xb0\xa1\xff \xb3\xaa\xb0\x20\xb4\xd9.".to_vec();
    let mut utf8 = "가".as_bytes().to_vec();
    utf8.extend(b"\xe3\x81\xe3\x81");
    utf8.extend("나🌙\u{1f468}\u{200d}\u{1f469}다.".as_bytes());
    let cases = [
        (EUC_KR, cp949),
        (UTF_8, utf8),
        (UTF_16LE, common::utf16le("가🌙나\u{1f319}다.")),
        (SHIFT_JIS, common::encode(SHIFT_JIS, "月が出たｱｲ。表示。")),
        // GB18030의 4바이트 글자가 든다.
        (GBK, b"\xd4\xc2\x81\x30\x81\x30\xb9\xe2".to_vec()),
    ];
    for (encoding, bytes) in cases {
        let mut book = Book::from_bytes(encoding, 0, bytes);
        let whole = decode(encoding, book.bytes()).into_owned();
        let segment = book.segments(None).at(0).unwrap();
        assert_eq!(texts(std::slice::from_ref(&segment)), [whole.as_str()]);
        assert_places(&segment, book.bytes(), encoding);
    }
}

#[test]
fn broken_bytes_keep_where_they_start() {
    let bytes = [b"\xea\xb0\x80\xe3\x81\xe3\x81".as_slice(), "나".as_bytes()].concat();
    let mut book = Book::from_bytes(UTF_8, 0, bytes);
    let segment = book.segments(None).at(0).unwrap();
    assert_eq!(segment.paragraphs[0].text, "가\u{fffd}\u{fffd}나");
    let starts = [0, 1, 2, 3].map(|unit| segment.byte_at(Place { paragraph: 0, unit }));
    assert_eq!(starts, [0, 3, 5, 7].map(Some));
}

#[test]
fn segments_never_start_inside_a_character() {
    // 둘째 바이트가 ASCII 글자인 확장 한글, 4바이트 글자(GB18030), 서로게이트 쌍을 섞는다.
    let cases = [
        (EUC_KR, encode(EUC_KR, "가a똠방각하 펲시 1뷁2가나다")),
        (
            GBK,
            b"\xd4\xc2\x81\x30\x81\x30\x81\x30\x81\x311\xb9\xe22\x81\x40a".to_vec(),
        ),
        (SHIFT_JIS, encode(SHIFT_JIS, "表示ソ1能aｱ2十")),
        (UTF_8, "가a🌙1é나".as_bytes().to_vec()),
        (UTF_16LE, common::utf16le("가a🌙1나🌙")),
        (UTF_16BE, common::utf16be("가a🌙1나🌙")),
    ];
    for (encoding, bytes) in cases {
        // 글자마다 다시 써 보고 길이로 시작 위치를 센다.
        let mut starts = Vec::new();
        for c in decode(encoding, &bytes).chars() {
            let len = match (encoding, c) {
                // encoding_rs의 GBK는 4바이트 글자를 쓰지 못한다.
                _ if encoding == GBK && !c.is_ascii() => {
                    let second = bytes[starts.len() + 1];
                    if second.is_ascii_digit() { 4 } else { 2 }
                }
                _ => encode(encoding, &c.to_string()).len(),
            };
            starts.extend(vec![starts.len() as u64; len]);
        }
        assert_eq!(starts.len(), bytes.len(), "글자 길이를 잘못 셌다");
        let mut book = Book::from_bytes(encoding, 0, bytes);
        for (byte, start) in (0..).zip(starts) {
            let segment = book.segments(None).next(byte).unwrap().unwrap();
            assert_eq!(segment.range.start, start, "{} {byte}", encoding.name());
        }
    }
}

#[test]
fn window_starting_inside_a_wrapped_line_finds_real_paragraphs() {
    // 그림 문자만 있는 줄은 구분선으로 보므로 확장 한자를 쓴다.
    // 4바이트 글자로 채우면 글자 수보다 읽는 바이트가 먼저 차서, 창이 줄 중간에서 시작한다.
    let wide = |c: char| {
        if ('가'..='힣').contains(&c) {
            '𠀀'
        } else {
            c
        }
    };
    let paragraphs_of = |seed: u64| -> Vec<String> {
        let paragraphs = Prose::new(seed).paragraphs(1_500);
        paragraphs
            .iter()
            .map(|one| one.chars().map(wide).collect())
            .collect()
    };
    for seed in 1..=4 {
        let wrapped: Vec<String> = paragraphs_of(seed)
            .iter()
            .map(|one| wrap_chars(one, 35))
            .collect();
        let text = wrapped.join("\n\n");
        for encoding in [UTF_8, UTF_16LE] {
            let mut book = Book::new(encoding, &text);
            assert!(matches!(book.format.form, Form::HardWrap(_)));
            let whole = paragraphs(&text, book.format.form);
            let whole: Vec<&str> = whole.iter().map(|one| one.text.as_str()).collect();
            let segments = book.backward(None);
            assert!(segments.len() > 2);
            assert!(texts(&segments) == whole, "문단 중간에서 나눴다");
        }
    }
}

#[test]
fn place_in_a_gap_moves_to_the_next_character() {
    let mut book = Book::new(UTF_8, "\n가나\n\n  다라\n\n");
    let segment = book.segments(None).at(0).unwrap();
    let place = |paragraph, unit| Some(Place { paragraph, unit });
    assert_eq!(segment.place_of(0), place(0, 0), "첫 문단 앞의 빈 줄");
    assert_eq!(segment.place_of(5), place(0, 1), "글자 중간의 바이트");
    assert_eq!(segment.place_of(7), place(1, 0), "첫 문단 끝의 줄바꿈");
    assert_eq!(segment.place_of(8), place(1, 0), "문단 사이의 빈 줄");
    assert_eq!(segment.place_of(9), place(1, 0), "들여쓰기");
    assert_eq!(segment.place_of(17), place(1, 2), "마지막 문단 뒤");
    assert_eq!(segment.place_of(100), None, "조각 밖");
}

/// 상한보다 긴 문단. 이름, 글, 문단 형태.
fn huge_paragraphs() -> Vec<(&'static str, String)> {
    let mut prose = Prose::new(271);
    let sentences = |prose: &mut Prose, count: usize, separator: &str| {
        let sentences: Vec<String> = (0..count).map(|_| prose.sentence()).collect();
        sentences.join(separator)
    };
    let one_line = sentences(&mut prose, 4_000, " ");
    let scenes: Vec<String> = (0..3).map(|_| sentences(&mut prose, 2_000, "\n")).collect();
    vec![
        ("줄바꿈 없음", one_line.clone()),
        (
            "앞뒤에 빈 줄과 짧은 문단",
            format!("\n\n제1화\n\n{one_line}\n\n\n끝난 뒤의 문단.\n\n"),
        ),
        // 대사가 많아 빈 줄 비율이 낮으면 줄마다 문단이므로, 앞부분에 빈 줄을 넣어 빈 줄 형태로 만든다.
        (
            "장면 사이에만 빈 줄",
            format!(
                "{}\n\n{}",
                sentences(&mut prose, 1_100, "\n\n"),
                scenes.join("\n\n")
            ),
        ),
        (
            "빈칸 없음",
            without_spaces([one_line.as_str()]).replace(['.', ','], ""),
        ),
        ("빈칸이 아주 김", format!("가{}나", " ".repeat(100_000))),
        (
            "빈 줄이 아주 많음",
            format!("{one_line}{}나", "\n".repeat(100_000)),
        ),
        (
            "한글과 영문",
            one_line.replace("이안", "Ian").replace(' ', "x"),
        ),
    ]
}

#[track_caller]
fn paragraphs_over_the_limit_are_split_without_losing_text(encoding: &'static Encoding) {
    for (name, text) in huge_paragraphs() {
        let expected = without_spaces([text.as_str()]);
        let mut book = Book::new(encoding, &text);
        for (way, segments) in [("다음", book.forward(None)), ("이전", book.backward(None))] {
            let label = format!("{name}, {}, {way}", encoding.name());
            assert!(segments.len() > 1, "{label}: 나누지 않았다");
            for segment in &segments {
                let chars = chars_in(&book, &segment.range);
                assert!(chars <= MAX_CHARS, "{label}: {chars}자라 상한을 넘었다");
            }
            assert!(
                without_spaces(texts(&segments)) == expected,
                "{label}: 글자가 사라지거나 바뀌었다"
            );
        }
    }
}

/// "다음"과 "이전"으로 끝까지 받은 조각이 상한 안이고 원문에서 빈칸만 빠졌는지 본다.
#[track_caller]
fn assert_nothing_lost(book: &mut Book, label: &str) {
    let encoding = book.format.encoding;
    for (way, segments) in [("다음", book.forward(None)), ("이전", book.backward(None))] {
        let label = format!("{label}, {}, {way}", encoding.name());
        let mut at = book.format.start;
        let check_gap = |range: std::ops::Range<u64>| {
            assert!(range.start <= range.end, "{label}: 조각이 겹쳤다");
            let gap = decode(
                encoding,
                &book.bytes()[range.start as usize..range.end as usize],
            );
            assert!(
                gap.trim().is_empty(),
                "{label}: {range:?}의 글을 건너뛰었다"
            );
        };
        for segment in &segments {
            check_gap(at..segment.range.start);
            at = segment.range.end;
        }
        check_gap(at..book.len());
        for segment in &segments {
            let chars = chars_in(book, &segment.range);
            assert!(chars <= MAX_CHARS, "{label}: {chars}자라 상한을 넘었다");
        }
        let whole = decode(encoding, book.bytes());
        assert!(
            without_spaces(texts(&segments)) == without_spaces([&*whole]),
            "{label}: 글자가 사라지거나 바뀌었다"
        );
    }
}

#[track_caller]
fn blank_run_near_the_limit_keeps_the_next_long_line_whole(encoding: &'static Encoding) {
    let long = without_spaces([Prose::new(84).paragraphs(2_500).join("").as_str()]);
    let long: String = long.chars().take(100_000).collect();
    assert_eq!(long.chars().count(), 100_000);
    for blank_lines in 42_998..=43_001 {
        let blank = "\n".repeat(blank_lines);
        // 한 바이트 글자가 섞이면 줄머리 뒤의 남은 자리가 글자 하나의 중간에서 끝날 수 있다.
        for (name, text) in [
            ("빈 줄 뒤", format!("{blank}{long}")),
            ("빈 줄 뒤의 영문", format!("{blank}a{long}")),
            ("빈 줄 앞", format!("{long}{blank}")),
            ("사이", format!("{long}{blank}{long}")),
        ] {
            let mut book = Book::new(encoding, &text);
            assert_nothing_lost(&mut book, &format!("{name} {blank_lines}개"));
        }
    }
}

/// 글과 긴 빈칸을 섞는다. 빈칸 하나하나가 상한의 절반을 넘는다.
fn text_with_long_blank_runs(seed: u64, encoding: &'static Encoding) -> String {
    // SplitMix64: https://prng.di.unimi.it/splitmix64.c
    let mut state = seed;
    let mut below = |limit: usize| {
        state = state.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut mixed = state;
        mixed = (mixed ^ (mixed >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        (mixed ^ (mixed >> 31)) as usize % limit
    };
    let mut prose = Prose::new(seed);
    // 앞뒤의 빈칸은 조각이 거기서 시작하거나 끝나므로 상한을 딱 채우는 길이 근처로 둔다.
    let near_limit = MAX_CHARS - 3..MAX_CHARS + 3;
    let any = MAX_CHARS / 2 + 1..MAX_CHARS * 3 / 2;
    let mut text = String::new();
    for lengths in [near_limit.clone(), any, near_limit] {
        let length = lengths.start + below(lengths.len());
        text += &["\n", "\r\n", " ", "\u{3000}"][below(4)].repeat(length);
        if text.trim().is_empty() || below(3) > 0 {
            let body = prose.paragraphs(1 + below(700));
            text += &match below(4) {
                0 => body.join("\n\n"),
                1 => body.join("\r\n"),
                2 => body.join(" "),
                _ => without_spaces([body.join("").as_str()]),
            };
        }
        if encoding != EUC_KR && below(3) == 0 {
            text += &"🌙a".repeat(below(20_000));
        }
    }
    let length = MAX_CHARS - 3 + below(6);
    text + &["\n", "\r\n", " ", "\u{3000}"][below(4)].repeat(length)
}

#[track_caller]
fn random_texts_with_long_blank_runs_lose_nothing(encoding: &'static Encoding) {
    for seed in 1..=20 {
        let mut book = Book::new(encoding, &text_with_long_blank_runs(seed, encoding));
        assert_nothing_lost(&mut book, &format!("seed {seed}"));
    }
}

#[test]
fn line_cut_by_the_window_is_not_a_paragraph_start() {
    // 앞줄은 폭 40자에서 세 자가 남는다. 다음 줄의 첫 낱말은 다섯 자라 들어가지 않지만,
    // 창이 그 낱말의 첫 글자 뒤에서 끝나면 들어갈 수 있었던 것처럼 보인다.
    let line = format!("{} {}.", "𠀀".repeat(5), "𠀀".repeat(30));
    let paragraph = vec![line; 20].join("\n");
    let body = vec![paragraph; 100].join("\n\n");
    for encoding in [UTF_8, UTF_16LE] {
        // 앞의 글을 네 바이트씩 늘려 창 끝이 줄의 모든 글자에 걸리게 한다.
        for pad in 0..38 {
            let text = format!("{}\n\n{body}", "𠀀".repeat(pad + 1));
            let mut book = Book::new(encoding, &text);
            book.format.form = Form::HardWrap(Wrap::Words { width: 40 });
            let whole = paragraphs(&text, book.format.form);
            let whole: Vec<&str> = whole.iter().map(|one| one.text.as_str()).collect();
            assert_eq!(whole.len(), 101, "시료의 문단 수");
            let segments = book.forward(None);
            assert!(segments.len() > 2);
            assert!(
                texts(&segments) == whole,
                "{}, 앞에 {pad}자: 문단 중간에서 나눴다",
                encoding.name()
            );
        }
    }
}

#[test]
fn long_line_is_split_after_a_sentence() {
    let text = Prose::new(5).paragraphs(3_000).join(" ");
    let mut book = Book::new(EUC_KR, &text);
    let segments = book.forward(None);
    let (_, all_but_last) = segments.split_last().unwrap();
    assert!(!all_but_last.is_empty());
    for segment in all_but_last {
        let text = &segment.paragraphs.last().unwrap().text;
        assert!(text.ends_with('.'), "문장 중간에서 나눴다");
        let chars = text.chars().count();
        assert!(chars > MAX_CHARS / 2 - 1, "{chars}자로 너무 작게 나눴다");
    }
}

#[test]
fn only_the_rest_of_a_split_paragraph_is_marked_as_continued() {
    let long = "달이 떠올랐다. ".repeat(2 * MAX_CHARS / 9);
    let text = format!(
        "첫 줄이다.\n\n{long}\n\n{}",
        "짧은 문단이다.\n\n".repeat(9_000)
    );
    let mut book = Book::new(UTF_8, &text);

    let segments = book.forward(None);

    let continued: Vec<bool> = segments.iter().map(|one| one.continued).collect();
    let mid_line: Vec<bool> = segments
        .iter()
        .map(|one| one.range.start > 0 && !text[..one.range.start as usize].ends_with('\n'))
        .collect();
    assert_eq!(continued, mid_line);
    assert!(continued.contains(&true), "긴 문단을 나눈 조각이 없다");
    assert!(
        !continued.ends_with(&[true]),
        "문단 경계에서 나눈 조각이 없다"
    );
}

#[test]
fn middle_of_a_long_line_is_not_a_heading() {
    // 나눈 자리 바로 뒤에 제목 모양의 짧은 끝이 남게 한다.
    let body = "달이 떴다. ".repeat(6_142);
    let text = format!("{body}제3화");
    let mut book = Book::new(UTF_8, &text);
    let from = body.len() as u64;
    let tail = book.segments(None).next(from).unwrap().unwrap();
    assert_eq!(texts(std::slice::from_ref(&tail)), ["제3화"]);
    assert!(!tail.paragraphs[0].heading, "줄 중간은 제목이 아니다");
}

#[track_caller]
fn saved_position_opens_the_segment_with_that_character(encoding: &'static Encoding) {
    for (_, text) in shaped_texts().into_iter().chain(huge_paragraphs()) {
        let mut book = Book::new(encoding, &text);
        let len = book.len();
        // 글자 중간의 바이트도 섞인다. 인코딩을 바꿔 다시 그릴 때 생긴다.
        for byte in (0..=6).map(|step| len * step / 6) {
            let segment = book.segments(None).at(byte).unwrap();
            let range = segment.range.clone();
            assert!(chars_in(&book, &range) <= MAX_CHARS, "상한을 넘었다");
            let decoded = |from: u64, to: u64| {
                let raw = &book.bytes()[from as usize..to as usize];
                decode(encoding, raw).into_owned()
            };
            assert!(
                !decoded(range.start, range.end).contains('\u{fffd}'),
                "글자 중간에서 잘랐다"
            );
            assert!(!segment.paragraphs.is_empty(), "빈 조각이다");
            if range.contains(&byte) {
                continue;
            }
            // 빈 줄뿐인 곳이면 옆 조각이 온다. 사이에 글이 있으면 안 된다.
            let gap = if byte < range.start {
                decoded(byte & !1, range.start)
            } else {
                decoded(range.end, byte)
            };
            assert!(gap.trim().is_empty(), "{byte}가 {range:?}에 없다");
        }
    }
}

#[test]
fn segment_is_one_chapter_when_the_toc_is_ready() {
    let mut prose = Prose::new(40);
    let mut text = String::from("책 소개 한 줄.\n\n");
    for number in 1..=6 {
        // 4화만 상한보다 길다.
        let count = if number == 4 { 1_200 } else { 300 };
        let body = prose.paragraphs(count).join("\n\n");
        text += &format!("  제{number}화 달빛\n\n{body}\n\n");
    }
    for encoding in ENCODINGS {
        let mut book = Book::new(encoding, &text);
        let toc = book.toc();
        assert_eq!(toc.kind, TocKind::Chapters);
        assert_eq!(toc.entries.len(), 6);
        for segments in [book.forward(Some(&toc)), book.backward(Some(&toc))] {
            assert_seamless(&segments, &book);
            let mut chapters: Vec<_> = segments.iter().map(|one| one.chapter).collect();
            let pieces = chapters.iter().filter(|&&one| one == Some(3)).count();
            assert!(pieces > 1, "상한보다 긴 장을 나누지 않았다");
            chapters.dedup();
            assert_eq!(
                chapters,
                [None, Some(0), Some(1), Some(2), Some(3), Some(4), Some(5)]
            );
            let headings: Vec<&str> = segments
                .iter()
                .flat_map(|one| &one.paragraphs)
                .filter(|one| one.heading)
                .map(|one| one.text.as_str())
                .collect();
            let titles: Vec<&str> = toc.entries.iter().map(|one| one.title.as_str()).collect();
            assert_eq!(headings, titles);
        }

        // 장 안 어디를 열어도 그 장이 통째로 온다.
        let (start, end) = (toc.entries[1].offset, toc.entries[2].offset);
        for byte in [start, (start + end) / 2, end - 1] {
            let segment = book.segments(Some(&toc)).at(byte).unwrap();
            assert_eq!(segment.range, start..end);
        }
        let segment = book.segments(Some(&toc)).at(start).unwrap();
        assert_eq!(
            segment.place_of(start),
            Some(Place {
                paragraph: 0,
                unit: 0
            }),
            "들여쓴 제목으로 가면 제목 첫 글자다"
        );
    }
}

#[test]
fn headings_are_marked_before_the_toc_is_ready() {
    let mut book = Book::new(
        UTF_8,
        "제1화 등대\n\n불이 켜졌다.\n\n제2화\n\n바다가 잠잠했다.\n",
    );
    let segment = book.segments(None).at(0).unwrap();
    let headings: Vec<_> = segment.paragraphs.iter().map(|one| one.heading).collect();
    assert_eq!(headings, [true, false, true, false]);
    assert_eq!(segment.chapter, None);
}

#[test]
fn bom_is_not_part_of_the_first_line() {
    let text = "1화\n\n바람이 불었다.\n\n2화\n\n비가 왔다.\n";
    let cases = [
        (UTF_8, b"\xef\xbb\xbf".to_vec()),
        (UTF_16LE, b"\xff\xfe".to_vec()),
        (UTF_16BE, b"\xfe\xff".to_vec()),
    ];
    for (encoding, bom) in cases {
        let bytes = [bom.clone(), encode(encoding, text)].concat();
        let mut file = Cursor::new(&bytes);
        let head = read_head(&mut file).unwrap();
        let found = detect(&head, &mut file).unwrap();
        let mut book = Book::from_bytes(found.encoding, found.bom_len, bytes);

        let toc = book.toc();
        let first = &toc.entries[0];
        assert_eq!(
            (first.offset, first.title.as_str()),
            (bom.len() as u64, "1화"),
            "{}",
            encoding.name()
        );
        assert_eq!(toc.entries.len(), 2);
        for toc in [None, Some(&toc)] {
            let segment = book.segments(toc).at(0).unwrap();
            assert_eq!(segment.range.start, bom.len() as u64);
            assert_eq!(segment.paragraphs[0].text, "1화");
            assert!(segment.paragraphs[0].heading);
        }
    }
}

#[test]
fn text_with_nothing_to_read_gives_an_empty_segment() {
    for bytes in [&b""[..], b"\n \n\r\n"] {
        let mut book = Book::from_bytes(UTF_8, 0, bytes.to_vec());
        let mut segments = book.segments(None);
        assert!(segments.at(0).unwrap().paragraphs.is_empty());
        assert!(segments.next(0).unwrap().is_none());
        assert!(segments.prev(bytes.len() as u64).unwrap().is_none());
    }
}

/// 읽은 바이트를 센다.
struct Counted {
    file: Cursor<Vec<u8>>,
    read: usize,
}

impl Read for Counted {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let read = self.file.read(buffer)?;
        self.read += read;
        Ok(read)
    }
}

impl Seek for Counted {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        self.file.seek(to)
    }
}

#[test]
fn amount_read_does_not_depend_on_the_file_size() {
    let text = common::novel(27, 60_000);
    let bytes = common::encode(EUC_KR, &text);
    assert!(bytes.len() > 20_000_000, "큰 파일이어야 한다");
    let middle = bytes.len() as u64 / 2;
    let file = Cursor::new(bytes);
    let mut file = Counted { file, read: 0 };
    let format = Format::read(&mut file, EUC_KR, 0).unwrap();
    let segment = Segments::new(&mut file, format, None)
        .unwrap()
        .at(middle)
        .unwrap();
    assert!(segment.range.contains(&middle));
    assert!(file.read < 2_000_000, "{}바이트를 읽었다", file.read);
}

#[test]
fn short_paragraph_after_a_blank_run_near_the_limit_stays_whole() {
    let short = "하린은 낡은 등대 아래에서 젖은 편지를 펼쳐 읽었다.";
    assert_eq!(short.chars().count(), 29);
    for blank_lines in 42_971..=42_999 {
        let text = format!("{}{short}\n\n끝.\n", "\n".repeat(blank_lines));
        let mut book = Book::new(UTF_8, &text);
        for segments in [book.forward(None), book.backward(None)] {
            assert_eq!(texts(&segments), [short, "끝."], "빈 줄 {blank_lines}개");
        }
        assert_nothing_lost(&mut book, &format!("빈 줄 {blank_lines}개"));
    }
}

#[test]
fn short_paragraph_before_a_blank_run_near_the_limit_stays_whole() {
    // 뒤로 읽을 때 상한에 걸치는 문단이다.
    let short = "하린은 낡은 등대 아래에서 젖은 편지를 펼쳐 읽었다.";
    for blank_lines in 42_971..=42_999 {
        let text = format!("처음.\n\n{short}{}", "\n".repeat(blank_lines));
        let mut book = Book::new(UTF_8, &text);
        for segments in [book.forward(None), book.backward(None)] {
            assert_eq!(texts(&segments), ["처음.", short], "빈 줄 {blank_lines}개");
        }
        assert_nothing_lost(&mut book, &format!("빈 줄 {blank_lines}개"));
    }
}

#[test]
fn wrapped_paragraph_after_a_blank_run_near_the_limit_stays_whole() {
    // 줄바꿈으로 끊은 문단은 문단 안에도 줄머리가 있다. 거기서 나누지 않는다.
    let paragraphs = Prose::new(7_919).paragraphs(20);
    let wrapped: Vec<String> = paragraphs.iter().map(|one| wrap_chars(one, 35)).collect();
    assert!(wrapped[0].lines().count() > 2);
    for blank_lines in 42_930..=42_960 {
        let text = format!("{}{}\n", "\n".repeat(blank_lines), wrapped.join("\n\n"));
        let mut book = Book::new(UTF_8, &text);
        book.format.form = Form::HardWrap(Wrap::Chars { width: 35 });
        assert!(
            texts(&book.forward(None)) == paragraphs,
            "빈 줄 {blank_lines}개: 문단이 나뉘었다"
        );
    }
}
