//! 장 감지와 글자 수 나누기(docs/formats.md 6장).

mod prose;

use moon_text::chapter::{Rule, Toc, TocBuilder, TocKind, heading};
use moon_text::paragraph::{Form, lines, measure};
use prose::{Prose, wrap_chars, wrap_words};

fn toc(text: &str) -> Toc {
    let mut builder = TocBuilder::new(measure(text).form());
    for line in lines(text) {
        builder.push_line(line.start as u64, line.text);
    }
    builder.finish()
}

/// 장으로 잡은 줄의 제목. 나눈 부분이면 멈춘다.
#[track_caller]
fn chapters(text: &str) -> Vec<String> {
    let toc = toc(text);
    assert_eq!(
        toc.kind,
        TocKind::Chapters,
        "장 목록이어야 한다: {:?}",
        toc.entries
    );
    toc.entries.into_iter().map(|entry| entry.title).collect()
}

/// 제목마다 짧은 본문을 붙인 글. 문단은 빈 줄로 나눈다.
fn book(titles: &[&str]) -> String {
    let mut prose = Prose::new(7);
    titles.iter().fold(String::new(), |text, title| {
        text + title + "\n\n" + &prose.paragraphs(3).join("\n\n") + "\n\n"
    })
}

#[test]
fn headings_match_the_documented_examples() {
    let cases = [
        ("1화", Rule::NumberUnit, Some(1)),
        ("제 1 화", Rule::NumberUnit, Some(1)),
        ("제1장 바람의 끝", Rule::NumberUnit, Some(1)),
        ("12화 - 첫눈", Rule::NumberUnit, Some(12)),
        ("46화(2)", Rule::NumberUnit, Some(46)),
        ("  \u{3000}7회\u{3000}", Rule::NumberUnit, Some(7)),
        ("2권", Rule::NumberUnit, Some(2)),
        ("제3막: 귀환", Rule::NumberUnit, Some(3)),
        ("[3화]", Rule::Bracket, Some(3)),
        ("【제5화】", Rule::Bracket, Some(5)),
        ("<12> 겨울", Rule::Bracket, Some(12)),
        ("EP.3", Rule::Episode, Some(3)),
        ("Episode 3", Rule::Episode, Some(3)),
        ("Chapter 4", Rule::Chapter, Some(4)),
        ("Ch. 4: 문", Rule::Chapter, Some(4)),
        ("프롤로그", Rule::Special, None),
        ("외전 1. 여름의 끝", Rule::Special, None),
        ("작가의 말", Rule::Special, None),
        ("Epilogue", Rule::Special, None),
        ("３화", Rule::NumberUnit, Some(3)),
        ("［１２화］", Rule::Bracket, Some(12)),
    ];
    for (line, rule, number) in cases {
        let found = heading(line).unwrap_or_else(|| panic!("{line:?}가 제목으로 잡혀야 한다"));
        assert_eq!(
            (found.rule, found.number),
            (rule, number),
            "{line:?}의 규칙이나 번호가 다르다"
        );
    }
}

#[test]
fn body_lines_are_not_headings() {
    let body = [
        "",
        "3화가 가장 좋았다",
        "제1장에서 말했듯이 바람은 늘 북쪽에서 왔다.",
        "외전에 나온 인물이 다시 등장한다",
        "\"3화 봤어?\" 하린이 물었다.",
        "1980년, 그 겨울은 길었다.",
        "3화 분량을 하루 만에 썼다고 그는 말했다.",
        "2부 리그로 내려간 팀은 다시 올라오지 못했다.",
        "2부 리그로 내려가면 어떻게 할까?",
        "3화 (그는 여기서 멈췄다.)",
        "123456화",
        "#41",
        "- 42 -",
        "43.",
        "第44話",
        "제사십오화",
        "47-1화",
    ];
    for line in body {
        assert_eq!(heading(line), None, "{line:?}는 제목이 아니다");
    }
}

#[test]
fn headings_are_at_most_40_chars() {
    let title = |length: usize| format!("1화 {}", "가".repeat(length - 3));
    assert!(
        heading(&title(40)).is_some_and(|found| found.number == Some(1)),
        "40자까지는 제목이다"
    );
    assert_eq!(heading(&title(41)), None, "41자는 본문이다");
}

/// formats.md 6.2절 시료: 장 51개, 오탐 유도 줄, 규칙에 없는 형식 7개.
/// 글과, 줄머리 위치로 적은 정답을 돌려준다.
fn documented_sample(separator: &str) -> (String, Vec<u64>) {
    let mut prose = Prose::new(62);
    let mut text = String::new();
    let mut truth = Vec::new();
    for line in ["목차", "1화. 시작", "2화. 등대", "3화. 부두"] {
        text += &format!("{line}\n");
    }
    text += separator;

    let mut chapter = |title: &str, decoy: Option<&str>| {
        truth.push(text.len() as u64);
        text += &format!("{title}{separator}");
        for (index, paragraph) in prose.paragraphs(6).iter().enumerate() {
            text += &format!("{paragraph}{separator}");
            if let (3, Some(decoy)) = (index, decoy) {
                text += &format!("{decoy}{separator}");
            }
        }
    };
    chapter("프롤로그", None);
    for number in 1..=40 {
        let title = match (number - 1) / 5 {
            0 => format!("{number}화"),
            1 => format!("제 {number} 화"),
            2 => format!("제{number}장 바람의 끝"),
            3 => format!("{number}화 - 첫눈"),
            4 => format!("[{number}화]"),
            5 => format!("【제{number}화】"),
            6 => format!("EP.{number}"),
            _ => format!("Chapter {number}"),
        };
        let decoy = match number {
            4 => Some("\"3화 봤어?\" 하린이 물었다."),
            8 => Some("3화 분량을 하루 만에 썼다고 그는 말했다."),
            12 => Some("제1장에서 말했듯이 바람은 늘 북쪽에서 왔다."),
            16 => Some("2부 리그로 내려간 팀은 다시 올라오지 못했다."),
            20 => Some("외전에 나온 인물이 다시 등장했다."),
            24 => Some("7장"),
            30 => Some("Chapter 3 of the old book was missing."),
            36 => Some("1980년, 그 겨울은 길었다."),
            _ => None,
        };
        chapter(&title, decoy);
    }
    for missed in [
        "#41",
        "- 42 -",
        "43.",
        "第44話",
        "제사십오화",
        "46화(2)",
        "47-1화",
    ] {
        chapter(missed, None);
    }
    for title in ["외전 1. 여름의 끝", "에필로그", "작가의 말"] {
        chapter(title, None);
    }
    (text, truth)
}

#[test]
fn documented_sample_keeps_precision_and_recall() {
    // 빈 줄이 없는 파일에서도 지킨다. 이때는 앞뒤 빈 줄이라는 단서가 없다.
    for (separator, least) in [("\n\n", 45), ("\n", 44)] {
        let (text, truth) = documented_sample(separator);
        assert_eq!(truth.len(), 51, "시료의 장은 51개다");
        let found = toc(&text);
        assert_eq!(found.kind, TocKind::Chapters, "장이 충분해서 나누지 않는다");
        let wrong: Vec<_> = found
            .entries
            .iter()
            .filter(|entry| !truth.contains(&entry.offset))
            .collect();
        assert!(
            wrong.is_empty(),
            "장이 아닌 줄을 잡았다(정밀도 100%가 아니다): {wrong:?}"
        );
        assert!(
            found.entries.len() >= least,
            "51개 가운데 {}개만 잡았다({least}개 이상이어야 한다)",
            found.entries.len()
        );
    }
}

#[test]
fn table_of_contents_is_dropped_but_the_first_chapter_stays() {
    let contents = "1화 시작\n2화 등대\n3화 부두\n\n";
    let titles = ["1화 시작", "2화 등대", "3화 부두"];
    assert_eq!(
        chapters(&(contents.to_owned() + &book(&titles))),
        titles,
        "목차만 빠져야 한다"
    );

    let contents = "프롤로그\n1화\n2화\n에필로그\n\n";
    let titles = ["프롤로그", "1화", "2화", "에필로그"];
    assert_eq!(
        chapters(&(contents.to_owned() + &book(&titles))),
        titles,
        "프롤로그로 시작하는 목차"
    );
}

