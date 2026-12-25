//! 색인 결과를 못 박는다(#182). 색인을 빠르게 고쳐도 장 목록, 제목, 문단, 나누는 자리는 그대로여야 한다.
//!
//! 기대값은 색인 코드로 만들지 않는다. 글을 쌓으면서 적어 둔 위치나 손으로 적은 값과 견준다.

mod common;
mod prose;

use std::io::Cursor;
use std::ops::ControlFlow;

use encoding_rs::{BIG5, EUC_KR, Encoding, GBK, SHIFT_JIS, UTF_8, UTF_16BE, UTF_16LE};
use moon_text::chapter::{Rule, Toc, TocKind, heading};
use moon_text::paragraph::{Boundaries, Form, Wrap};
use moon_text::scan::{BLOCK_LEN, Format, build_toc};
use moon_text::segment::{MAX_CHARS, Segment, Segments};
use prose::{Prose, wrap_chars, wrap_words};

const KOREAN: [&Encoding; 4] = [UTF_8, EUC_KR, UTF_16LE, UTF_16BE];

/// 유니코드의 White_Space 전부. U+200B(폭 없는 빈칸)와 U+FEFF는 여기에 없다.
const SPACES: &str = "\t\n\u{b}\u{c}\r \u{85}\u{a0}\u{1680}\u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}\u{2008}\u{2009}\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}";

/// 줄머리 위치를 적어 가며 원본 바이트를 쌓는다.
struct Source {
    encoding: &'static Encoding,
    bytes: Vec<u8>,
}

impl Source {
    fn new(encoding: &'static Encoding) -> Self {
        Self {
            encoding,
            bytes: Vec::new(),
        }
    }

    fn at(&self) -> u64 {
        self.bytes.len() as u64
    }

    /// 글을 붙이고 붙인 자리를 돌려준다.
    fn push(&mut self, text: &str) -> u64 {
        let encoded = if self.encoding == UTF_16LE {
            common::utf16le(text)
        } else if self.encoding == UTF_16BE {
            common::utf16be(text)
        } else {
            common::encode(self.encoding, text)
        };
        self.push_raw(&encoded)
    }

    fn push_raw(&mut self, bytes: &[u8]) -> u64 {
        let at = self.at();
        self.bytes.extend_from_slice(bytes);
        at
    }

    /// 앱처럼 앞부분을 보고 정한 형태.
    fn format(&self) -> Format {
        Format::read(&mut Cursor::new(&self.bytes), self.encoding, 0).unwrap()
    }

    fn with_form(&self, form: Form) -> Format {
        Format {
            encoding: self.encoding,
            start: 0,
            form,
        }
    }

    fn toc(&self, format: Format) -> Toc {
        build_toc(&mut Cursor::new(&self.bytes), format, |_| {
            ControlFlow::Continue(())
        })
        .unwrap()
        .expect("멈추지 않았다")
    }

    fn segments(&self, format: Format, toc: Option<&Toc>) -> Vec<Segment> {
        let mut file = Cursor::new(&self.bytes);
        let mut segments = Segments::new(&mut file, format, toc).unwrap();
        let mut from = 0;
        let mut found = Vec::new();
        while let Some(segment) = segments.next(from).unwrap() {
            from = segment.range.end;
            found.push(segment);
        }
        found
    }
}

fn entries(toc: &Toc) -> Vec<(u64, &str)> {
    let entries = toc.entries.iter();
    entries
        .map(|one| (one.offset, one.title.as_str()))
        .collect()
}

fn offsets(toc: &Toc) -> Vec<u64> {
    toc.entries.iter().map(|one| one.offset).collect()
}

#[track_caller]
fn assert_chapters(toc: &Toc, expected: &[(u64, String)], label: &str) {
    assert_eq!(toc.kind, TocKind::Chapters, "{label}: 장 목록이어야 한다");
    let expected: Vec<_> = expected.iter().map(|(at, one)| (*at, &**one)).collect();
    assert_eq!(entries(toc), expected, "{label}: 장의 위치나 제목이 다르다");
}

/// BMP의 모든 글자에서 `accepts`가 참인 것이 `expected`와 같은지 본다.
#[track_caller]
fn assert_only(expected: impl Fn(char) -> bool, accepts: impl Fn(char) -> bool, label: &str) {
    let wrong: Vec<char> = ('\0'..='\u{ffff}')
        .filter(|&c| accepts(c) != expected(c))
        .collect();
    assert_eq!(wrong, [], "{label}: 판정이 바뀐 글자");
}

fn is_space(c: char) -> bool {
    SPACES.contains(c)
}

fn is_seven(line: &str) -> bool {
    heading(line).is_some_and(|one| (one.rule, one.number) == (Rule::NumberUnit, Some(7)))
}

// ---- 제목 한 줄 ----

