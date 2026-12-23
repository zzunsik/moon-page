//! 줄바꿈과 문단 형태 판정, 하드 랩 풀기(docs/formats.md 5장).

mod prose;

use moon_text::paragraph::{Form, Paragraph, Signals, Wrap, lines, measure, paragraphs};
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
fn single_line_is_not_hard_wrapped() {
    // 문장부호 없이 끝나는 긴 줄. 견줄 다른 줄이 없어 폭을 알 수 없다.
    let line = "바람이 언덕을 넘어 마을로 내려오는 동안 ".repeat(3);
    for text in [line.clone(), format!("\n\n{line}\n\n")] {
        let form = measure(&text).form();
        assert!(!matches!(form, Form::HardWrap(_)), "{form:?}: {text:?}");
    }
    let two = format!("{line}\n{line}\n");
    assert!(
        matches!(measure(&two).form(), Form::HardWrap(_)),
        "두 줄부터는 지금처럼 판정한다"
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

#[test]
fn titles_and_dividers_stand_alone_after_a_full_line() {
    // 앞 줄이 폭을 꽉 채우고 끝나서 짧은 줄이라는 단서가 없다.
    let full = "하린은 낡은 등대 아래에서 오래도록 배를 기다렸다.";
    let width = full.chars().count();
    let next = "도겸은 물안개 낀 나루터에서 한참 동안 아무 말도 하지 않았다.";
    let next_wrapped = wrap_chars(next, width);
    let centered = format!("{}***", " ".repeat(12));
    for wrap in [Wrap::Chars { width }, Wrap::Words { width }] {
        for alone in [
            "***",
            "* * *",
            "◆",
            "─────",
            "제13화",
            "13화 달밤",
            &centered,
        ] {
            let text = format!("{full}\n{alone}\n{full}\n");
            assert_eq!(
                texts(&paragraphs(&text, Form::HardWrap(wrap))),
                [full, alone.trim(), full],
                "{alone:?}는 앞뒤 문단과 떨어져야 한다({wrap:?})"
            );
        }
    }
    let text = format!("{full}\n제13화\n{next_wrapped}\n");
    assert_eq!(
        texts(&paragraphs(&text, Form::HardWrap(Wrap::Chars { width }))),
        [full, "제13화", next],
        "제목 뒤의 하드 랩은 그대로 푼다"
    );
    for form in [Form::BlankLine, Form::Indent] {
        let text = format!("\u{3000}{full}\n제13화\n\u{3000}{full}\n***\n\u{3000}{full}\n");
        assert_eq!(
            texts(&paragraphs(&text, form)),
            [full, "제13화", full, "***", full],
            "{form:?}에서도 떨어진다"
        );
    }
}

#[test]
fn leftover_marks_of_a_wrapped_sentence_stay_in_the_paragraph() {
    // 글자 수로 끊으면 닫는 부호나 숫자로 시작하는 말만 다음 줄로 밀릴 수 있다.
    for paragraph in [
        "하린은 등대 아래에서 “누가 왔나 보다.”",
        "하린은 등대 아래에서 누가 왔나 보았다...",
        "하린이 어젯밤 등대에서 읽은 이야기는 겨우 3화 분량",
    ] {
        let length = paragraph.chars().count();
        for width in [length - 1, length - 2, length - 5] {
            let text = wrap_chars(paragraph, width);
            assert_eq!(
                texts(&paragraphs(&text, Form::HardWrap(Wrap::Chars { width }))),
                [paragraph],
                "{width}자에서 끊은 줄은 이어야 한다"
            );
        }
    }
}

#[test]
fn divider_after_an_unfinished_line_needs_three_marks() {
    let full = "하린은 그 등대를 아직도 사랑한다고 썼다";
    let width = full.chars().count();
    let read = |line: &str| {
        let text = format!("{full}\n{line}\n");
        let found = paragraphs(&text, Form::HardWrap(Wrap::Chars { width }));
        found.into_iter().map(|one| one.text).collect::<Vec<_>>()
    };
    assert_eq!(read("***"), [full, "***"], "부호 셋이면 구분선이다");
    assert_eq!(
        read("♥"),
        [format!("{full}♥")],
        "부호 하나는 앞줄에서 밀려온 것이다"
    );
}

#[test]
fn title_like_first_line_ends_the_paragraph_only_when_short() {
    let form = Form::HardWrap(Wrap::Words { width: 25 });
    let title = "제13화 등대의 밤이 온다";
    let body = "하린은 문을 열었다.";
    assert_eq!(
        texts(&paragraphs(&format!("{title}\n{body}\n"), form)),
        [title, body],
        "폭의 절반을 조금 넘는 제목"
    );
    let sentence = "외전 원고를 마저 읽던 하린은 문득 창밖의 등대를 보았다.";
    let wrapped = wrap_words(sentence, 25);
    assert!(wrapped.contains('\n'), "두 줄이어야 한다: {wrapped}");
    assert_eq!(
        texts(&paragraphs(&wrapped, form)),
        [sentence],
        "제목처럼 시작한 문단은 끊지 않는다"
    );
}

#[test]
fn indented_lines_start_paragraphs_in_blank_line_form() {
    // 장면이 바뀔 때만 빈 줄을 넣은 글.
    let expected = Prose::new(9).paragraphs(1_000);
    let text: String = expected
        .chunks(9)
        .map(|scene| {
            let lines: String = scene.iter().map(|one| format!("\u{3000}{one}\n")).collect();
            lines + "\n"
        })
        .collect();
    assert_reads_as(&text, Form::BlankLine, &expected);
}

#[test]
fn form_changes_at_the_documented_thresholds() {
    let plain = Signals {
        blank: 0.0,
        indented: 0.0,
        near_width: 0.0,
        mid_sentence: 0.0,
        width: 35,
        common_length: 35,
        at_common_length: 1.0,
    };
    let cases = [
        (
            Signals {
                blank: 0.1,
                ..plain
            },
            Form::BlankLine,
        ),
        (
            Signals {
                blank: 0.09,
                ..plain
            },
            Form::LinePerParagraph,
        ),
        (
            Signals {
                indented: 0.51,
                ..plain
            },
            Form::Indent,
        ),
        (
            Signals {
                indented: 0.5,
                ..plain
            },
            Form::LinePerParagraph,
        ),
        (
            Signals {
                near_width: 0.51,
                mid_sentence: 0.51,
                ..plain
            },
            CHARS_35,
        ),
        (
            Signals {
                near_width: 0.5,
                mid_sentence: 1.0,
                ..plain
            },
            Form::LinePerParagraph,
        ),
        (
            Signals {
                near_width: 1.0,
                mid_sentence: 0.5,
                ..plain
            },
            Form::LinePerParagraph,
        ),
    ];
    for (signals, form) in cases {
        assert_eq!(signals.form(), form, "{signals:?}");
    }
}

#[test]
fn joined_line_points_at_its_first_letter() {
    // 이은 줄의 줄머리 빈칸은 글에서 빠지므로 위치도 그만큼 뒤여야 한다.
    for lead in ["\t", "      "] {
        let first = "하린은 낡은 등대 아래에서 젖은 편지를";
        let text = format!("{first}\n{lead}조심스럽게 펼쳐 읽었다.\n");
        let found = paragraphs(&text, Form::HardWrap(Wrap::Words { width: 21 }));
        assert_eq!(
            texts(&found),
            [format!("{first} 조심스럽게 펼쳐 읽었다.")],
            "{lead:?}로 시작하는 줄도 이어진다"
        );
        let letter = text.find("조심").expect("둘째 줄이 있다");
        assert_eq!(
            found[0].pieces[1].source, letter,
            "{lead:?} 뒤의 첫 글자를 가리켜야 한다"
        );
    }
}

#[test]
fn chars_wrapped_with_the_indent_counted_are_joined_without_spaces() {
    // 전각 들여쓰기까지 세어 끊으면 문단의 첫 줄만 그만큼 짧다. 문단이 짧으면 그런 줄이 많다.
    for width in [25, 30, 35, 40, 45, 50, 60] {
        for seed in 1..=10 {
            let expected = Prose::new(seed * 7_919).paragraphs(300);
            for indent in ["\u{3000}", "\u{3000}\u{3000}"] {
                for separator in ["\n", "\n\n"] {
                    let text = joined(&expected, separator, |one| {
                        wrap_chars(&format!("{indent}{one}"), width)
                    });
                    let signals = measure(&text);
                    assert_eq!(
                        signals.form(),
                        Form::HardWrap(Wrap::Chars { width }),
                        "폭 {width}, seed {seed}, {indent:?}: {signals:?}"
                    );
                    assert!(
                        texts(&paragraphs(&text, signals.form())) == expected,
                        "폭 {width}, seed {seed}, {indent:?}: 이은 문단이 원래 문단과 다르다"
                    );
                }
            }
        }
    }
}

#[test]
fn indent_is_counted_into_the_width_only_with_enough_lines() {
    // 들여쓰기까지 세면 두 줄의 길이가 같다.
    let pair = "\u{3000}하린은 낡은 등대 아래에서 젖은 편지를 읽\n고 도겸은 나루터에서 아무 말도 하지 않았다\n";
    let lengths: Vec<usize> = pair.lines().map(|line| line.chars().count()).collect();
    assert_eq!(lengths, [24, 24]);
    for (pairs, share) in [(1, 0.5), (49, 0.5), (50, 1.0)] {
        let signals = measure(&pair.repeat(pairs));
        assert_eq!(
            (signals.common_length, signals.at_common_length),
            (24, share),
            "{}줄: 줄이 적으면 우연히 몰린 것과 가를 수 없다",
            pairs * 2
        );
    }
}

/// 40자로 끊으면 둘째 줄이 폭보다 조금 짧게 끝나는 문단이 많은 글.
fn nearly_full_second_lines() -> Vec<String> {
    let two_lines = "하린은 낡은 등대 아래에서 젖은 편지를 조심스럽게 펼쳐 읽었으며, 도겸은 물안개 낀 나루터에서 한참 동안 아무 말도 하지 않고 서 있었다.";
    let three_lines = "비가 그치고 해가 기울 무렵, 새봄은 언덕 위 온실에서 혼자 주머니 속 열쇠를 만지작거렸다. 이안은 불 꺼진 간이역에서 발소리가 멎기를 기다렸고 라온은 웃었다.";
    let lengths = |one: &str| -> Vec<usize> {
        let wrapped = wrap_chars(one, 40);
        wrapped.lines().map(|line| line.chars().count()).collect()
    };
    assert_eq!(
        (lengths(two_lines), lengths(three_lines)),
        (vec![40, 37], vec![40, 40, 9])
    );
    [two_lines, two_lines, three_lines]
        .repeat(50)
        .into_iter()
        .map(str::to_owned)
        .collect()
}

#[test]
fn indent_added_after_wrapping_does_not_widen_the_width() {
    // 끊은 뒤에 들여쓰면 문단의 첫 줄만 그만큼 길다. 들여쓰기를 넣고 잰 길이가 더 몰리지만
    // 들여쓰지 않은 줄은 모두 원래 폭에서 끊겼다.
    let expected = nearly_full_second_lines();
    for indent in ["\u{3000}", "\u{3000}\u{3000}"] {
        for separator in ["\n", "\n\n"] {
            let text = joined(&expected, separator, |one| {
                format!("{indent}{}", wrap_chars(one, 40))
            });
            assert_reads_as(&text, Form::HardWrap(Wrap::Chars { width: 40 }), &expected);
        }
    }
}

#[test]
fn one_longer_line_does_not_widen_the_width() {
    // 앞의 글에, 손으로 고쳐 폭을 넘겼고 들여쓰지 않은 줄이 하나 있다.
    let mut expected = nearly_full_second_lines();
    let mut wrapped: Vec<String> = expected
        .iter()
        .map(|one| format!("\u{3000}{}", wrap_chars(one, 40)))
        .collect();
    let edited =
        "윤슬은 골목 끝 헌책방에서 등불을 하나 더 켜 두고 라온이 돌아오기를 밤새 기다렸는데";
    assert!(edited.chars().count() > 41, "들여쓴 줄보다 길어야 한다");
    expected.insert(5, edited.to_owned());
    wrapped.insert(5, edited.to_owned());
    let text = wrapped.join("\n") + "\n";
    assert_reads_as(&text, Form::HardWrap(Wrap::Chars { width: 40 }), &expected);
}

#[test]
fn width_counted_in_bytes_is_not_taken_from_the_indent() {
    // CP949의 바이트 수로 끊으면 줄마다 글자 수가 다르다. 들여쓰기를 넣고 잰 길이가 우연히 몰려도
    // 문장 중간에서 끊긴 줄의 길이가 흩어지면 글자 수로 끊은 폭으로 보지 않는다.
    let wrap_bytes = |one: &str| {
        let (mut wrapped, mut used) = (String::new(), 0);
        for letter in one.chars() {
            let size = if letter.is_ascii() { 1 } else { 2 };
            if used + size > 35 {
                wrapped.push('\n');
                used = 0;
            }
            wrapped.push(letter);
            used += size;
        }
        wrapped
    };
    for seed in [7_908, 15_815] {
        let mut prose = Prose::new(seed);
        let expected: Vec<String> = (0..100).map(|_| prose.sentence()).collect();
        let text = joined(&expected, "\n", |one| wrap_bytes(&format!("\u{3000}{one}")));
        assert_reads_as(&text, Form::HardWrap(Wrap::Chars { width: 19 }), &expected);
    }
}

#[test]
fn indent_counted_into_the_width_may_be_followed_by_another_indent() {
    // 들여쓰기까지 세어 끊은 뒤에 한 번 더 들여쓰면 문단의 첫 줄만 폭보다 길다.
    let expected = Prose::new(104_729).paragraphs(300);
    for indent in ["\u{3000}", "\u{3000}\u{3000}"] {
        let text = joined(&expected, "\n", |one| {
            format!("{indent}{}", wrap_chars(&format!("{indent}{one}"), 50))
        });
        assert_reads_as(&text, Form::HardWrap(Wrap::Chars { width: 50 }), &expected);
    }
}

#[test]
fn one_edited_line_does_not_hide_the_counted_indent() {
    // 들여쓰기까지 세어 끊은 글에, 손으로 고쳐 길이가 달라진 줄이 하나 있다.
    let mut expected = Prose::new(104_729).paragraphs(300);
    let mut wrapped: Vec<String> = expected
        .iter()
        .map(|one| wrap_chars(&format!("\u{3000}{one}"), 50))
        .collect();
    let edited =
        "윤슬은 골목 끝 헌책방에서 등불을 하나 더 켜 두고 라온이 돌아오기를 밤새도록 기다렸는데";
    assert!(
        (47..50).contains(&edited.chars().count()),
        "폭 근처이고 폭과 달라야 한다: {}",
        edited.chars().count()
    );
    expected.insert(5, edited.to_owned());
    wrapped.insert(5, edited.to_owned());
    let text = wrapped.join("\n") + "\n";
    assert_reads_as(&text, Form::HardWrap(Wrap::Chars { width: 50 }), &expected);
}
