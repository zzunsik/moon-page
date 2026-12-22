//! 줄바꿈과 문단 형태 판정, 하드 랩 풀기(docs/formats.md 5장).

mod prose;

use moon_text::paragraph::{Form, Paragraph, Wrap, lines, measure, paragraphs};
use prose::{Prose, wrap_chars, wrap_words};

const CHARS_35: Form = Form::HardWrap(Wrap::Chars { width: 35 });

fn sample() -> Vec<String> {
    Prose::new(25).paragraphs(300)
}

fn joined(paragraphs: &[String], separator: &str, wrap: impl Fn(&str) -> String) -> String {
    let wrapped: Vec<String> = paragraphs.iter().map(|one| wrap(one)).collect();
    wrapped.join(separator) + "\n"
}

fn texts(paragraphs: &[Paragraph]) -> Vec<&str> {
    paragraphs.iter().map(|one| one.text.as_str()).collect()
}

/// 판정한 형태가 `form`이고, 그 형태로 나눈 문단이 `expected`와 같은지 본다.
#[track_caller]
fn assert_reads_as(text: &str, form: Form, expected: &[String]) {
    let signals = measure(text);
    assert_eq!(
        signals.form(),
        form,
        "문단 형태를 잘못 판정했다: {signals:?}"
    );
    assert_eq!(
        texts(&paragraphs(text, form)),
        expected,
        "나눈 문단이 원래 문단과 다르다"
    );
}

#[test]
fn lines_split_at_every_newline_kind() {
    let found: Vec<_> = lines("가\r\n나\r다\n\n라")
        .map(|line| (line.start, line.text))
        .collect();
    assert_eq!(
        found,
        [(0, "가"), (5, "나"), (9, "다"), (13, ""), (14, "라")],
        "CRLF는 하나로, CR과 LF는 따로 센 줄머리여야 한다"
    );
    assert_eq!(
        lines("가\r\n").count(),
        1,
        "마지막 줄바꿈 뒤에 빈 줄을 더하지 않는다"
    );
    assert_eq!(lines("").count(), 0, "빈 글에는 줄이 없다");
}

#[test]
fn newline_kind_does_not_change_the_result() {
    let expected = sample();
    let forms = [
        (joined(&expected, "\n\n", str::to_owned), Form::BlankLine),
        (
            joined(&expected, "\n", str::to_owned),
            Form::LinePerParagraph,
        ),
        (
            joined(&expected, "\n\n", |one| wrap_chars(one, 35)),
            CHARS_35,
        ),
    ];
    for (lf, form) in forms {
        for newline in ["\n", "\r", "\r\n"] {
            let text = lf.replace('\n', newline);
            assert_eq!(
                lines(&text).count(),
                lf.lines().count(),
                "{newline:?} 줄 수가 다르다"
            );
            assert_reads_as(&text, form, &expected);
        }
    }
}

#[test]
fn blank_lines_separate_paragraphs() {
    let expected = sample();
    let text = joined(&expected, "\n\n", str::to_owned);
    assert_reads_as(&text, Form::BlankLine, &expected);
    // 빈칸만 있는 줄도 빈 줄이다.
    assert_reads_as(
        &joined(&expected, "\n \u{3000}\n", str::to_owned),
        Form::BlankLine,
        &expected,
    );
}

#[test]
fn indented_lines_start_paragraphs() {
    let expected = sample();
    for indent in ["\u{3000}", " ", "    "] {
        let text = joined(&expected, "\n", |one| format!("{indent}{one}"));
        assert_reads_as(&text, Form::Indent, &expected);
    }
}

#[test]
fn each_line_is_a_paragraph_when_nothing_else_fits() {
    let expected = sample();
    assert_reads_as(
        &joined(&expected, "\n", str::to_owned),
        Form::LinePerParagraph,
        &expected,
    );
}

#[test]
fn line_breaks_inside_a_paragraph_stay_unless_hard_wrapped() {
    let blank = "“어디 가?”\r\n“바다.”\r\n\r\n둘은 걸었다.\r\n";
    assert_eq!(
        texts(&paragraphs(blank, Form::BlankLine)),
        ["“어디 가?”\n“바다.”", "둘은 걸었다."],
        "빈 줄 형태는 문단 안 줄바꿈을 LF로 남긴다"
    );
    let indent = "\u{3000}노래가 들렸다.\n별 하나\n별 둘\n\u{3000}노래가 멎었다.\n";
    assert_eq!(
        texts(&paragraphs(indent, Form::Indent)),
        ["노래가 들렸다.\n별 하나\n별 둘", "노래가 멎었다."],
        "들여쓰지 않은 줄은 앞 문단에 속한다"
    );
}

#[test]
fn hard_wrap_by_chars_is_unwrapped() {
    let expected = sample();
    let wrap = |one: &str| wrap_chars(one, 35);
    assert_reads_as(&joined(&expected, "\n\n", wrap), CHARS_35, &expected);
    let indented = joined(&expected, "\n", |one| {
        wrap_chars(&format!("\u{3000}{one}"), 35)
    });
    assert_reads_as(&indented, CHARS_35, &expected);
    // 끊은 뒤에 들여쓰기를 더해 문단 첫 줄만 한 글자 긴 파일.
    for width in [35, 60] {
        let indented = joined(&expected, "\n", |one| {
            format!("\u{3000}{}", wrap_chars(one, width))
        });
        assert_reads_as(&indented, Form::HardWrap(Wrap::Chars { width }), &expected);
    }
}