#[test]
fn every_space_around_a_number_is_accepted_and_nothing_else() {
    // 0은 `제07화`가 되어 번호가 그대로 7이다.
    let space_or_zero = |c| is_space(c) || matches!(c, '0' | '０');
    assert_only(
        |c| space_or_zero(c) || c == '제',
        |c| is_seven(&format!("{c}7화")),
        "번호 앞",
    );
    assert_only(
        space_or_zero,
        |c| is_seven(&format!("제{c}7화")),
        "제와 번호 사이",
    );
    assert_only(
        is_space,
        |c| is_seven(&format!("7{c}화")),
        "번호와 단위 사이",
    );
}

#[test]
fn only_listed_marks_may_follow_the_unit() {
    let ends_unit = |c| is_space(c) || ".:·-–—()[]】>》〉．：－（）［］＞".contains(c);
    assert_only(ends_unit, |c| is_seven(&format!("7화{c}달밤")), "단위 뒤");
}

#[test]
fn only_ascii_and_full_width_digits_are_numbers() {
    let number = |c: char| heading(&format!("{c}화")).and_then(|one| one.number);
    for (value, (half, full)) in (0..).zip(('0'..='9').zip('０'..='９')) {
        assert_eq!(number(half), Some(value), "{half:?}의 값");
        assert_eq!(number(full), Some(value), "{full:?}의 값");
    }
    // 아라비아, 데바나가리 숫자, 로마 숫자, 원문자, 한자는 번호가 아니다.
    assert_only(
        |c| matches!(c, '0'..='9' | '０'..='９'),
        |c| heading(&format!("{c}화")).is_some(),
        "번호",
    );
}

#[test]
fn titles_and_near_misses_of_each_rule() {
    let found = [
        ("7장", Rule::NumberUnit, Some(7), Some('장')),
        ("7편", Rule::NumberUnit, Some(7), Some('편')),
        ("7회", Rule::NumberUnit, Some(7), Some('회')),
        ("7부", Rule::NumberUnit, Some(7), Some('부')),
        ("7권", Rule::NumberUnit, Some(7), Some('권')),
        ("7막", Rule::NumberUnit, Some(7), Some('막')),
        ("00007화", Rule::NumberUnit, Some(7), Some('화')),
        ("99999화", Rule::NumberUnit, Some(99_999), Some('화')),
        ("제７장：달밤", Rule::NumberUnit, Some(7), Some('장')),
        ("(7)", Rule::Bracket, Some(7), None),
        ("（７）", Rule::Bracket, Some(7), None),
        ("〈 제 7 장 〉", Rule::Bracket, Some(7), Some('장')),
        ("《7》달밤", Rule::Bracket, Some(7), None),
        ("[7》", Rule::Bracket, Some(7), None),
        ("ep7", Rule::Episode, Some(7), None),
        ("Ep . 7) 달밤", Rule::Episode, Some(7), None),
        ("ＥＰ．７", Rule::Episode, Some(7), None),
        ("EPISODE\u{3000}7", Rule::Episode, Some(7), None),
        ("CHAPTER7", Rule::Chapter, Some(7), None),
        ("ｃｈａｐｔｅｒ ７", Rule::Chapter, Some(7), None),
        ("CH.7-달밤", Rule::Chapter, Some(7), None),
        ("작가의말", Rule::Special, None, None),
        ("작가의\u{3000}말", Rule::Special, None, None),
        ("번외７", Rule::Special, None, None),
        ("막간(달밤)", Rule::Special, None, None),
        ("서장", Rule::Special, None, None),
        ("종장·달밤", Rule::Special, None, None),
        ("Prologue[1]", Rule::Special, None, None),
    ];
    for (line, rule, number, unit) in found {
        let one = heading(line).unwrap_or_else(|| panic!("{line:?}는 제목이다"));
        assert_eq!(
            (one.rule, one.number, one.unit),
            (rule, number, unit),
            "{line:?}"
        );
    }
    for line in [
        "7",
        "제7",
        "7화달밤",
        "7화, 달밤",
        "7화~",
        "제 제7화",
        "第7화",
        "7話",
        "칠화",
        "Ⅶ화",
        "⑦화",
        "007007화",
        "[7",
        "[7명]",
        "[달밤 7화]",
        "{7화}",
        "「7화」",
        "eP.7",
        "episode 7",
        "EP..7",
        "EP 7화",
        "Ch 7",
        "ch.7",
        "Chapter. 7",
        "Chapter VII",
        "Chapter 7a",
        "작가의  말",
        "작가의 말씀",
        "외전]",
        "외전, 달밤",
        "프롤로그～",
        "prologue",
        "Epilogues",
        "\u{feff}7화",
        "\u{200b}7화",
        "*7화*",
    ] {
        assert_eq!(heading(line), None, "{line:?}는 제목이 아니다");
    }
}

