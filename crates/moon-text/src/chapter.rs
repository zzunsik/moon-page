//! 장 감지 규칙과 글자 수 나누기.
//!
//! 규칙과 걸러내기의 근거는 `docs/formats.md` 6장에 있다.

use std::sync::LazyLock;

use regex::Regex;

use crate::paragraph::{Boundaries, Form, is_blank};

/// 장 규칙의 판 번호. 규칙, 걸러내기, 나누는 기준을 바꾸면 올린다.
/// 저장해 둔 장 색인은 이 번호가 다르면 다시 만든다(docs/architecture.md 6장).
pub const RULES_VERSION: u32 = 1;

/// 이보다 긴 줄은 제목으로 보지 않는다(글자 수, 앞뒤 빈칸 제외).
const MAX_HEADING_CHARS: usize = 40;
/// 제목 사이가 이 줄 수 이하면 이어진 것으로 본다. 목차를 찾는 데 쓴다.
const CONTENTS_GAP: usize = 2;
/// 다음 장 번호가 앞 장보다 이만큼까지 커도 순서대로라고 본다.
const NEXT_NUMBER: u32 = 2;
/// 앞뒤가 빈 줄인 제목은 이만큼 건너뛰어도 받는다. 사이의 장은 규칙이 놓친 것으로 본다.
const MISSED_NUMBERS: u32 = 10;
/// 장이 거의 없을 때 나누는 글자 수.
const PART_CHARS: usize = 10_000;
/// 장 하나가 이보다 길고 책의 절반을 넘으면 장을 거의 못 잡은 것으로 본다.
const LONG_CHAPTER_CHARS: usize = 50_000;

/// 제목을 잡은 규칙.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rule {
    /// `제1화`, `12장 바람의 끝`
    NumberUnit,
    /// `[3화]`, `【제5화】`
    Bracket,
    /// `EP.3`
    Episode,
    /// `Chapter 4`
    Chapter,
    /// `프롤로그`, `외전`
    Special,
}

/// 줄 하나를 제목으로 읽은 결과.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Heading {
    pub rule: Rule,
    /// 장 번호. `Special`에는 없다.
    pub number: Option<u32>,
    /// 번호 뒤의 단위(`화`, `장`, `부` …).
    pub unit: Option<char>,
}

/// 목차가 장인지, 글자 수로 나눈 부분인지.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TocKind {
    Chapters,
    Parts,
}

/// 목차 한 줄.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    /// 시작하는 줄의 줄머리. [`TocBuilder::push_line`]에 넣은 값 그대로다.
    pub offset: u64,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Toc {
    pub kind: TocKind,
    pub entries: Vec<Entry>,
}

// regex 크레이트에는 look-around가 없다. 단위 뒤의 경계는 글자를 소비하는 그룹으로 쓴다.
static RULES: LazyLock<[(Rule, Regex); 5]> = LazyLock::new(|| {
    [
        (
            Rule::NumberUnit,
            r"^(?:제\s*)?(?<number>[0-9]{1,5})\s*(?<unit>[화장편회부권막])(?:$|[\s.:·\-–—()\[\]】>》〉])",
        ),
        (
            Rule::Bracket,
            r"^[\[【〈<《(]\s*(?:제\s*)?(?<number>[0-9]{1,5})\s*(?<unit>[화장편회부권막])?\s*[\]】〉>》)]",
        ),
        (
            Rule::Episode,
            r"^(?:EP|Ep|ep|Episode|EPISODE)\s*\.?\s*(?<number>[0-9]{1,5})(?:$|[\s.:\-)\]])",
        ),
        (
            Rule::Chapter,
            r"^(?:Chapter|CHAPTER|chapter|Ch\.|CH\.)\s*(?<number>[0-9]{1,5})(?:$|[\s.:\-)\]])",
        ),
        (
            Rule::Special,
            r"^(?:프롤로그|에필로그|외전|번외|후기|작가의\s?말|서장|종장|막간|Prologue|Epilogue)(?:$|[\s.:·\-0-9(\[])",
        ),
    ]
    .map(|(rule, pattern)| (rule, Regex::new(pattern).expect("내장 규칙은 올바른 정규식이다")))
});

/// 본문 문장처럼 끝나는 줄: `…다.`, `…요.`, `…까?`
static SENTENCE_END: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"[다요죠까][.?]+["'”’)]*$"#).expect("내장 규칙은 올바른 정규식이다")
});