#[test]
fn volume_heading_right_above_a_chapter_is_kept() {
    let text = book(&["제1부 여름\n\n1화", "2화", "제2부 겨울\n3화", "4화"]);
    assert_eq!(
        chapters(&text),
        ["제1부 여름", "1화", "2화", "제2부 겨울", "3화", "4화"],
        "단위가 다른 제목이 이어진 것은 목차가 아니다"
    );
}

#[test]
fn numbering_may_restart_or_begin_late() {
    let restart = ["1화", "2화", "3화", "1화", "2화"];
    assert_eq!(
        chapters(&book(&restart)),
        restart,
        "새 부에서 1부터 다시 센다"
    );
    let side_story = ["1화", "2화", "3화", "외전", "1화"];
    assert_eq!(
        chapters(&book(&side_story)),
        side_story,
        "1화 하나로 끝나는 외전"
    );
    let volumes = ["1부", "1화", "2화", "3화", "4화", "2부", "5화", "6화"];
    assert_eq!(
        chapters(&book(&volumes)),
        volumes,
        "부 번호는 화 번호와 따로 센다"
    );
    let late = ["120화", "121화", "122화"];
    assert_eq!(chapters(&book(&late)), late, "중간부터 담은 파일도 있다");
    let repeated = ["1화 (1)", "1화 (2)", "2화"];
    assert_eq!(
        chapters(&book(&repeated)),
        repeated,
        "한 화를 나눈 제목은 번호가 같다"
    );
}

#[test]
fn a_gap_in_numbers_does_not_drop_the_chapters_after_it() {
    let far = ["1화", "2화", "50화", "51화", "52화"];
    assert_eq!(
        chapters(&book(&far)),
        far,
        "번호가 이어지면 멀리 건너뛰어도 장이다"
    );
    // 빈 줄이 없어도 다음 번호가 받쳐 준다.
    let text = book(&far).replace("\n\n", "\n");
    assert_eq!(chapters(&text), far, "빈 줄이 없는 파일");
}

#[test]
fn a_lone_number_out_of_order_is_dropped() {
    let titles = ["1화", "2화", "3화", "4화", "90화", "5화", "2화", "6화"];
    assert_eq!(
        chapters(&book(&titles)),
        ["1화", "2화", "3화", "4화", "5화", "6화"],
        "앞뒤와 이어지지 않는 번호는 본문의 메모다"
    );
}

/// 문단을 이어 글을 만들고, 문단마다 시작하는 줄의 위치를 함께 돌려준다.
fn with_starts(paragraphs: &[String], newline: &str) -> (String, Vec<u64>) {
    let mut text = String::new();
    let mut starts = Vec::new();
    for paragraph in paragraphs {
        starts.push(text.len() as u64);
        text += &paragraph.replace('\n', newline);
        text += newline;
    }
    (text, starts)
}

#[test]
fn text_without_chapters_is_split_at_paragraph_boundaries() {
    let source = Prose::new(66).paragraphs(1_500);
    let shape =
        |wrap: &dyn Fn(&str) -> String| source.iter().map(|one| wrap(one)).collect::<Vec<_>>();
    // 경계는 목표에서 가장 긴 문단의 절반보다 멀 수 없다.
    let longest = source.iter().map(|one| one.chars().count()).max();
    let slack = longest.expect("문단이 있다") / 2 + 1;
    let samples = [
        ("빈 줄", shape(&|one| format!("{one}\n"))),
        ("들여쓰기", shape(&|one| format!("\u{3000}{one}"))),
        ("한 줄 한 문단", source.clone()),
        (
            "글자 단위 하드 랩",
            shape(&|one| wrap_chars(one, 35) + "\n"),
        ),
        (
            "낱말 단위 하드 랩",
            shape(&|one| wrap_words(&format!("\u{3000}{one}"), 35)),
        ),
    ];
    for (name, paragraphs) in samples {
        for newline in ["\n", "\r\n", "\r"] {
            let (text, starts) = with_starts(&paragraphs, newline);
            let found = toc(&text);
            assert_eq!(found.kind, TocKind::Parts, "{name}: 장이 없으면 나눈다");
            assert_eq!(
                found.entries[0].offset, 0,
                "{name}: 첫 부분은 글 처음에서 시작한다"
            );
            assert!(
                found.entries.len() > 3,
                "{name}: {}개로만 나눴다",
                found.entries.len()
            );

            let ends = found.entries.iter().skip(1).map(|entry| entry.offset);
            for (index, (entry, end)) in found
                .entries
                .iter()
                .zip(ends.chain([text.len() as u64]))
                .enumerate()
            {
                assert_eq!(
                    entry.title,
                    format!("{}부분", index + 1),
                    "{name}: 이름이 다르다"
                );
                assert!(
                    starts.contains(&entry.offset),
                    "{name}: {}의 시작이 문단 경계가 아니다",
                    entry.title
                );
                let part = &text[entry.offset as usize..end as usize];
                let length = part.chars().filter(|c| !matches!(c, '\r' | '\n')).count();
                let expected = if index + 1 == found.entries.len() {
                    5_000..15_000
                } else {
                    10_000 - slack..10_000 + slack
                };
                assert!(
                    expected.contains(&length),
                    "{name}: {}이 {length}자다",
                    entry.title
                );
            }
        }
    }
}

#[test]
fn part_boundaries_handle_short_tails_and_long_paragraphs() {
    let parts = |lengths: &[usize]| {
        let text: String = lengths.iter().map(|&n| "가".repeat(n) + "\n").collect();
        let mut builder = TocBuilder::new(Form::LinePerParagraph);
        // 위치 대신 앞선 글자 수를 넣어 나눈 자리를 글자 수로 본다.
        let mut before = 0;
        for line in lines(&text) {
            builder.push_line(before, line.text);
            before += line.text.chars().count() as u64;
        }
        let starts: Vec<u64> = builder
            .finish()
            .entries
            .iter()
            .map(|one| one.offset)
            .collect();
        starts
    };
    assert_eq!(
        parts(&[100; 149]),
        [0],
        "4,900자 남은 끝은 앞 부분에 붙인다"
    );
    assert_eq!(
        parts(&[100; 150]),
        [0, 10_000],
        "5,000자가 남으면 따로 둔다"
    );
    let long_paragraph = [vec![100; 95], vec![12_000], vec![100; 60]].concat();
    assert_eq!(
        parts(&long_paragraph),
        [0, 9_500, 21_500],
        "아주 긴 문단은 앞뒤에서 나눈다"
    );
}

#[test]
fn too_few_chapters_fall_back_to_parts() {
    let long = |seed: u64, count: usize| Prose::new(seed).paragraphs(count).join("\n\n") + "\n\n";
    let front_only = book(&["프롤로그", "1화", "2화"]) + &long(5, 1_500);
    assert_eq!(
        toc(&front_only).kind,
        TocKind::Parts,
        "앞에만 장이 있고 나머지가 통째로 남았다"
    );
    let late = long(5, 1_500) + &book(&["후기"]);
    assert_eq!(
        toc(&late).kind,
        TocKind::Parts,
        "첫 장 앞의 글이 거의 전부다"
    );

    let volumes: String = (1..=5)
        .map(|n| format!("{n}권\n\n{}", long(n, 1_000)))
        .collect();
    assert_eq!(
        chapters(&volumes),
        ["1권", "2권", "3권", "4권", "5권"],
        "장이 길어도 고르게 나뉘면 그대로 쓴다"
    );
    let short = format!("1화\n\n{}", long(9, 60));
    assert_eq!(chapters(&short), ["1화"], "한 화만 담은 짧은 파일");
}