#[test]
fn heading_length_counts_characters_not_bytes() {
    for filler in ['a', 'é', '가', '🌙', '\u{3000}'] {
        // 끝 글자가 빈칸이면 잘리므로 늘 `끗`으로 끝낸다.
        let title = |chars: usize| format!("7화 {}끗", filler.to_string().repeat(chars - 4));
        let padding = SPACES.repeat(3);
        assert!(is_seven(&title(40)), "{filler:?} 40자");
        assert!(
            is_seven(&format!("{padding}{}{padding}", title(40))),
            "{filler:?} 40자: 앞뒤 빈칸은 세지 않는다"
        );
        assert_eq!(heading(&title(41)), None, "{filler:?} 41자");
    }
}

#[test]
fn sentence_and_closing_ends_decide_after_the_label() {
    for line in [
        "7화 달이 떴다.",
        "7화 달이 떴다．",
        "7화 달이 떴다？",
        "7화 달이 떴다.?.\u{3000}",
        "7화 달이 떴죠?”’)",
        "프롤로그 달이 떴어요.\"",
        "[7화] 달이 떴을까?",
        "7화\u{3000}끝",
        "７화　－　完",
        "7화 끝!!…",
        "7화 ~마침~",
        "외전 (3) 끝",
    ] {
        assert!(
            heading(line).is_none(),
            "{line:?}는 문장이거나 끝 표시라 제목이 아니다"
        );
    }
    for line in [
        "7화 달이 떴다",
        "7화 달이 떴다!",
        "7화 달이 떴다…",
        "7화 달이 떴다。",
        "7화 달이 떴다.]",
        "7화 달이 떴니?",
        "7화 (끝)",
        "7화 끝?",
        "7화 끝끝",
        "7화 달밤 끝",
    ] {
        assert!(heading(line).is_some(), "{line:?}는 제목이다");
    }
}

// ---- 문단 경계 ----

#[test]
fn only_white_space_makes_a_blank_line() {
    let starts = |c: char| Boundaries::new(Form::LinePerParagraph).starts(&format!("{c}{c}"));
    assert_only(|c| !is_space(c), starts, "빈 줄이 아닌 줄");
}

/// `first` 다음 줄 `second`에서 문단이 시작하는지.
fn starts_after(form: Form, first: &str, second: &str) -> bool {
    let mut boundaries = Boundaries::new(form);
    assert!(boundaries.starts(first), "첫 줄은 늘 문단의 시작이다");
    boundaries.starts(second)
}

#[test]
fn only_listed_marks_end_a_sentence_in_hard_wrap() {
    let form = Form::HardWrap(Wrap::Chars { width: 30 });
    let ends = |c| ".!?…~―—:;\"'”’)]」』〉》】。！？：）".contains(c);
    // 폭의 절반은 넘고 폭보다는 눈에 띄게 짧은 줄이라, 문장이 끝났는지가 결과를 정한다.
    let head = "가".repeat(19);
    let check = |tail: &str| {
        assert_only(
            ends,
            |c| starts_after(form, &format!("{head}{c}{tail}"), "나무"),
            &format!("줄 끝 {tail:?}"),
        );
    };
    check("");
    check(" \u{3000}");
}

#[test]
fn hard_wrap_boundary_counts_characters() {
    // 문장이 끝난 줄이 폭보다 두 글자 짧으면 문단이 끝났고, 한 글자 짧으면 이어진다.
    for filler in ['a', 'é', '가', '🌙'] {
        let line = |chars: usize| filler.to_string().repeat(chars - 2) + "가.";
        let chars = Form::HardWrap(Wrap::Chars { width: 30 });
        assert!(starts_after(chars, &line(28), "나무"), "{filler:?} 28자");
        assert!(!starts_after(chars, &line(29), "나무"), "{filler:?} 29자");
        // 낱말로 끊은 글은 빈칸과 다음 낱말이 들어갈 자리를 본다.
        let words = Form::HardWrap(Wrap::Words { width: 30 });
        let word = filler.to_string().repeat(3) + "\u{2003}나무";
        assert!(starts_after(words, &line(26), &word), "{filler:?} 26자");
        assert!(!starts_after(words, &line(27), &word), "{filler:?} 27자");
    }
}

#[test]
fn only_full_width_or_one_to_four_spaces_indent() {
    for form in [Form::Indent, Form::BlankLine] {
        assert_only(
            |c| matches!(c, ' ' | '\u{3000}'),
            |c| starts_after(form, "바람이 불었다.", &format!("{c}나무")),
            &format!("{form:?}의 줄머리"),
        );
        let starts = |indent: &str| starts_after(form, "바람", &format!("{indent}나무"));
        for indent in ["    ", " \u{3000}", "  \t", "\u{3000}         "] {
            assert!(starts(indent), "{form:?}: {indent:?}는 들여쓰기다");
        }
        for indent in ["     ", "\t ", "\u{a0} ", "\u{2003}"] {
            assert!(!starts(indent), "{form:?}: {indent:?}는 들여쓰기가 아니다");
        }
    }
}

