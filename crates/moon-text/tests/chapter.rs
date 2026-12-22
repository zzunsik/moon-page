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