#[test]
fn short_or_empty_text_without_chapters() {
    let short = toc("하린은 문을 열었다.\n\n바다가 보였다.\n");
    assert_eq!(short.kind, TocKind::Parts, "장이 없다");
    let entries: Vec<_> = short
        .entries
        .iter()
        .map(|one| (one.offset, one.title.as_str()))
        .collect();
    assert_eq!(entries, [(0, "1부분")], "짧은 글은 부분 하나다");
    for text in ["", "\n\n"] {
        assert_eq!(toc(text).entries, [], "읽을 글이 없으면 목록도 비어 있다");
    }
}

#[test]
fn entries_point_at_the_heading_line() {
    let text = "\u{feff}머리말이다.\r\n\r\n  ３화 달밤  \r\n\r\n본문이다.\r\n";
    let found = toc(text);
    let entries: Vec<_> = found
        .entries
        .iter()
        .map(|one| (one.offset, one.title.as_str()))
        .collect();
    let start = text.find("  ３화").expect("제목 줄이 있다") as u64;
    assert_eq!(
        entries,
        [(start, "３화 달밤")],
        "제목은 원문 글자 그대로, 위치는 줄머리다"
    );
}

/// 제목마다 문단 `count`개를 붙이고, 그 뒤에 `closing`이 주는 끝 표시를 넣은 글.
fn book_with_closings(
    titles: &[String],
    count: usize,
    separator: &str,
    closing: impl Fn(usize) -> Option<String>,
) -> String {
    let mut prose = Prose::new(72);
    let mut text = String::new();
    for (index, title) in titles.iter().enumerate() {
        let body = prose.paragraphs(count).join(separator);
        text += &[title, body.as_str()].join(separator);
        text += separator;
        if let Some(line) = closing(index) {
            text += &(line + separator);
        }
    }
    text
}

fn numbered(unit: &str, numbers: std::ops::RangeInclusive<u32>) -> Vec<String> {
    numbers.map(|number| format!("{number}{unit}")).collect()
}

#[test]
fn closing_marks_do_not_drop_the_next_chapter() {
    let titles = numbered("화", 1..=40);
    for separator in ["\n\n", "\n"] {
        for mark in ["", " 끝", " 完", " - 끝", " 마침", " 완", " 끝.", " (끝)"] {
            let text = book_with_closings(&titles, 40, separator, |index| {
                (!mark.is_empty()).then(|| format!("{}{mark}", titles[index]))
            });
            assert_eq!(chapters(&text), titles, "끝 표시 {mark:?}, {separator:?}");
        }
        let short = numbered("화", 1..=6);
        let text = book_with_closings(&short, 8, separator, |index| {
            Some(format!("{} 끝", short[index]))
        });
        assert_eq!(chapters(&text), short, "짧은 글, {separator:?}");
    }
}

#[test]
fn volume_closing_marks_keep_every_title() {
    for unit in ["권", "부", "장"] {
        let mut titles = Vec::new();
        for number in 1..=40 {
            if number % 10 == 1 {
                titles.push(format!("제{}{unit}", number / 10 + 1));
            }
            titles.push(format!("{number}화"));
        }
        for separator in ["\n\n", "\n"] {
            let mut volume = 0;
            let mut prose = Prose::new(44);
            let mut text = String::new();
            for title in &titles {
                if title.starts_with('제') {
                    if volume > 0 {
                        text += &format!("{volume}{unit} 끝{separator}");
                    }
                    volume += 1;
                    text += &format!("{title}{separator}");
                } else {
                    let body = prose.paragraphs(20).join(separator);
                    text += &format!("{title}{separator}{body}{separator}");
                }
            }
            text += &format!("{volume}{unit} 끝{separator}");
            assert_eq!(titles.len(), 44, "권 4개와 화 40개다");
            assert_eq!(chapters(&text), titles, "{unit} 끝, {separator:?}");
        }
    }
}

#[test]
fn unknown_closing_words_do_not_drop_the_next_chapter() {
    // 끝 표시로 읽지 못한 줄이 있어도 본문이 이어지는 제목은 남는다.
    let titles = numbered("화", 1..=12);
    let text = book_with_closings(&titles, 10, "\n\n", |index| {
        Some(format!("{} 종료", titles[index]))
    });
    let found = chapters(&text);
    for title in &titles {
        assert!(found.contains(title), "{title}가 빠졌다: {found:?}");
    }
}

#[test]
fn a_chapter_with_one_line_of_text_is_kept() {
    for separator in ["\n\n", "\n"] {
        let titles = numbered("화", 1..=8);
        let text = titles.iter().fold(String::new(), |text, title| {
            let body = match title.as_str() {
                "3화" | "5화" | "6화" | "7화" => "휴재합니다.".to_owned(),
                _ => Prose::new(3).paragraphs(8).join(separator),
            };
            text + title + separator + &body + separator
        });
        assert_eq!(chapters(&text), titles, "{separator:?}");
    }
}

#[test]
fn closing_marks_are_not_headings_but_titles_about_ends_are() {
    for line in [
        "1화 끝",
        "제1화 끝.",
        "1권 完",
        "2부 - 끝 -",
        "3장 마침",
        "1부 완",
        "[3화] 끝",
        "EP.3 끝",
        "Chapter 4 - 완",
        "프롤로그 끝",
        "외전 3화 끝",
    ] {
        assert_eq!(heading(line), None, "{line:?}는 끝 표시다");
    }
    for line in [
        "제1장 바람의 끝",
        "3화 끝의 시작",
        "4화 마침표",
        "외전 1. 여름의 끝",
        "150화 (완)",
    ] {
        assert!(heading(line).is_some(), "{line:?}는 제목이다");
    }
}

#[test]
fn bracketed_closing_mark_is_dropped_only_after_its_own_chapter() {
    let titles = ["1화 등대", "2화 부두", "3화 (완)"];
    assert_eq!(chapters(&book(&titles)), titles, "마지막 화의 제목이다");
    let text = book(&["1화 등대", "1화 등대 끝", "2화 부두", "2화 (完)", "3화"]);
    assert_eq!(
        chapters(&text),
        ["1화 등대", "2화 부두", "3화"],
        "앞에 나온 화의 끝 표시다"
    );
}

#[test]
fn contents_are_dropped_whole_and_the_real_opening_stays() {
    let same = |titles: &[&str]| titles.join("\n") + "\n\n" + &book(titles);
    let volume = ["제1권", "프롤로그", "1화", "2화", "3화"];
    let cases: [(&str, String, Vec<&str>); 8] = [
        (
            "작가의 말로 시작하는 목차",
            same(&["작가의 말", "프롤로그", "1화", "2화", "3화"]),
            vec!["작가의 말", "프롤로그", "1화", "2화", "3화"],
        ),
        ("권으로 시작하는 목차", same(&volume), volume.to_vec()),
        (
            "본문이 목차에 없는 부로 시작",
            "1화\n2화\n3화\n\n".to_owned() + &book(&["제1부", "1화", "2화", "3화"]),
            vec!["제1부", "1화", "2화", "3화"],
        ),
        (
            "부 바로 아래에 1화",
            "1화\n2화\n3화\n\n제1부\n\n".to_owned() + &book(&["1화", "2화", "3화"]),
            vec!["제1부", "1화", "2화", "3화"],
        ),
        (
            "본문이 목차에 없는 작가의 말로 시작",
            "1화\n2화\n3화\n\n".to_owned() + &book(&["작가의 말", "1화", "2화", "3화"]),
            vec!["작가의 말", "1화", "2화", "3화"],
        ),
        (
            "목차 뒤에 제목 없는 글",
            "1화\n2화\n\n하린이 엮었다.\n\n북쪽 바다에서.\n\n".to_owned() + &book(&["1화", "2화"]),
            vec!["1화", "2화"],
        ),
        (
            "제목 사이에 빈 줄이 있는 목차",
            "1화\n\n2화\n\n3화\n\n".to_owned() + &book(&["1화", "2화", "3화"]),
            vec!["1화", "2화", "3화"],
        ),
        (
            "모르는 형식의 줄이 섞인 목차",
            "1화\n2화\n#3\n4화\n5화\n\n".to_owned() + &book(&["1화", "2화", "#3", "4화", "5화"]),
            vec!["1화", "2화", "4화", "5화"],
        ),
    ];
    for (name, text, expected) in cases {
        assert_eq!(chapters(&text), expected, "{name}");
    }
}