#[test]
fn only_drawn_marks_make_a_divider() {
    let punctuation = ".,!?…:;\"'“”‘’()[]「」『』〈〉《》【】。、！？：（）~―—";
    let drawn = |c: char| !is_space(c) && !c.is_alphanumeric() && !punctuation.contains(c);
    let form = Form::BlankLine;
    assert_only(
        drawn,
        |c| starts_after(form, "바람", &c.to_string()),
        "부호 하나",
    );
    assert_only(
        |c| drawn(c) || "~―—".contains(c),
        |c| starts_after(form, "바람", &format!("{c} {c}\u{3000}{c}")),
        "부호 셋",
    );
    // 구분선 다음 줄은 들여쓰지 않아도 새 문단이다.
    assert!(starts_after(form, "* * *", "나무"));
    assert!(
        !starts_after(form, "“……”", "나무"),
        "문장부호는 구분선이 아니다"
    );
}

// ---- 인코딩마다의 책 ----

/// 제목 모양을 섞은 책. 문단 형태마다 제목 41개와 제목이 아닌 줄이 있다.
#[test]
fn every_form_and_encoding_gives_the_written_titles_and_paragraphs() {
    type Shape = fn(&str) -> String;
    let hard_chars: Shape = |one| wrap_chars(one, 35);
    let hard_words: Shape = |one| wrap_words(one, 40);
    let shapes: [(&str, Shape, &str); 5] = [
        ("빈 줄", str::to_owned, "\n\n"),
        ("들여쓰기", |one| format!("\u{3000}{one}"), "\n"),
        ("한 줄 한 문단", str::to_owned, "\n"),
        ("글자 하드 랩", hard_chars, "\n\n"),
        ("낱말 하드 랩", hard_words, "\n\n"),
    ];
    let near_misses = [
        "3화가 가장 좋았다고 했다.",
        "第44話",
        "제사십오화",
        "Chapter VII",
        "123456화",
        "2부 리그로 내려간 팀은 오지 않았다.",
    ];
    for encoding in KOREAN {
        for (index, (shape, wrap, separator)) in shapes.into_iter().enumerate() {
            let label = format!("{} {shape}", encoding.name());
            let newline = ["\n", "\r\n", "\r"][index % 3];
            let mut prose = Prose::new(182);
            let mut source = Source::new(encoding);
            let (mut titles, mut written) = (Vec::new(), Vec::new());
            let mut push = |source: &mut Source, raw: &str, text: &str| {
                let raw = raw.replace('\n', newline);
                let lead = raw.len() - raw.trim_start().len();
                let line = source.push(&raw[..lead]);
                let first = source.push(&raw[lead..]);
                source.push(&separator.replace('\n', newline));
                written.push((first, text.to_owned()));
                line
            };
            for number in 1..=41 {
                let title = match number % 5 {
                    0 => format!("제 {number} 화\u{3000}달밤"),
                    1 => format!("{number}화"),
                    2 => format!("{number}화. 등대 (상)"),
                    3 => format!("제{number}화 - 달이 떴다!"),
                    _ => format!("{number}\u{3000}화 [부두]").replace('4', "４"),
                };
                let line = push(&mut source, &format!("  {title} "), &title);
                titles.push((line, title));
                for paragraph in prose.paragraphs(6) {
                    push(&mut source, &wrap(&paragraph), &paragraph);
                }
                let miss = near_misses[number % near_misses.len()];
                push(&mut source, &wrap(miss), miss);
                push(
                    &mut source,
                    &wrap("그날은 그렇게 저물었다."),
                    "그날은 그렇게 저물었다.",
                );
            }
            let format = source.format();
            let expected_form = match format.form {
                Form::BlankLine => 0,
                Form::Indent => 1,
                Form::LinePerParagraph => 2,
                Form::HardWrap(Wrap::Chars { .. }) => 3,
                Form::HardWrap(Wrap::Words { .. }) => 4,
            };
            assert_eq!(expected_form, index, "{label}: 형태가 {:?}다", format.form);
            let toc = source.toc(format);
            assert_chapters(&toc, &titles, &label);

            let segments = source.segments(format, Some(&toc));
            let ranges: Vec<_> = segments.iter().map(|one| one.range.start).collect();
            assert_eq!(ranges, offsets(&toc), "{label}: 조각은 장마다 하나다");
            let read: Vec<_> = segments
                .iter()
                .flat_map(|one| &one.paragraphs)
                .map(|one| (one.byte, one.text.clone()))
                .collect();
            assert_eq!(read, written, "{label}: 문단이 쓴 것과 다르다");
        }
    }
}