/// 줄 하나가 장 제목 모양인지 본다. 앞뒤 줄을 보는 걸러내기는 [`TocBuilder`]가 한다.
///
/// ```
/// use moon_text::chapter::heading;
///
/// assert_eq!(heading("제12화 첫눈").and_then(|found| found.number), Some(12));
/// assert_eq!(heading("12화가 가장 좋았다."), None);
/// ```
#[must_use]
pub fn heading(line: &str) -> Option<Heading> {
    let line = line.trim();
    if line.is_empty() || line.chars().nth(MAX_HEADING_CHARS).is_some() {
        return None;
    }
    let line: String = line.chars().map(halfwidth).collect();
    let (rule, captures) = RULES
        .iter()
        .find_map(|(rule, pattern)| Some((*rule, pattern.captures(&line)?)))?;
    if SENTENCE_END.is_match(&line) {
        return None;
    }
    Some(Heading {
        rule,
        number: captures
            .name("number")
            .and_then(|number| number.as_str().parse().ok()),
        unit: captures
            .name("unit")
            .and_then(|unit| unit.as_str().chars().next()),
    })
}

/// 전각 ASCII(`３`, `［`)를 반각으로 바꾼다.
fn halfwidth(c: char) -> char {
    match c {
        '\u{ff01}'..='\u{ff5e}' => char::from_u32(c as u32 - 0xfee0).unwrap_or(c),
        _ => c,
    }
}

/// 줄을 차례로 받아 목차를 만든다. 본문은 들고 있지 않는다.
#[derive(Debug, Clone)]
pub struct TocBuilder {
    candidates: Vec<Candidate>,
    parts: Parts,
    line: usize,
    /// 지금까지 넣은 글자 수. 줄바꿈은 세지 않는다.
    chars: usize,
    previous_blank: bool,
}

#[derive(Debug, Clone)]
struct Candidate {
    entry: Entry,
    heading: Heading,
    line: usize,
    /// 이 줄 앞까지의 글자 수.
    chars: usize,
    blank_before: bool,
    blank_after: bool,
}

impl TocBuilder {
    /// `form`은 글자 수로 나눌 때 문단 경계를 찾는 데 쓴다.
    #[must_use]
    pub fn new(form: Form) -> Self {
        Self {
            candidates: Vec::new(),
            parts: Parts::new(form),
            line: 0,
            chars: 0,
            previous_blank: true,
        }
    }

    /// 다음 줄을 넣는다. `offset`은 줄머리의 위치이고 그대로 목차에 담긴다.
    pub fn push_line(&mut self, offset: u64, line: &str) {
        let blank = is_blank(line);
        if let Some(last) = self.candidates.last_mut()
            && last.line + 1 == self.line
        {
            last.blank_after = blank;
        }
        if let Some(heading) = heading(line) {
            self.candidates.push(Candidate {
                entry: Entry {
                    offset,
                    title: line.trim().to_owned(),
                },
                heading,
                line: self.line,
                chars: self.chars,
                blank_before: self.previous_blank,
                blank_after: true,
            });
        }
        self.parts.push_line(offset, line, self.chars);
        self.chars += line.chars().count();
        self.line += 1;
        self.previous_blank = blank;
    }

    /// 목차를 만든다. 장이 거의 없으면 글자 수로 나눈 부분을 돌려준다.
    #[must_use]
    pub fn finish(self) -> Toc {
        let chapters = in_order(without_contents(self.candidates));
        if finds_too_little(&chapters, self.chars) {
            Toc {
                kind: TocKind::Parts,
                entries: self.parts.finish(self.chars),
            }
        } else {
            Toc {
                kind: TocKind::Chapters,
                entries: chapters.into_iter().map(|one| one.entry).collect(),
            }
        }
    }
}

/// 본문 앞 목차를 뺀다. 제목이 이어진 묶음에 같은 단위의 번호가 둘 이상이면 목차다.
/// `제1부` 바로 아래의 `1화`처럼 단위가 다른 제목이 이어진 것은 남긴다.
fn without_contents(candidates: Vec<Candidate>) -> Vec<Candidate> {
    let mut groups: Vec<Vec<Candidate>> = Vec::new();
    for candidate in candidates {
        match groups.last_mut() {
            Some(group) if continues(group, &candidate) => group.push(candidate),
            _ => groups.push(vec![candidate]),
        }
    }
    groups.retain(|group| {
        !group.iter().enumerate().any(|(index, one)| {
            one.heading.number.is_some()
                && group[..index]
                    .iter()
                    .any(|before| before.heading.same_series(&one.heading))
        })
    });
    groups.into_iter().flatten().collect()
}

/// `next`가 묶음에 이어지는지 본다. 묶음의 첫 제목이 다시 나오거나 책을 여는 제목이
/// 나오면 앞의 목차가 끝나고 본문이 시작한 것이다.
fn continues(group: &[Candidate], next: &Candidate) -> bool {
    let (Some(first), Some(last)) = (group.first(), group.last()) else {
        return false;
    };
    let repeats_first = first.heading == next.heading
        && (first.heading.number.is_some() || first.entry.title == next.entry.title);
    let opens_book = ["프롤로그", "서장", "Prologue"]
        .iter()
        .any(|title| next.entry.title.starts_with(title));
    next.line - last.line <= CONTENTS_GAP && !repeats_first && !opens_book
}