#[test]
fn contents_that_restart_numbers_in_each_volume_are_dropped() {
    let titles = ["제1권", "1화", "2화", "제2권", "1화", "2화"];
    let text = titles.join("\n") + "\n\n" + &book(&titles);
    assert_eq!(chapters(&text), titles, "권마다 1화부터 세는 목차");
}

#[test]
fn hard_wrapped_lines_inside_a_paragraph_are_not_headings() {
    let mut paragraphs = Prose::new(31).paragraphs(60);
    paragraphs[20] = "커다란 벽에는 하린이 젊은 날에 그린 그림들과 후기 작품이 두 점 걸려 있어서 하린은 오래 그 앞에 서 있었다.".to_owned();
    paragraphs[40] = "밤마다 바닷가를 돌며 하루에 적어도 반드시 꼭 1회 이상 등불을 살피는 것이 등대지기의 오래된 일이었다.".to_owned();
    let wrapped: Vec<String> = paragraphs.iter().map(|one| wrap_words(one, 25)).collect();
    let text = format!("1화\n\n{}\n\n2화\n\n{}\n", wrapped.join("\n\n"), wrapped[0]);
    assert!(
        matches!(measure(&text).form(), Form::HardWrap(_)),
        "하드 랩 시료여야 한다"
    );
    for start in ["\n후기 작품이", "\n1회 이상"] {
        assert!(
            text.contains(start),
            "{start:?}가 줄머리에 와야 한다: {} {}",
            wrapped[20],
            wrapped[40]
        );
    }
    assert_eq!(
        chapters(&text),
        ["1화", "2화"],
        "문단 중간 줄은 제목이 아니다"
    );
}

#[test]
fn hard_wrapped_book_keeps_titles_below_long_titles() {
    let mut text = String::from("제1부 바람이 부는 언덕의 등대\n1화\n");
    let mut prose = Prose::new(17);
    for title in ["2화", "3화"] {
        for paragraph in prose.paragraphs(20) {
            text += &(wrap_chars(&paragraph, 25) + "\n");
        }
        text += &format!("{title}\n");
    }
    text += &wrap_chars(&prose.paragraph(), 25);
    assert_eq!(
        chapters(&text),
        ["제1부 바람이 부는 언덕의 등대", "1화", "2화", "3화"],
        "빈 줄 없는 하드 랩의 제목"
    );
}

#[test]
fn numbers_that_keep_skipping_one_are_kept_after_a_gap() {
    let titles = ["1화", "14화", "16화", "18화", "20화"];
    assert_eq!(chapters(&book(&titles)), titles, "한 화씩 빠진 파일");
    let memos = ["4화", "5화", "90화", "92화", "6화", "7화"];
    assert_eq!(
        chapters(&book(&memos)),
        ["4화", "5화", "6화", "7화"],
        "본문 메모 두 개는 장이 아니다"
    );
}

#[test]
fn short_chapters_before_a_restart_are_kept() {
    // 2부가 1화부터 다시 세면 한 줄짜리 화가 이어진 모양이 목차와 비슷해진다.
    let body = Prose::new(5).paragraphs(6).join("\n");
    let chapter = |title: &str, body: &str| format!("{title}\n{body}\n");
    let mut text = String::new();
    for _ in 0..2 {
        text += &chapter("1화", &body);
        text += &chapter("2화", "휴재합니다.");
        text += &chapter("3화", "휴재합니다.");
    }
    assert_eq!(
        chapters(&text),
        ["1화", "2화", "3화", "1화", "2화", "3화"],
        "짧은 화와 그 뒤의 1화가 남아야 한다"
    );
}

#[test]
fn a_chapter_without_text_does_not_take_its_volume_title_away() {
    let text = "제1부\n제1장\n1화\n".to_owned() + &book(&["2화", "3화"]);
    assert_eq!(
        chapters(&text),
        ["제1부", "제1장", "2화", "3화"],
        "본문이 빈 1화만 빠진다"
    );
}

#[test]
fn contents_with_one_number_are_dropped_when_every_title_repeats() {
    let titles = ["프롤로그", "1화", "에필로그"];
    let text = titles.join("\n") + "\n\n" + &book(&titles);
    assert_eq!(chapters(&text), titles, "번호가 하나뿐인 목차");
}

#[test]
fn authors_note_after_contents_is_kept_even_if_another_one_ends_the_book() {
    let titles = ["작가의 말", "1화", "2화", "3화", "작가의 말"];
    let text = "1화\n2화\n3화\n\n".to_owned() + &book(&titles);
    assert_eq!(chapters(&text), titles, "앞뒤의 작가의 말이 모두 남는다");
}

#[test]
fn last_title_of_contents_is_told_apart_from_the_opening() {
    let intro = "하린이 엮었다.\n\n북쪽 바다에서.\n\n";
    let body = ["1화", "2화", "3화", "후기", "작가의 말"];
    for (name, contents, titles) in [
        (
            "본문과 단위가 다른 목차 뒤에 제목 없는 글",
            "1장\n2장\n3장\n\n".to_owned() + intro,
            body.as_slice(),
        ),
        (
            "후기로 끝나는 목차 뒤에 제목 없는 글",
            "1화\n2화\n3화\n후기\n\n".to_owned() + intro,
            &body,
        ),
        (
            "작가의 말로 끝나는 목차",
            "1화\n2화\n3화\n작가의 말\n\n".to_owned(),
            &body,
        ),
        (
            "한 화를 나눈 제목이 있는 목차",
            "1화 (1)\n1화 (2)\n2화\n\n".to_owned(),
            &["1화 (1)", "1화 (2)", "2화"],
        ),
    ] {
        assert_eq!(chapters(&(contents + &book(titles))), titles, "{name}");
    }
}

#[test]
fn closing_marks_are_matched_to_the_title_they_close() {
    assert_eq!(
        chapters(&book(&["1화", "외전 등대", "외전 등대 끝", "후기"])),
        ["1화", "외전 등대", "후기"],
        "번호 없는 제목의 끝 표시"
    );
    let last = ["프롤로그", "1화", "에필로그 (완)"];
    assert_eq!(chapters(&book(&last)), last, "앞에 없던 제목이다");
    let split = ["1화 등대", "1화 바람의 끝", "2화"];
    assert_eq!(
        chapters(&book(&split)),
        split,
        "부제가 다르면 다른 제목이다"
    );
}

#[test]
fn a_title_written_twice_in_a_row_is_not_contents() {
    let text = "1화\n\n".to_owned() + &book(&["1화 첫눈", "2화"]);
    assert_eq!(chapters(&text), ["1화", "1화 첫눈", "2화"], "번호가 하나다");
}