#[test]
fn hard_wrap_by_chars_restores_trimmed_spaces() {
    // 편집기가 줄 끝 빈칸을 지운 파일. 폭보다 한 글자 짧은 줄 뒤에는 빈칸이 있었다.
    let expected = sample();
    let text = joined(&expected, "\n\n", |one| {
        let wrapped = wrap_chars(one, 35);
        let trimmed: Vec<&str> = wrapped.lines().map(str::trim_end).collect();
        trimmed.join("\n")
    });
    assert_reads_as(&text, CHARS_35, &expected);
}

#[test]
fn hard_wrap_by_words_is_unwrapped_with_spaces() {
    let expected = sample();
    for separator in ["\n\n", "\n\u{3000}"] {
        let text = joined(&expected, separator, |one| wrap_words(one, 35));
        let signals = measure(&text);
        let Form::HardWrap(Wrap::Words { width }) = signals.form() else {
            panic!("낱말 단위 하드 랩으로 판정해야 한다: {signals:?}");
        };
        assert!((33..=35).contains(&width), "폭을 {width}자로 봤다");
        assert_eq!(
            texts(&paragraphs(&text, signals.form())),
            expected,
            "원래 문단과 다르다"
        );
    }
}

#[test]
fn hard_wrap_without_any_separator_breaks_after_short_sentence_ends() {
    let text = "제3화\n\
        하린은 낡은 등대 아래에서 젖은 편지를\n\
        조심스럽게 펼쳐 읽었다.\n\
        “거기 누구 있어요?”\n\
        도겸은 물안개 낀 나루터에서 한참 동안\n\
        아무 말도 하지 않았다.\n";
    assert_eq!(
        texts(&paragraphs(text, Form::HardWrap(Wrap::Words { width: 21 }))),
        [
            "제3화",
            "하린은 낡은 등대 아래에서 젖은 편지를 조심스럽게 펼쳐 읽었다.",
            "“거기 누구 있어요?”",
            "도겸은 물안개 낀 나루터에서 한참 동안 아무 말도 하지 않았다.",
        ],
        "제목과 대사가 다음 줄과 이어지면 안 된다"
    );
}

#[test]
fn short_verse_is_not_hard_wrapped() {
    let verse =
        "바람이 분다 밤이 온다\n등불을 켠다 창을 닫는다\n먼 데 물소리가 들린다\n".repeat(20);
    assert_eq!(
        measure(&verse).form(),
        Form::LinePerParagraph,
        "짧은 시의 줄을 이으면 안 된다"
    );
}

#[test]
fn sentences_of_equal_length_are_not_hard_wrapped() {
    let text = "하린은 낡은 등대 아래에서 발소리를 들었다.\n".repeat(50);
    assert_eq!(
        measure(&text).form(),
        Form::LinePerParagraph,
        "줄마다 문장이 끝나면 길이가 같아도 하드 랩이 아니다"
    );
}

#[test]
fn form_is_decided_by_the_first_2000_lines() {
    let head = "하린은 문을 열었다.\n".repeat(2_000);
    let tail = "하린은 문을 닫았다.\n\n".repeat(5_000);
    assert_eq!(
        measure(&(head + &tail)).form(),
        Form::LinePerParagraph,
        "2,000줄 뒤는 보지 않는다"
    );
}

#[test]
fn signals_match_a_hand_counted_text() {
    let text = "\u{3000}가나다라.\n\n라마바사\n     아자.\n차카\n";
    let signals = measure(text);
    assert_eq!(signals.blank, 0.2, "다섯 줄 가운데 빈 줄은 하나다");
    assert_eq!(
        signals.indented, 0.25,
        "빈칸 5개는 가운데 정렬이라 들여쓰기로 세지 않는다"
    );
    assert_eq!(signals.width, 8, "90분위는 가장 긴 줄이다");
    assert_eq!(
        signals.near_width, 0.5,
        "폭에서 3자 안쪽은 5자와 8자인 줄이다"
    );
    assert_eq!(
        signals.mid_sentence, 0.0,
        "폭 근처의 두 줄은 모두 마침표로 끝난다"
    );
    assert_eq!(
        (signals.common_length, signals.at_common_length),
        (8, 0.5),
        "폭 근처의 두 길이가 한 번씩 나오면 긴 쪽을 고른다"
    );
}

#[test]
fn pieces_point_back_to_the_source() {
    let expected = sample();
    let texts = [
        joined(&expected, "\r\n\r\n", |one| {
            wrap_chars(one, 35).replace('\n', "\r\n")
        }),
        joined(&expected, "\r\n\u{3000}", |one| {
            wrap_words(one, 35).replace('\n', "\r\n")
        }),
    ];
    for text in texts {
        for paragraph in paragraphs(&text, measure(&text).form()) {
            for (index, piece) in paragraph.pieces.iter().enumerate() {
                let end = paragraph
                    .pieces
                    .get(index + 1)
                    .map_or(paragraph.text.len(), |next| next.at);
                // 줄 사이에 넣은 빈칸은 원래 글에서 줄바꿈 자리다.
                let from_paragraph = paragraph.text[piece.at..end].trim_end();
                assert!(
                    text[piece.source..].starts_with(from_paragraph),
                    "조각 {index}의 원래 위치가 틀렸다: {from_paragraph}"
                );
            }
            assert_eq!(paragraph.pieces[0].at, 0, "첫 조각은 문단 첫 글자다");
        }
    }
}

#[test]
fn text_without_words_has_no_paragraphs() {
    for text in ["", "\n\n", " \r\n\u{3000}\r\n"] {
        let form = measure(text).form();
        assert_eq!(paragraphs(text, form), [], "{text:?}에는 문단이 없다");
    }
}