#[test]
fn chinese_and_japanese_encodings_give_the_written_titles() {
    let cases = [
        (SHIFT_JIS, "表示ソ能。月が出た。"),
        (GBK, "月亮出来了，他没有说话。"),
        (BIG5, "許功蓋，月亮出來了。"),
    ];
    for (encoding, body) in cases {
        let mut source = Source::new(encoding);
        let mut titles = Vec::new();
        for number in 1..=30 {
            let title = match number % 3 {
                0 => format!("Chapter {number}"),
                1 => format!("Chapter {number}: 月"),
                _ => format!("chapter\u{3000}{number}\u{3000}表"),
            };
            titles.push((source.push(&title), title));
            source.push("\r\n\r");
            source.push(&body.repeat(3));
            source.push("\n\n第七章\r\rCHAPTER十\r\n\r\n");
        }
        let toc = source.toc(source.format());
        assert_chapters(&toc, &titles, encoding.name());
    }
}

#[test]
fn mixed_newlines_and_blank_lines_keep_line_starts() {
    for encoding in KOREAN {
        let mut source = Source::new(encoding);
        let mut titles = Vec::new();
        // 앞뒤 빈 줄의 수와 종류를 바꾼다. 줄 가운데의 다른 줄 구분 글자에서는 나누지 않는다.
        let gaps = [
            "\n",
            "\r",
            "\r\n",
            "\n\r",
            "\r\r\n",
            "\n\n\n",
            "\r\n \r\n",
            "\n\u{3000}\r",
        ];
        for (number, gap) in (1..).zip(gaps) {
            source.push(gap);
            let title = format!("{number}화 달");
            titles.push((source.push(&title), title));
            source.push(gap);
            source.push("바람이 불었다. 나무가 흔들렸다.");
        }
        source.push("\r");
        if encoding != EUC_KR {
            let title = "9화\u{2028}10화\u{85}11화\u{b}12화\u{c}13화";
            titles.push((source.push(title), title.to_owned()));
            source.push("\r나무가 흔들렸다.");
        }
        let toc = source.toc(source.with_form(Form::LinePerParagraph));
        assert_chapters(&toc, &titles, encoding.name());
    }
}

#[test]
fn utf16_characters_that_contain_newline_bytes_are_text() {
    for encoding in [UTF_16LE, UTF_16BE] {
        let mut source = Source::new(encoding);
        let first = "1화 \u{0a0d}\u{0d0a}\u{0a0a}\u{0d0d}\u{0a00}\u{0d00}\u{010a}\u{010d}\u{0a01}";
        let mut titles = vec![(source.push(first), first.to_owned())];
        source.push("\n\u{0d0a}2화\n\u{0a0a}\r");
        let second = "2화 \u{ac0d}\u{ac0a}";
        titles.push((source.push(second), second.to_owned()));
        source.push("\r\n바람이 불었다.");
        let toc = source.toc(source.with_form(Form::LinePerParagraph));
        assert_chapters(&toc, &titles, encoding.name());
    }
}