/// 연재본을 옮긴 파일을 흉내 낸 시료: 권마다 목차, 화마다 끝 표시, 연재 공지, 한 줄짜리 화.
/// 규칙이 모르는 제목 3개(`11`, `- 22 -`, `#33`)도 섞었다. 정답은 줄머리 위치다.
fn serial_sample(separator: &str) -> (String, Vec<u64>) {
    let mut prose = Prose::new(2_512);
    let mut text = String::new();
    let mut truth = Vec::new();
    let title = |number: u32| match number {
        11 => "11".to_owned(),
        22 => "- 22 -".to_owned(),
        33 => "#33".to_owned(),
        _ if number.is_multiple_of(4) => format!("{number}화 부두의 끝"),
        _ => format!("{number}화"),
    };
    for volume in 1..=3_u32 {
        let chapters = (volume - 1) * 12 + 1..=volume * 12;
        // 앞의 두 권에는 목차가 있다.
        if volume < 3 {
            text += &format!("제{volume}권\n작가의 말\n");
            for number in chapters.clone() {
                text += &format!("{}\n", title(number));
            }
            text += separator;
        }
        for opening in [format!("제{volume}권"), "작가의 말".to_owned()] {
            truth.push(text.len() as u64);
            text += &format!("{opening}{separator}");
        }
        text += &format!("{}{separator}", prose.paragraphs(3).join(separator));
        for number in chapters {
            truth.push(text.len() as u64);
            text += &format!("{}{separator}", title(number));
            if number % 9 == 5 {
                text += &format!("작가 사정으로 한 주 쉽니다.{separator}");
                continue;
            }
            let count = if number % 7 == 0 { 1 } else { 9 };
            text += &format!("{}{separator}", prose.paragraphs(count).join(separator));
            let closing = match number % 6 {
                0 => format!("{number}화 끝"),
                1 => format!("<{number}화 끝>"),
                2 => format!("{number}화 (完)"),
                3 => format!("- {number}화 마침 -"),
                4 => "다음 화에 계속".to_owned(),
                _ => format!("제{number}화 - 끝"),
            };
            text += &format!("{closing}{separator}");
            let notice = match number % 5 {
                0 => "[공지] 다음 주는 쉽니다.",
                1 => "13화는 금요일 밤에 올라옵니다.",
                2 => "3권 예약 판매를 시작했습니다.",
                _ => continue,
            };
            text += &format!("{notice}{separator}");
        }
        text += &format!("{volume}권 끝{separator}");
    }
    for title in ["에필로그", "후기"] {
        truth.push(text.len() as u64);
        text += &format!("{title}{separator}{}{separator}", prose.paragraph());
    }
    (text, truth)
}

#[test]
fn serial_sample_keeps_precision_and_recall() {
    for separator in ["\n\n", "\n"] {
        let (text, truth) = serial_sample(separator);
        assert_eq!(truth.len(), 44, "권 3, 작가의 말 3, 화 36, 에필로그와 후기");
        let found = toc(&text);
        assert_eq!(found.kind, TocKind::Chapters, "장이 충분해서 나누지 않는다");
        let wrong: Vec<_> = found
            .entries
            .iter()
            .filter(|entry| !truth.contains(&entry.offset))
            .collect();
        assert!(wrong.is_empty(), "장이 아닌 줄을 잡았다: {wrong:?}");
        assert_eq!(
            found.entries.len(),
            41,
            "모르는 형식 3개만 놓쳐야 한다: {:?}",
            found.entries
        );
    }
}

/// 빈 줄이 있는 판과 없는 판에서 진짜 제목만 모두 나오는지 본다.
#[track_caller]
fn assert_chapters(text: &str, expected: &[&str], name: &str) {
    for separator in ["\n\n", "\n"] {
        let text = text.replace("\n\n", separator);
        assert_eq!(chapters(&text), expected, "{name}, {separator:?}");
    }
}

#[test]
fn parts_may_begin_at_two() {
    let cases: [&[&str]; 6] = [
        &["1화", "2화", "3화", "제2부", "4화", "5화"],
        &["1화", "2화", "3화", "제2권", "4화", "5화", "제3권", "6화"],
        &["1화", "2화", "3화", "2막", "1화", "2화", "3막", "1화"],
        &["1장", "2장", "3장", "[2부]", "4장", "5장"],
        &["1화", "2화", "3화", "제2부 겨울", "4화", "제3부 봄", "5화"],
        // 부 제목을 받은 뒤에도 화 번호는 앞의 화와 견준다.
        &["30화", "31화", "제2부", "35화", "36화"],
    ];
    for titles in cases {
        assert_chapters(&book(titles), titles, "2부터 시작하는 상위 단위");
    }
    let text = book(&["1화", "2화", "3화", "제2부 겨울\n\n4화", "5화"]);
    assert_chapters(
        &text,
        &["1화", "2화", "3화", "제2부 겨울", "4화", "5화"],
        "바로 아래에 장이 있는 부",
    );
    let titles = ["1화", "2화", "3화", "제2부", "1화", "2화", "3화"];
    let text = titles.join("\n") + "\n\n" + &book(&titles);
    assert_chapters(&text, &titles, "목차에도 2부부터 있는 글");
}

#[test]
fn gap_after_a_late_part_is_measured_from_the_last_chapter() {
    let titles = ["30화", "31화", "제2부", "35화", "38화"];
    assert_eq!(chapters(&book(&titles)), titles, "빈 줄이 있는 파일");
}

#[test]
fn body_lines_about_a_later_part_are_not_parts() {
    let real = ["1화", "2화", "3화", "4화", "5화"];
    for line in [
        "제2부 순서를 맡은 사람은…",
        "제2부 순서를 맡은 사람은",
        "제2부 순서를 맡은 사람은...",
        "2권 표지를 넘기다가,",
        "제2부 축하 공연",
        "제20부",
    ] {
        let text = book(&["1화", "2화", "3화", line, "4화", "5화"]);
        assert_chapters(&text, &real, line);
    }
    // 다음 장 바로 앞에 있거나 뒤에 3부 이야기가 또 나와도 문장 조각은 제목이 아니다.
    let text = book(&[
        "1화",
        "2화",
        "3화",
        "제2부 순서를 맡은 사람은…\n\n4화",
        "5화",
    ]);
    assert_chapters(&text, &real, "다음 장 바로 앞의 문장 조각");
    let text = book(&[
        "1화",
        "2화",
        "제2부 순서를 맡은 사람은…",
        "3화",
        "제3부 순서를 맡은 사람은…",
        "4화",
        "5화",
    ]);
    assert_chapters(&text, &real, "두 번 나오는 문장 조각");
}

#[test]
fn part_titles_survive_contents_and_part_closings() {
    for word in ["완결", "종료", "후기", "END"] {
        for restarts in [true, false] {
            let part = |number: u32| -> Vec<String> {
                let first = if restarts { 1 } else { number * 5 - 4 };
                let mut titles = vec![format!("제{number}부")];
                titles.extend(numbered("화", first..=first + 4));
                titles
            };
            let titles = [part(1), part(2)].concat();
            let only_chapters: Vec<_> = titles
                .iter()
                .filter(|title| title.ends_with('화'))
                .cloned()
                .collect();
            for contents in [Vec::new(), only_chapters, titles.clone()] {
                let mut text = contents.join("\n") + "\n\n";
                for number in 1..=2 {
                    let part = part(number);
                    let rest: Vec<_> = part[1..].iter().map(String::as_str).collect();
                    text += &format!("{}\n\n{}{number}부 {word}\n\n", part[0], book(&rest));
                }
                for separator in ["\n\n", "\n"] {
                    let found = chapters(&text.replace("\n\n", separator));
                    let real: Vec<_> = found
                        .iter()
                        .filter(|title| !title.ends_with(word))
                        .collect();
                    assert_eq!(
                        real,
                        titles.iter().collect::<Vec<_>>(),
                        "{word}, 다시 셈 {restarts}, 목차 {}줄, {separator:?}",
                        contents.len()
                    );
                }
            }
        }
    }
}

#[test]
fn first_chapter_after_contents_of_volumes_is_kept() {
    let titles = ["1화", "2화", "3화", "1화", "2화", "3화"];
    let text = "1권\n2권\n3권\n\n".to_owned() + &book(&titles);
    assert_chapters(&text, &titles, "권만 적은 목차");
}

#[test]
fn volumes_of_one_line_chapters_are_kept() {
    let volumes = |unit: &dyn Fn(u32) -> String, count: u32, body: &dyn Fn(u32) -> String| {
        let titles: Vec<_> = (0..3).flat_map(|_| (1..=count).map(unit)).collect();
        let text: String = (0..)
            .zip(&titles)
            .map(|(index, title)| format!("{title}\n{}\n", body(index)))
            .collect();
        (text, titles)
    };
    let sentences: Vec<String> = (1..=30).map(|seed| Prose::new(seed).sentence()).collect();
    let paragraphs: Vec<String> = (1..=30).map(|s| Prose::new(s).paragraph()).collect();
    let pages: Vec<String> = (1..=30)
        .map(|seed| Prose::new(seed).paragraphs(40).join(" "))
        .collect();
    for (name, bodies) in [
        ("문장", &sentences),
        ("문단", &paragraphs),
        ("긴 줄", &pages),
    ] {
        let body = |index: u32| bodies[index as usize].clone();
        let (text, titles) = volumes(&|number| format!("{number}화"), 6, &body);
        assert_eq!(chapters(&text), titles, "6화 세 권, 본문이 {name} 하나");
        let (text, titles) = volumes(&|number| format!("EP.{number}"), 7, &body);
        assert_eq!(chapters(&text), titles, "EP 세 권, 본문이 {name} 하나");
        let (text, titles) = volumes(&|number| format!("{number}화"), 10, &body);
        assert_eq!(chapters(&text), titles, "10화 세 권, 본문이 {name} 하나");
    }
}