impl Heading {
    fn same_series(&self, other: &Self) -> bool {
        (self.rule, self.unit) == (other.rule, other.unit)
    }
}

/// 번호 순서에서 벗어난 제목을 뺀다. 한 번 놓친 뒤의 장까지 잃지 않도록,
/// 다음 번호가 이어지거나 따로 떨어진 줄이면 받는다.
fn in_order(candidates: Vec<Candidate>) -> Vec<Candidate> {
    let numbered: Vec<Heading> = candidates
        .iter()
        .map(|one| one.heading)
        .filter(|heading| heading.number.is_some())
        .collect();
    let mut upcoming = numbered.iter().skip(1);
    // 단위마다 마지막으로 받은 제목. 방금 받은 것이 맨 뒤에 있다.
    let mut latest: Vec<Heading> = Vec::new();
    let mut kept = Vec::new();
    for candidate in candidates {
        let heading = candidate.heading;
        let Some(number) = heading.number else {
            kept.push(candidate);
            continue;
        };
        let next = upcoming.next();
        let last = latest.last();
        let last_in_series = latest.iter().find(|one| one.same_series(&heading));
        let advance = |from: Option<&Heading>| {
            from.and_then(|one| one.number)
                .and_then(|from| number.checked_sub(from))
        };
        let follows = |from| advance(from).is_some_and(|step| step <= NEXT_NUMBER);
        let supported = next.is_some_and(|next| {
            next.same_series(&heading)
                && next.number.and_then(|next| next.checked_sub(number)) == Some(1)
        });
        let stands_alone = candidate.blank_before
            && candidate.blank_after
            && advance(last).is_some_and(|step| step <= MISSED_NUMBERS);
        if number == 1
            || last.is_none()
            || follows(last)
            || follows(last_in_series)
            || supported
            || stands_alone
        {
            latest.retain(|one| !one.same_series(&heading));
            latest.push(heading);
            kept.push(candidate);
        }
    }
    kept
}

/// 장이 없거나, 장 하나(첫 장 앞의 글 포함)가 길고 책의 절반을 넘는지 본다.
fn finds_too_little(chapters: &[Candidate], total: usize) -> bool {
    let starts = chapters.iter().map(|one| one.chars);
    let ends = starts.clone().chain([total]);
    let longest = [0].into_iter().chain(starts).zip(ends);
    let longest = longest.map(|(start, end)| end - start).max().unwrap_or(0);
    chapters.is_empty() || (longest > LONG_CHAPTER_CHARS && longest * 2 > total)
}

/// 글자 수 근처의 문단 경계에서 나눈다.
#[derive(Debug, Clone)]
struct Parts {
    boundaries: Boundaries,
    /// 나눈 부분의 시작.
    starts: Vec<Start>,
    /// 마지막으로 본 문단의 시작.
    paragraph: Option<Start>,
}

#[derive(Debug, Clone, Copy)]
struct Start {
    offset: u64,
    chars: usize,
}

impl Parts {
    fn new(form: Form) -> Self {
        Self {
            boundaries: Boundaries::new(form),
            starts: Vec::new(),
            paragraph: None,
        }
    }

    fn push_line(&mut self, offset: u64, line: &str, chars: usize) {
        if !self.boundaries.starts(line) {
            return;
        }
        let here = Start { offset, chars };
        let Some(part) = self.starts.last().copied() else {
            self.starts.push(here);
            self.paragraph = Some(here);
            return;
        };
        // 목표를 막 넘었다. 앞 문단과 이 문단의 시작 가운데 목표에 가까운 쪽에서 나눈다.
        let target = part.chars + PART_CHARS;
        if chars >= target {
            let nearer = self.paragraph.filter(|before| {
                before.chars > part.chars && target - before.chars < chars - target
            });
            self.starts.push(nearer.unwrap_or(here));
            // 이 문단이 아주 길면 그 뒤에서도 나눈다.
            if nearer.is_some_and(|start| chars - start.chars >= PART_CHARS) {
                self.starts.push(here);
            }
        }
        self.paragraph = Some(here);
    }

    fn finish(mut self, total: usize) -> Vec<Entry> {
        // 끝에 남은 짧은 부분은 앞 부분에 붙인다.
        if self.starts.len() > 1
            && self
                .starts
                .last()
                .is_some_and(|last| total - last.chars < PART_CHARS / 2)
        {
            self.starts.pop();
        }
        (1..)
            .zip(self.starts)
            .map(|(number, start)| Entry {
                offset: start.offset,
                title: format!("{number}부분"),
            })
            .collect()
    }
}