#[test]
fn broken_bytes_stay_inside_their_line() {
    // 줄 끝에서 글자가 잘려도 줄바꿈과 다음 줄은 온전하다.
    let cases: [(&'static Encoding, &[u8], &str); 8] = [
        (UTF_8, b"\xe3\x81", "\u{fffd}"),
        (UTF_8, b"\xff\xfe\x80", "\u{fffd}\u{fffd}\u{fffd}"),
        (UTF_8, b"\xf0\x9f\x8c", "\u{fffd}"),
        (EUC_KR, b"\xb0", "\u{fffd}"),
        (EUC_KR, b"\xff\xb0", "\u{fffd}\u{fffd}"),
        (GBK, b"\x81\x30\x81", "\u{fffd}"),
        (UTF_16LE, b"\x3c\xd8", "\u{fffd}"),
        (UTF_16BE, b"\xdf\x19\xd8\x3c", "\u{fffd}\u{fffd}"),
    ];
    for (encoding, raw, shown) in cases {
        for newline in ["\n", "\r", "\r\n"] {
            let label = format!("{} {raw:x?} {newline:?}", encoding.name());
            let mut source = Source::new(encoding);
            let mut titles = Vec::new();
            for number in 1..=3 {
                let at = source.push(&format!("Chapter {number} "));
                source.push_raw(raw);
                source.push(newline);
                titles.push((at, format!("Chapter {number} {shown}")));
                // 번호나 줄머리에 붙은 깨진 글자는 제목을 막는다.
                source.push_raw(raw);
                source.push(&format!(" Chapter 4{newline}Chapter 4"));
                source.push_raw(raw);
                source.push(newline);
            }
            let toc = source.toc(source.with_form(Form::LinePerParagraph));
            assert_chapters(&toc, &titles, &label);
        }
    }
}

#[test]
fn odd_byte_at_the_end_of_utf16_is_one_broken_character() {
    for encoding in [UTF_16LE, UTF_16BE] {
        let mut source = Source::new(encoding);
        let at = source.push("1화 달");
        source.push_raw(b"\x0a");
        let toc = source.toc(source.with_form(Form::LinePerParagraph));
        let title = "1화 달\u{fffd}".to_owned();
        assert_chapters(&toc, &[(at, title)], encoding.name());
    }
}

// ---- 글자 수 ----

/// 한 줄이 `chars`자인 줄. 인코딩에 따라 글자의 바이트 수가 다르다.
fn counted_lines() -> Vec<(&'static Encoding, Vec<u8>, usize)> {
    let mut lines = Vec::new();
    for encoding in KOREAN {
        // 앞뒤 빈칸도 센다.
        for (text, chars) in [("a", 1), ("가", 1), ("가a", 2), ("\u{3000}가 b ", 5)] {
            let mut line = Source::new(encoding);
            line.push(text);
            lines.push((encoding, line.bytes, chars));
        }
    }
    for (encoding, text, chars) in [
        (UTF_8, "é", 1),
        (UTF_8, "🌙", 1),
        (UTF_16LE, "🌙", 1),
        (UTF_16BE, "🌙", 1),
        // 자모가 나뉜 한글과 이어 붙인 그림 문자는 글자마다 센다.
        (UTF_8, "\u{1112}\u{1161}", 2),
        (UTF_8, "\u{1f468}\u{200d}\u{1f469}\u{fe0f}", 4),
        (SHIFT_JIS, "表ｱ", 2),
        (BIG5, "功", 1),
    ] {
        let mut line = Source::new(encoding);
        line.push(text);
        lines.push((encoding, line.bytes, chars));
    }
    for (encoding, raw, chars) in [
        (UTF_8, b"\xe3\x81".as_slice(), 1),
        (UTF_8, b"\xc0\x80", 2),
        (UTF_8, b"\xed\xa0\x80", 3),
        (EUC_KR, b"\xff", 1),
        // 둘째 바이트가 될 수 없는 ASCII는 글자로 남는다.
        (EUC_KR, b"\xb0 ", 2),
        (GBK, b"\x81\x30\x81\x30", 1),
        (UTF_16LE, b"\x19\xdf", 1),
        (UTF_16BE, b"\xd8\x3c", 1),
    ] {
        lines.push((encoding, raw.to_vec(), chars));
    }
    lines
}

#[test]
fn parts_are_cut_at_exact_character_counts() {
    for (encoding, line, chars) in counted_lines() {
        for (newline, blank) in [("\n", false), ("\r\n", true)] {
            let label = format!("{} {line:x?} {newline:?}", encoding.name());
            let mut source = Source::new(encoding);
            // 빈 줄의 빈칸도 센다.
            let step = chars + usize::from(blank);
            let count = 25_000 / step;
            let mut starts = Vec::new();
            for _ in 0..count {
                starts.push(source.push_raw(&line));
                source.push(newline);
                if blank {
                    source.push(&format!(" {newline}"));
                }
            }
            let format = source.with_form(Form::LinePerParagraph);
            let toc = source.toc(format);
            // 목표에 가까운 줄머리. 같은 거리면 뒤의 것이다.
            let first = (10_000 + step / 2) / step;
            let second = first + first;
            let mut expected = vec![0, starts[first]];
            if count * step - second * step >= 5_000 {
                expected.push(starts[second]);
            }
            assert_eq!(toc.kind, TocKind::Parts, "{label}");
            assert_eq!(offsets(&toc), expected, "{label}: 나눈 자리가 다르다");
        }
    }
}

#[test]
fn part_cut_as_far_before_as_after_the_target_goes_after() {
    // 32자 줄이면 9,984자와 10,016자에서 줄이 시작해 목표에서 똑같이 16자 떨어진다.
    for encoding in KOREAN {
        let mut source = Source::new(encoding);
        let mut starts = Vec::new();
        for _ in 0..500 {
            starts.push(source.push(&"가".repeat(32)));
            source.push("\n");
        }
        let toc = source.toc(source.with_form(Form::LinePerParagraph));
        assert_eq!(offsets(&toc), [0, starts[313]], "{}", encoding.name());
    }
}

#[test]
fn long_chapter_threshold_counts_characters() {
    for encoding in [UTF_8, UTF_16LE, UTF_16BE] {
        for filler in ["가", "a", "🌙"] {
            // `1화`까지 세어 50,000자면 장이고 한 글자라도 넘으면 나눈다. 줄바꿈은 세지 않는다.
            for (body, kind) in [(49_998, TocKind::Chapters), (49_999, TocKind::Parts)] {
                let mut source = Source::new(encoding);
                source.push("1화\r\n");
                for _ in 0..49 {
                    source.push(&(filler.repeat(1_000) + "\r\n"));
                }
                source.push(&filler.repeat(body - 49_000));
                let toc = source.toc(source.with_form(Form::LinePerParagraph));
                assert_eq!(toc.kind, kind, "{} {filler} {body}자", encoding.name());
            }
        }
    }
}

#[test]
fn last_title_with_a_closing_word_needs_a_quarter_of_the_chapter_before() {
    for encoding in KOREAN {
        for (last, kept) in [(100, true), (99, false)] {
            let mut source = Source::new(encoding);
            let mut titles = vec![(source.push("1화"), "1화".to_owned())];
            source.push(&format!("\n{}\n", "가 나b".repeat(100)));
            let closing = source.push("2화 완");
            source.push(&format!("\n{}\n", "다".repeat(last)));
            if kept {
                titles.push((closing, "2화 완".to_owned()));
            }
            let toc = source.toc(source.with_form(Form::LinePerParagraph));
            assert_chapters(&toc, &titles, &format!("{} {last}자", encoding.name()));
        }
    }
}

// ---- 1MB 블록 ----

#[test]
fn titles_at_every_position_of_a_block_boundary() {
    for encoding in KOREAN {
        let unit = if encoding == UTF_16LE || encoding == UTF_16BE {
            2
        } else {
            1
        };
        let mut middle = Source::new(encoding);
        middle.push("\r\n1화 등대\r\r\n바");
        for before in (0..=middle.bytes.len()).step_by(unit) {
            let label = format!("{} 경계 앞 {before}바이트", encoding.name());
            let mut source = Source::new(encoding);
            source.push(&"a".repeat((BLOCK_LEN - before) / unit));
            source.push("\r\n");
            let mut titles = vec![(source.push("1화 등대"), "1화 등대".to_owned())];
            source.push("\r\r\n바람이 불었다.\n");
            // 둘째 경계의 앞뒤에는 CR과 LF가 하나씩 있다.
            let rest = (2 * BLOCK_LEN - before - source.bytes.len()) / unit;
            source.push(&"b".repeat(rest));
            source.push("\r");
            titles.push((source.push("2화"), "2화".to_owned()));
            source.push("\n");
            source.push(&"c".repeat(BLOCK_LEN / unit));
            let toc = source.toc(source.with_form(Form::LinePerParagraph));
            assert_chapters(&toc, &titles, &label);
        }
    }
}

#[test]
fn newline_split_across_blocks_is_one_newline_in_every_encoding() {
    for encoding in KOREAN {
        for newline in ["\r\n", "\r"] {
            let mut source = Source::new(encoding);
            // CR이 첫 블록의 마지막 글자다. 줄바꿈을 둘로 세면 빈 줄이 생겨 다음 줄이 새 문단이 된다.
            let mut cr = Source::new(encoding);
            cr.push("\r");
            let width = cr.bytes.len();
            source.push(&"a".repeat(BLOCK_LEN / width - 1));
            source.push(newline);
            source.push(&"b".repeat(20_000));
            source.push(newline);
            let indented = source.push(&format!("\u{3000}{}", "나".repeat(20_000)));
            let toc = source.toc(source.with_form(Form::Indent));
            let label = format!("{} {newline:?}", encoding.name());
            assert_eq!(offsets(&toc), [0, indented], "{label}");
        }
    }
}

#[test]
fn file_that_ends_at_a_block_boundary_keeps_its_last_line() {
    for encoding in KOREAN {
        let unit = if encoding == UTF_16LE || encoding == UTF_16BE {
            2
        } else {
            1
        };
        for (tail, blocks) in [("2화", 1), ("2화\r\n", 1), ("2화", 2), ("2화\r", 2)] {
            let mut last = Source::new(encoding);
            last.push(tail);
            let mut source = Source::new(encoding);
            let mut titles = vec![(source.push("1화"), "1화".to_owned())];
            source.push("\n");
            // 장 하나가 책의 절반을 넘으면 부분으로 나뉘므로, 번호 없는 장을 끼워 셋으로 나눈다.
            let third = blocks * BLOCK_LEN / unit / 3;
            for name in ["외전", "후기"] {
                source.push(&("a".repeat(third) + "\n"));
                titles.push((source.push(name), name.to_owned()));
                source.push("\n");
            }
            let room = blocks * BLOCK_LEN - last.bytes.len() - source.bytes.len();
            source.push(&("b".repeat(room / unit - 1) + "\n"));
            titles.push((source.push(tail), "2화".to_owned()));
            assert_eq!(source.bytes.len(), blocks * BLOCK_LEN, "시료의 크기");
            let toc = source.toc(source.with_form(Form::LinePerParagraph));
            let label = format!("{} {tail:?} {blocks}블록", encoding.name());
            assert_chapters(&toc, &titles, &label);
        }
    }
}

#[test]
fn line_over_a_block_is_cut_1024_bytes_before_the_end() {
    // 블록 둘을 읽어도 줄이 끝나지 않으면, 뒤에 1,024바이트를 남긴 자리 앞의 글자에서 끊는다.
    let target = 2 * BLOCK_LEN as u64 - 1024;
    let cases = [
        (UTF_8, "", "a", target),
        (UTF_8, "", "가", target - target % 3),
        (UTF_8, "a", "🌙", target - 3),
        (EUC_KR, "", "가", target),
        (EUC_KR, "a", "가", target - 1),
        (EUC_KR, "a", "똠", target - 1),
        (UTF_16LE, "", "가", target),
        (UTF_16LE, "a", "🌙", target - 2),
        (UTF_16BE, "a", "🌙", target - 2),
    ];
    for (encoding, first, filler, cut) in cases {
        let mut source = Source::new(encoding);
        source.push(first);
        let mut one = Source::new(encoding);
        one.push(filler);
        let count = (2 * BLOCK_LEN + BLOCK_LEN / 2) / one.bytes.len();
        source.push(&filler.repeat(count));
        let toc = source.toc(source.with_form(Form::LinePerParagraph));
        assert_eq!(
            entries(&toc),
            [(0, "1부분"), (cut, "2부분")],
            "{} {first}{filler}",
            encoding.name()
        );
    }
}

#[test]
fn line_of_one_block_is_not_cut() {
    // 줄이 1MB를 넘지 않으면 블록 경계에 걸려도 한 줄이다.
    for lead in [0, 10, BLOCK_LEN - 10] {
        let mut source = Source::new(UTF_8);
        if lead > 0 {
            source.push(&("a".repeat(lead - 1) + "\n"));
        }
        let long = source.push(&("b".repeat(BLOCK_LEN) + "\n"));
        let after = source.push(&"c".repeat(20_000));
        let toc = source.toc(source.with_form(Form::LinePerParagraph));
        // 1만 자를 넘는 문단은 앞뒤에서 나눈다. 줄을 끊었다면 그 자리에도 부분이 생긴다.
        let expected = if lead == 0 {
            vec![0, after]
        } else {
            vec![0, long, after]
        };
        assert_eq!(offsets(&toc), expected, "앞에 {lead}바이트");
    }
}

// ---- 조각의 상한 ----

#[test]
fn text_at_the_piece_limit_is_split_only_when_it_goes_over() {
    let (line, lines) = ("가".repeat(99), MAX_CHARS / 100);
    for encoding in KOREAN {
        for newline in ["\n", "\r\n"] {
            // 줄바꿈까지 100자인 줄로 상한을 꼭 채운 뒤 `extra`를 더한다.
            for extra in ["", "나", "나무가 흔들렸다."] {
                let label = format!("{} {newline:?} {extra:?}", encoding.name());
                let mut source = Source::new(encoding);
                let mut starts = Vec::new();
                for _ in 0..lines {
                    starts.push(source.push(&line));
                    source.push(newline);
                }
                let tail = source.push(extra);
                let format = source.with_form(Form::LinePerParagraph);
                // 조각이 끝나는 곳. 넘친 글은 다음 조각이 된다.
                let expected = if extra.is_empty() {
                    vec![tail]
                } else {
                    vec![tail, source.at()]
                };
                let found: Vec<_> = source
                    .segments(format, None)
                    .into_iter()
                    .map(|one| one.range.end)
                    .collect();
                assert_eq!(found, expected, "{label}: 다음 조각");

                // 뒤에서부터 채우면 넘친 만큼 앞 줄이 빠진다.
                let mut file = Cursor::new(&source.bytes);
                let mut segments = Segments::new(&mut file, format, None).unwrap();
                let last = segments.prev(source.at()).unwrap().expect("글이 있다");
                let start = if extra.is_empty() { 0 } else { starts[1] };
                assert_eq!(last.range, start..source.at(), "{label}: 이전 조각");
            }
        }
    }
}

#[test]
fn chapter_over_the_limit_is_split_at_the_last_paragraph_that_fits() {
    for encoding in KOREAN {
        let mut source = Source::new(encoding);
        source.push("1화 등대\n\n");
        // 제목과 빈 줄까지 7자고 문단은 빈 줄까지 302자다. 문단 142개까지 상한에 들어간다.
        let mut starts = Vec::new();
        for _ in 0..150 {
            starts.push(source.push(&"가".repeat(300)));
            source.push("\n\n");
        }
        let next = source.push("2화 부두\n\n바람이 불었다.\n");
        let format = source.with_form(Form::BlankLine);
        let toc = source.toc(format);
        assert_eq!(entries(&toc), [(0, "1화 등대"), (next, "2화 부두")]);
        let segments = source.segments(format, Some(&toc));
        let found: Vec<_> = segments
            .iter()
            .map(|one| (one.range.clone(), one.chapter, one.paragraphs.len()))
            .collect();
        assert_eq!(
            found,
            [
                (0..starts[142], Some(0), 143),
                (starts[142]..next, Some(0), 8),
                (next..source.at(), Some(1), 2),
            ],
            "{}",
            encoding.name()
        );
    }
}