#[test]
fn contents_with_subtitles_on_their_own_line_are_dropped() {
    let plain = ["첫눈", "낡은 등대", "부두의 밤", "돌아온 배"];
    let mixed = ["첫눈", "등대가 꺼졌다.", "부두의 밤", "배가 돌아왔다."];
    let sentences = [
        "눈이 내렸다.",
        "등대가 꺼졌다.",
        "밤이 왔다.",
        "배가 돌아왔다.",
    ];
    for subtitles in [plain, mixed, sentences] {
        let titles = numbered("화", 1..=4);
        let contents: String = titles
            .iter()
            .zip(subtitles)
            .map(|(title, subtitle)| format!("{title}\n{subtitle}\n"))
            .collect();
        let opened: Vec<_> = titles
            .iter()
            .zip(subtitles)
            .map(|(title, subtitle)| format!("{title}\n{subtitle}"))
            .collect();
        let opened: Vec<_> = opened.iter().map(String::as_str).collect();
        assert_eq!(
            chapters(&(contents + "\n" + &book(&opened))),
            titles,
            "부제 {subtitles:?}"
        );
    }
}

#[test]
fn empty_chapters_do_not_take_the_next_chapter_away() {
    let text = book(&[
        "1화",
        "2화",
        "3화",
        "4화",
        "5화\n\n6화\n\n7화",
        "8화",
        "9화",
        "10화",
        "11화",
    ]);
    assert_chapters(
        &text,
        &[
            "1화", "2화", "3화", "4화", "7화", "8화", "9화", "10화", "11화",
        ],
        "본문이 빈 5화와 6화만 빠진다",
    );
    let last = book(&["1화", "2화", "3화\n\n4화\n\n5화"]);
    // 빈 줄도 없으면 2화에서 5화로 건너뛴 줄을 받쳐 줄 단서가 없다(formats.md 6.1절의 한계).
    assert_eq!(
        chapters(&last),
        ["1화", "2화", "5화"],
        "마지막 화 앞이 빈 글"
    );
}

#[test]
fn contents_split_by_unknown_lines_are_still_dropped() {
    let contents = "1화\n2화\n3화\n\n둘째 묶음\n\n4화\n5화\n6화\n\n";
    let titles = ["1화", "2화", "3화", "4화", "5화", "6화"];
    let text = contents.to_owned() + &book(&titles);
    assert_chapters(&text, &titles, "번호가 이어지는 목차 두 묶음");
    let text = "1장\n2장\n3장\n\n둘째 묶음\n\n4장\n5장\n6장\n\n".to_owned() + &book(&titles[..3]);
    assert_chapters(&text, &titles[..3], "본문과 단위가 다른 목차 두 묶음");
}

#[test]
fn last_chapter_named_with_a_closing_word_is_kept() {
    let mut titles = numbered("화", 1..=19);
    for last in ["20화 완", "20화 完", "20화. 끝", "외전 완", "제20화 - 마침"] {
        titles.push(last.to_owned());
        let expected: Vec<_> = titles.iter().map(String::as_str).collect();
        assert_chapters(&book(&expected), &expected, last);
        let text = titles.join("\n") + "\n\n" + &book(&expected);
        assert_chapters(&text, &expected, "목차가 있는 글");
        titles.pop();
    }
    let titles = ["1화", "2화", "3화 완", "후기"];
    assert_chapters(&book(&titles), &titles, "뒤에 후기가 있는 글");
    let titles = ["1화", "2화", "3화 완", "1화", "2화", "3화 완"];
    assert_chapters(&book(&titles), &titles, "권마다 마지막 화가 있는 글");
}

#[test]
fn closing_marks_of_the_last_chapter_are_not_chapters() {
    let real = ["1화", "2화", "3화"];
    for mark in ["3화 완", "3화 끝", "외전 완"] {
        // 끝 표시 뒤에는 본문이 없거나 짧은 인사만 있다.
        for tail in ["", "읽어 주셔서 고맙습니다.\n\n"] {
            let text = book(&real) + mark + "\n\n" + tail;
            assert_chapters(&text, &real, mark);
        }
    }
    let text = book(&["1화", "2화", "3화", "3화 완"]);
    assert_chapters(&text, &real, "앞에 3화가 있으면 뒤의 글이 길어도 끝 표시다");
    let text = book(&["1화", "외전", "외전 완"]);
    assert_chapters(&text, &["1화", "외전"], "앞에 외전이 있다");
    let text = book(&["1화", "2화", "#3", "3화 끝", "4화"]);
    assert_chapters(
        &text,
        &["1화", "2화", "4화"],
        "뒤에 다음 화가 있으면 놓친 화의 끝 표시다",
    );
}

#[test]
fn contents_of_a_single_part_are_dropped() {
    let titles: Vec<_> = (1..=7).map(|number| format!("1부 {number}화")).collect();
    let expected: Vec<_> = titles.iter().map(String::as_str).collect();
    let text = titles.join("\n") + "\n\n" + &book(&expected);
    assert_chapters(&text, &expected, "본문이 바로 이어지는 목차");
    let intro = "하린이 엮었다.\n\n북쪽 바다에서.\n\n";
    let text = titles.join("\n") + "\n\n" + intro + &book(&expected);
    assert_chapters(&text, &expected, "목차 뒤에 제목 없는 글");
}

#[test]
fn next_volume_title_right_after_contents_is_kept() {
    let text = "제1권\n1화\n2화\n3화\n\n".to_owned() + &book(&["제2권", "4화", "5화"]);
    assert_chapters(
        &text,
        &["제2권", "4화", "5화"],
        "앞 권의 목차 뒤에 본문이 바로 이어지는 2권",
    );
}

#[test]
fn contents_of_a_later_volume_are_dropped_whole() {
    let first = ["1화", "2화", "3화"];
    // 앞 권의 마지막 화가 비어 있으면 뒤 권의 목차가 바로 붙는다.
    let second = ["제2권", "1화", "2화", "3화"];
    let text = book(&first) + "4화\n1권 후기\n" + &second.join("\n") + "\n\n" + &book(&second);
    let found = chapters(&text);
    let titles = |name: &str| found.iter().filter(|title| *title == name).count();
    assert_eq!(titles("제2권"), 1, "본문의 제2권만 남는다: {found:?}");
    assert_eq!(titles("1화"), 2, "권마다 1화가 하나씩이다: {found:?}");

    let last = ["4화", "5화", "6화 완", "후기"];
    let text = book(&first) + &last.join("\n") + "\n\n" + &book(&last);
    assert_chapters(
        &text,
        &["1화", "2화", "3화", "4화", "5화", "6화 완", "후기"],
        "마지막 권의 목차에도 6화 완이 있다",
    );
}

#[test]
fn part_title_is_kept_after_a_body_line_about_the_part() {
    let text = book(&[
        "1화",
        "제2부 축하 공연",
        "2화",
        "3화",
        "제2부 겨울\n\n4화",
        "5화",
    ]);
    let found = chapters(&text);
    assert!(
        found.contains(&"제2부 겨울".to_owned()),
        "바로 아래에 4화가 있는 진짜 제목이다: {found:?}"
    );
    let text = book(&[
        "1화",
        "2화",
        "3화",
        "제2부 겨울",
        "4화",
        "제2부 순서를 맡은 사람은…",
        "5화",
        "제3부 봄",
        "6화",
    ]);
    assert_chapters(
        &text,
        &[
            "1화",
            "2화",
            "3화",
            "제2부 겨울",
            "4화",
            "5화",
            "제3부 봄",
            "6화",
        ],
        "제2부와 제3부 사이의 문장 조각",
    );
}

#[test]
fn empty_chapters_before_the_last_one_named_with_a_closing_word() {
    let text = book(&["1화", "2화", "3화", "4화\n\n5화\n\n6화 완"]);
    assert_eq!(
        chapters(&text),
        ["1화", "2화", "3화", "6화 완"],
        "본문이 빈 4화와 5화만 빠진다"
    );
}

#[test]
fn contents_part_with_another_subtitle_is_dropped() {
    let contents = "1화\n2화\n3화\n제2부\n1화\n2화\n3화\n\n";
    let titles = ["1화", "2화", "3화", "제2부 겨울\n\n1화", "2화", "3화"];
    assert_chapters(
        &(contents.to_owned() + &book(&titles)),
        &["1화", "2화", "3화", "제2부 겨울", "1화", "2화", "3화"],
        "본문에만 부제가 있는 부",
    );
}

#[test]
fn one_long_line_tells_short_chapters_from_contents() {
    let long = format!("{} 하고 하린이 물었다", "거기 누구 있어요? ".repeat(5));
    let bodies = ["어서 와!", long.as_str(), "가자!", "그래!"];
    let titles = numbered("화", 1..=4);
    let volume = |shift: usize| -> String {
        let bodies = bodies.iter().cycle().skip(shift);
        let pairs = titles.iter().zip(bodies);
        pairs
            .map(|(title, body)| format!("{title}\n{body}\n"))
            .collect()
    };
    let text = volume(0) + &volume(1);
    assert_eq!(
        chapters(&text),
        [titles.clone(), titles].concat(),
        "문장으로 끝나지 않는 한 줄짜리 화"
    );
}

#[test]
fn contents_of_a_later_volume_before_an_introduction_are_dropped() {
    let text = book(&["1화", "2화", "3화"])
        + "4화\n5화\n6화\n\n하린이 엮었다.\n\n"
        + &book(&["4화", "5화", "6화"]);
    assert_chapters(
        &text,
        &["1화", "2화", "3화", "4화", "5화", "6화"],
        "앞 번호와 이어지지만 뒤에서 다시 나오는 목차",
    );
}

#[test]
fn empty_chapters_at_the_start_do_not_take_the_next_chapter_away() {
    let text = book(&["1화\n\n2화\n\n3화", "4화", "5화"]);
    assert_chapters(&text, &["3화", "4화", "5화"], "본문이 빈 1화와 2화");
}

#[test]
fn closing_words_that_do_not_name_the_last_chapter_are_dropped() {
    let text = book(&["1화", "외전 1. 여름", "외전 완"]);
    assert_chapters(&text, &["1화", "외전 1. 여름"], "부제가 있는 외전의 끝");
    let text = book(&["제1부", "1화", "2화", "2부 완"]);
    assert_chapters(&text, &["제1부", "1화", "2화"], "놓친 2부의 끝 표시");
    let text = book(&["1화", "2화", "3화", "9화 끝"]);
    assert_chapters(&text, &["1화", "2화", "3화"], "번호가 이어지지 않는 메모");
    let text = book(&["1화", "2화"])
        + "하린은 문을 열었다.\n3화 끝\n"
        + &Prose::new(9).paragraphs(4).join("\n\n");
    assert_eq!(
        chapters(&text),
        ["1화", "2화"],
        "문단 중간의 줄은 목차가 가리킬 수 없다"
    );
}

#[test]
fn notice_right_above_the_next_part_is_not_a_part() {
    let text = book(&["1화", "2화", "3화", "제2부", "4화", "5화"])
        + "2부 완결\n\n"
        + &book(&["제3부", "6화"]);
    assert_chapters(
        &text,
        &["1화", "2화", "3화", "제2부", "4화", "5화", "제3부", "6화"],
        "제2부부터 시작한 글의 2부 완결",
    );
}

/// `2부 1화`, `2부 2화`처럼 앞말 뒤에 화 번호를 붙인 제목들.
fn nested(prefix: &str, numbers: std::ops::RangeInclusive<u32>) -> Vec<String> {
    numbers
        .map(|number| format!("{prefix} {number}화"))
        .collect()
}

#[test]
fn chapters_numbered_inside_a_later_part_are_kept() {
    let subtitled = (1..=20).map(|n| format!("제2부 {n}화 바람 {n}")).collect();
    let cases: [Vec<String>; 9] = [
        nested("2부", 1..=20),
        nested("3권", 1..=20),
        subtitled,
        nested("[2부]", 1..=12),
        [vec!["프롤로그".to_owned()], nested("2부", 1..=20)].concat(),
        [numbered("화", 1..=2), nested("2부", 1..=10)].concat(),
        [nested("2부", 1..=20), nested("3부", 1..=20)].concat(),
        [
            numbered("화", 1..=30),
            nested("2부", 1..=20),
            nested("3부", 1..=20),
        ]
        .concat(),
        ["상", "중", "하"]
            .map(|name| format!("제2권 {name}"))
            .into(),
    ];
    for titles in cases {
        let titles: Vec<_> = titles.iter().map(String::as_str).collect();
        assert_chapters(&book(&titles), &titles, titles[titles.len() - 1]);
    }
}

#[test]
fn contents_of_a_single_later_part_are_dropped() {
    let titles = nested("2부", 1..=7);
    let titles: Vec<_> = titles.iter().map(String::as_str).collect();
    let text = titles.join("\n") + "\n\n" + &book(&titles);
    assert_chapters(&text, &titles, "2부만 담은 파일의 목차");
}

#[test]
fn chapters_numbered_inside_the_last_part_are_kept() {
    for part in [
        nested("2부", 1..=20),
        nested("2부", 31..=50),
        nested("제3권 -", 1..=5),
    ] {
        let titles = [numbered("화", 1..=30), part].concat();
        let titles: Vec<_> = titles.iter().map(String::as_str).collect();
        assert_chapters(&book(&titles), &titles, titles[30]);
    }
    let text = book(&["1화", "2화", "3화", "2부 1화", "4화", "2부 2화", "5화"]);
    assert_chapters(
        &text,
        &["1화", "2화", "3화", "4화", "5화"],
        "사이에 다른 장이 있으면 본문의 메모다",
    );
    let text = book(&["1화", "2화", "3화", "2부 7화", "2부 3화", "4화"]);
    assert_chapters(
        &text,
        &["1화", "2화", "3화", "4화"],
        "안쪽 번호가 이어지지 않으면 본문의 메모다",
    );
}

#[test]
fn halves_of_a_part_that_begins_at_two_are_kept() {
    let titles = [
        "1화",
        "2화",
        "3화",
        "제2권 상",
        "4화",
        "제2권 중",
        "5화",
        "제2권 (하)",
        "6화",
        "제3권",
        "7화",
    ];
    assert_chapters(&book(&titles), &titles, "3화 뒤에 나오는 2권 상·중·하");
}

#[test]
fn part_subtitles_that_end_like_a_fragment_are_kept() {
    let mut titles = vec!["제2권 밤을 걷는".to_owned()];
    titles.extend(numbered("화", 11..=20));
    let titles: Vec<_> = titles.iter().map(String::as_str).collect();
    assert_chapters(&book(&titles), &titles, "2권만 담은 파일");
    let titles = ["제2권 그리고…", "11화", "12화"];
    assert_chapters(&book(&titles), &titles, "말줄임으로 끝나는 첫 제목");
    let titles = ["1화", "2화", "제2부 밤을 걷는", "3화", "4화"];
    assert_chapters(&book(&titles), &titles, "번호가 이어지는 부");
    let text = book(&["1화", "2화", "제2부 그리고…\n\n3화", "4화"]);
    assert_chapters(
        &text,
        &["1화", "2화", "제2부 그리고…", "3화", "4화"],
        "바로 아래에 장이 있는 부",
    );
    let titles = ["1화", "2화", "3화", "제2부 그리고…", "제3부 봄"];
    assert_chapters(&book(&titles), &titles, "다음 부가 바로 이어지는 부");
}

#[test]
fn bare_part_title_may_be_written_again() {
    let titles = ["1화", "2화", "3화", "제2부", "4화", "제2부", "5화"];
    assert_chapters(&book(&titles), &titles, "번호만 있는 제2부가 두 번");
}

#[test]
fn part_title_written_twice_in_a_row_leaves_one() {
    let text = book(&[
        "1화",
        "2화",
        "3화",
        "제2부 겨울",
        "제2부 겨울",
        "4화",
        "제3부 봄",
        "5화",
    ]);
    assert_chapters(
        &text,
        &["1화", "2화", "3화", "제2부 겨울", "4화", "제3부 봄", "5화"],
        "표지와 본문에 같은 부 제목이 있는 글",
    );
}

#[test]
fn notices_about_a_later_part_are_not_parts() {
    for notice in ["2부 완결", "2부 후기", "제2부 축하 공연"] {
        let text = book(&["1화", "2화", "3화", "제2부", "4화", "5화", notice, "6화"]);
        assert_chapters(
            &text,
            &["1화", "2화", "3화", "제2부", "4화", "5화", "6화"],
            notice,
        );
    }
}

#[test]
fn short_lines_that_only_look_like_a_later_part_are_dropped() {
    let real = ["1화", "2화", "3화", "4화", "5화"];
    for line in ["제2부 순서를 맡은 사람은", "제2부 순서를", "2권 표지는"] {
        let above = format!("{line}\n\n4화");
        let text = book(&["1화", "2화", "3화", &above, "5화"]);
        assert_chapters(&text, &real, line);
    }
    let text = book(&["1화", "2화", "3화", "2장", "4화", "5화"]);
    assert_chapters(&text, &real, "장을 묶지 않는 단위");
    let text = book(&["1화", "2화", "3화", "2부 1화", "40부 2화", "4화", "5화"]);
    assert_chapters(&text, &real, "부 번호가 다르면 안쪽 번호가 이어져도 메모다");
}

#[test]
fn repeated_part_numbers_are_kept_when_they_name_a_chapter() {
    let titles = ["2부 1화", "2부 2화", "2부 에필로그"];
    assert_chapters(&book(&titles), &titles, "2부만 담은 파일의 에필로그");
    let text = book(&["1화", "2화", "3화", "제2부", "4화", "제2부 겨울\n\n5화"]);
    assert_chapters(
        &text,
        &["1화", "2화", "3화", "제2부", "4화", "제2부 겨울", "5화"],
        "바로 아래에 장이 있는 부",
    );
}

#[test]
fn first_chapter_right_below_a_part_may_begin_late() {
    let text = "11화\n12화\n13화\n14화\n\n".to_owned()
        + &book(&["제3부\n\n11화", "3부 후기", "제4부\n\n12화", "13화", "14화"]);
    let found = chapters(&text.replace("\n\n", "\n"));
    assert!(
        found.contains(&"11화".to_owned()),
        "11화부터 시작하는 책의 첫 화다: {found:?}"
    );
    let memos: [(&[&str], &str); 3] = [
        (
            &["제3부", "90화", "3부 후기", "1화"],
            "부 제목 바로 아래가 아니다",
        ),
        (
            &["제3부", "외전\n\n90화", "1화"],
            "바로 위의 제목이 부가 아니다",
        ),
        (
            &["1화", "2화", "3화", "제2부\n\n90화", "4화"],
            "앞의 화와 번호가 이어지지 않는다",
        ),
    ];
    for (titles, reason) in memos {
        let found = chapters(&book(titles).replace("\n\n", "\n"));
        assert!(!found.contains(&"90화".to_owned()), "{reason}: {found:?}");
    }
}

#[test]
fn titles_of_the_parts_after_a_late_part_are_kept() {
    let part = |unit: &str, number: u32, count: u32| -> Vec<String> {
        (1..=count)
            .map(|inner| format!("{number}{unit}{inner}"))
            .collect()
    };
    let suffixed = |titles: Vec<String>| -> Vec<String> {
        titles.iter().map(|title| title.clone() + "화").collect()
    };
    let words =
        |titles: &[&str]| -> Vec<String> { titles.iter().map(ToString::to_string).collect() };
    let three_parts = [
        numbered("화", 1..=30),
        nested("2부", 1..=20),
        nested("3부", 1..=20),
    ]
    .concat();
    // 뒤의 목록은 develop도 놓치던 2부의 제목이다(docs/formats.md 6.1절의 한계).
    let cases: [(Vec<String>, Vec<String>); 6] = [
        (
            [three_parts.clone(), words(&["3부 에필로그"])].concat(),
            vec![],
        ),
        ([three_parts, part("부 외전 ", 3, 3)].concat(), vec![]),
        (
            [
                numbered("화", 1..=10),
                words(&["제2부"]),
                numbered("화", 1..=10),
                words(&["2부 에필로그", "제3부"]),
                numbered("화", 1..=10),
                words(&["3부 에필로그"]),
            ]
            .concat(),
            vec![],
        ),
        (
            [
                numbered("화", 1..=10),
                part("부 EP.", 2, 8),
                part("부 EP.", 3, 8),
            ]
            .concat(),
            part("부 EP.", 2, 7)[1..].to_vec(),
        ),
        (
            [
                numbered("화", 1..=10),
                suffixed(part("권 | ", 2, 8)),
                suffixed(part("권 | ", 3, 8)),
            ]
            .concat(),
            suffixed(part("권 | ", 2, 7)[1..].to_vec()),
        ),
        (
            [
                words(&["프롤로그"]),
                numbered("장", 1..=10),
                words(&["2권 첫째 날", "2권 둘째 날"]),
                words(&["3권 첫째 날", "3권 둘째 날", "3권 셋째 날"]),
            ]
            .concat(),
            vec![],
        ),
    ];
    for (titles, missed) in cases {
        let titles: Vec<_> = titles.iter().map(String::as_str).collect();
        let expected: Vec<_> = titles
            .iter()
            .copied()
            .filter(|title| !missed.iter().any(|one| one == title))
            .collect();
        let text = book(&titles);
        assert_chapters(&text, &expected, titles[titles.len() - 1]);
    }
}

#[test]
fn titles_after_a_late_part_are_kept_once_its_number_is_followed() {
    let titles = [
        numbered("화", 1..=30),
        nested("2부", 1..=20),
        vec!["2부 에필로그".to_owned(), "2부 외전 1".to_owned()],
    ]
    .concat();
    let titles: Vec<_> = titles.iter().map(String::as_str).collect();
    assert_chapters(&book(&titles), &titles, "마지막 부의 에필로그와 외전");
    // 본문의 메모 `1화` 뒤에서는 `2부`의 번호가 이어진다.
    let titles = [
        "1화",
        "2화",
        "3화",
        "2부 봄",
        "1화",
        "2부 여름",
        "2부 가을",
        "2부 겨울",
        "3부 봄",
    ];
    assert_chapters(&book(&titles), &titles, "순서대로 받은 2부 여름의 다음");
}

#[test]
fn side_stories_of_a_late_part_are_kept_after_contents() {
    let part = |unit: &str| -> Vec<String> { (1..=3).map(|n| format!("2{unit} {n}")).collect() };
    let chapters = |numbers: std::ops::RangeInclusive<u32>| -> Vec<String> {
        numbers.map(|number| format!("{number}화")).collect()
    };
    for last in [
        part("부 외전"),
        [vec!["2부 에필로그".to_owned()], part("부 외전")].concat(),
    ] {
        let titles = [
            chapters(1..=10),
            vec!["제2부".to_owned()],
            chapters(11..=20),
            last,
        ]
        .concat();
        let titles: Vec<_> = titles.iter().map(String::as_str).collect();
        assert_chapters(&book(&titles), &titles, "목차 없음");
        let text = format!("목차\n{}\n\n{}", titles.join("\n"), book(&titles));
        assert_chapters(&text, &titles, "목차 있음");
    }
}
