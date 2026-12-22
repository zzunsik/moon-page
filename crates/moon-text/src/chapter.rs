//! 장 감지 규칙과 글자 수 나누기.
//!
//! 규칙과 걸러내기의 근거는 `docs/formats.md` 6장에 있다.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use regex::Regex;

use crate::paragraph::{Boundaries, Form, is_blank};

/// 장 규칙의 판 번호. 규칙, 걸러내기, 나누는 기준을 바꾸면 올린다.
/// 저장해 둔 장 색인은 이 번호가 다르면 다시 만든다(docs/architecture.md 6장).
pub const RULES_VERSION: u32 = 1;

/// 이보다 긴 줄은 제목으로 보지 않는다(글자 수, 앞뒤 빈칸 제외).
const MAX_HEADING_CHARS: usize = 40;
/// 사이에 다른 글이 있어도 제목 사이가 이 줄 수 이하면 목차일 수 있다.
const CONTENTS_GAP: usize = 2;
/// 번호가 이만큼 이어지면 본문 없는 제목 묶음을 통째로 목차로 본다.
const CONTENTS_NUMBERS: usize = 3;
/// 다음 장 번호가 앞 장보다 이만큼까지 커도 순서대로라고 본다.
const NEXT_NUMBER: u32 = 2;
/// 앞뒤가 빈 줄인 제목은 이만큼 건너뛰어도 받는다. 사이의 장은 규칙이 놓친 것으로 본다.
const MISSED_NUMBERS: u32 = 10;
/// 장이 거의 없을 때 나누는 글자 수.
const PART_CHARS: usize = 10_000;
/// 장 하나가 이보다 길고 책의 절반을 넘으면 장을 거의 못 잡은 것으로 본다.
const LONG_CHAPTER_CHARS: usize = 50_000;

/// 제목을 잡은 규칙.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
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
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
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
            r"^(?<word>프롤로그|에필로그|외전|번외|후기|작가의\s?말|서장|종장|막간|Prologue|Epilogue)(?:$|[\s.:·\-0-9(\[])",
        ),
    ]
    .map(|(rule, pattern)| (rule, Regex::new(pattern).expect("내장 규칙은 올바른 정규식이다")))
});

/// 본문 문장처럼 끝나는 줄: `…다.`, `…요.`, `…까?`
static SENTENCE_END: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"[다요죠까][.?]+["'”’)]*$"#).expect("내장 규칙은 올바른 정규식이다")
});

/// 번호 뒤에 끝 표시만 남은 줄: `1화 끝`, `2권 - 完`, `외전 3화 마침`
static CLOSING: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^(?:\s*\(?[0-9]+\)?\s*[화장편회부권막]?)?[\s.:·\-–—~*]*(?:끝|완|完|마침)[\s.!~…\-–—*]*$",
    )
    .expect("내장 규칙은 올바른 정규식이다")
});

/// 끝말이 붙은 제목: `1화 등대 끝`, `150화 (완)`. 마지막 화의 제목일 수도 있다.
static CLOSING_TAIL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^(?<head>.+?)(?:[\s.:·\-–—~*]+[(\[]?|[(\[])\s*(?:끝|완|完|마침)\s*[)\]]?[\s.!~…\-–—*]*$",
    )
    .expect("내장 규칙은 올바른 정규식이다")
});

/// 줄 하나가 장 제목 모양인지 본다. `1화 끝` 같은 끝 표시는 제목이 아니다. 앞뒤 줄을 보는 걸러내기는 [`TocBuilder`]가 한다.
///
/// ```
/// use moon_text::chapter::heading;
///
/// assert_eq!(heading("제12화 첫눈").and_then(|found| found.number), Some(12));
/// assert_eq!(heading("12화가 가장 좋았다."), None);
/// ```
#[must_use]
pub fn heading(line: &str) -> Option<Heading> {
    labelled(line).map(|(heading, _)| heading)
}

/// 제목과, 번호나 이름 뒤에 남은 글(부제)을 돌려준다.
fn labelled(line: &str) -> Option<(Heading, String)> {
    let line = line.trim();
    if line.is_empty() || line.chars().nth(MAX_HEADING_CHARS).is_some() {
        return None;
    }
    let line = halfwidth_line(line);
    let (rule, captures) = RULES
        .iter()
        .find_map(|(rule, pattern)| Some((*rule, pattern.captures(&line)?)))?;
    let label = ["unit", "number", "word"]
        .iter()
        .filter(|_| rule != Rule::Bracket)
        .find_map(|name| captures.name(name))
        .or_else(|| captures.get(0))?;
    let rest = &line[label.end()..];
    if SENTENCE_END.is_match(&line) || CLOSING.is_match(rest) {
        return None;
    }
    let heading = Heading {
        rule,
        number: captures
            .name("number")
            .and_then(|number| number.as_str().parse().ok()),
        unit: captures
            .name("unit")
            .and_then(|unit| unit.as_str().chars().next()),
    };
    Some((heading, rest.trim().to_owned()))
}

fn halfwidth_line(line: &str) -> String {
    line.chars().map(halfwidth).collect()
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
    form: Form,
    boundaries: Boundaries,
    candidates: Vec<Candidate>,
    /// 마지막 제목 뒤에 빈 줄이 아닌 줄이 있었다.
    text_since_heading: bool,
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
    /// 사이에 본문 없이 바로 이어지는 다음 제목의 줄.
    next_line: Option<usize>,
}

impl TocBuilder {
    /// `form`은 문단 경계를 찾는 데 쓴다. 글자 수로 나눌 때와, 하드 랩에서 문단 중간 줄을
    /// 제목으로 잡지 않을 때 필요하다.
    #[must_use]
    pub fn new(form: Form) -> Self {
        Self {
            form,
            boundaries: Boundaries::new(form),
            candidates: Vec::new(),
            text_since_heading: false,
            parts: Parts::default(),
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
        let starts = self.boundaries.starts(line);
        let may_be_heading = starts || !matches!(self.form, Form::HardWrap(_));
        if let Some(heading) = heading(line).filter(|_| may_be_heading) {
            if let Some(last) = self.candidates.last_mut()
                && !self.text_since_heading
            {
                last.next_line = Some(self.line);
            }
            self.text_since_heading = false;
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
                next_line: None,
            });
        } else if !blank {
            self.text_since_heading = true;
        }
        if starts {
            self.parts.push_paragraph(Start {
                offset,
                chars: self.chars,
            });
        }
        self.chars += line.chars().count();
        self.line += 1;
        self.previous_blank = blank;
    }

    /// 목차를 만든다. 장이 거의 없으면 글자 수로 나눈 부분을 돌려준다.
    #[must_use]
    pub fn finish(self) -> Toc {
        let candidates = without_closings(self.candidates);
        // 본문이 없는 묶음보다, 사이에 모르는 줄이 낀 묶음을 먼저 본다.
        // 뒤집으면 그 줄에서 끊긴 앞뒤의 제목이 진짜 장으로 남는다.
        let candidates = without_contents(candidates, Spacing::Near);
        let candidates = without_contents(candidates, Spacing::Adjacent);
        let chapters = in_order(candidates);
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

/// 같은 단위의 제목. 번호는 단위마다 따로 센다.
type Series = (Rule, Option<char>);

/// 앞에 나온 장의 끝 표시(`1화 등대 끝`, `2화 (完)`)를 뺀다.
/// 앞에 그 장이 없으면 마지막 화의 제목(`150화 (완)`)이므로 남긴다.
fn without_closings(candidates: Vec<Candidate>) -> Vec<Candidate> {
    let mut latest: HashMap<Series, String> = HashMap::new();
    let mut kept = Vec::new();
    for candidate in candidates {
        let series = candidate.heading.series();
        let title = halfwidth_line(&candidate.entry.title);
        let closes = latest
            .get(&series)
            .is_some_and(|opened| is_closing(&title, opened));
        if !closes {
            latest.insert(series, title);
            kept.push(candidate);
        }
    }
    kept
}

fn is_closing(title: &str, opened: &str) -> bool {
    let Some(head) = CLOSING_TAIL
        .captures(title)
        .and_then(|captures| captures.name("head"))
    else {
        return false;
    };
    let head = head.as_str();
    let same_number = || {
        let ((closed, rest), (open, subtitle)) = (labelled(head)?, labelled(opened)?);
        Some(open.number.is_some() && closed == open && (rest.is_empty() || rest == subtitle))
    };
    head == opened || same_number().unwrap_or(false)
}

/// 목차의 제목들이 떨어져 있는 모양.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Spacing {
    /// 사이에 빈 줄만 있다.
    Adjacent,
    /// 사이에 다른 글이 한 줄까지 있다. 본문이 한 줄인 화가 이어진 것과 모양이 같아서,
    /// 묶음 뒤에서 번호가 처음부터 다시 시작할 때만 목차로 본다.
    Near,
}

/// 목차를 뺀다. 제목이 이어진 묶음에 같은 단위의 번호가 둘 이상이면 목차다.
/// `제1부` 바로 아래의 `1화`처럼 단위가 다른 제목이 이어진 것은 남긴다.
/// 목차 바로 뒤에서 본문을 여는 제목도 남긴다.
fn without_contents(candidates: Vec<Candidate>, spacing: Spacing) -> Vec<Candidate> {
    let outline = Outline::new(&candidates);
    let mut in_contents = vec![false; candidates.len()];
    let mut start = 0;
    while start < candidates.len() {
        let group = outline.group(start, spacing);
        match outline.judge(&group, spacing) {
            Judgement::Body => {}
            Judgement::Contents { body } => in_contents[start..body].fill(true),
            Judgement::Leftovers => {
                for index in start..group.end {
                    in_contents[index] = group
                        .run(&candidates[index])
                        .is_some_and(|run| run.count > 1 && run.last_index != index);
                }
            }
        }
        start = group.end;
    }
    let mut in_contents = in_contents.into_iter();
    let mut candidates = candidates;
    candidates.retain(|_| !in_contents.next().unwrap_or(false));
    candidates
}

/// 제목 전체를 놓고 묶음을 나누고 목차를 가려낸다.
struct Outline<'a> {
    candidates: &'a [Candidate],
    /// 같은 제목이 마지막으로 나오는 자리.
    last_seen: HashMap<Key<'a>, usize>,
    /// 같은 단위의 다음 번호.
    next_number: Vec<Option<u32>>,
}

/// 같은 제목인지 볼 때 쓰는 값. 번호가 있으면 부제는 보지 않는다.
type Key<'a> = (Heading, &'a str);

struct Group {
    start: usize,
    end: usize,
    /// 묶음에 있던 제목이 다시 나와서 끝났다. 앞은 목차고 뒤는 본문이다.
    repeats: bool,
    series: HashMap<Series, Run>,
}

enum Judgement {
    /// 모두 본문의 제목이다.
    Body,
    /// `body` 앞은 목차고 거기서부터 본문의 제목이다.
    Contents { body: usize },
    /// 번호 둘이 붙어 있지만 목차라는 증거가 없다. 규칙이 모르는 끝 표시(`1화 종료`)나
    /// 본문이 빈 화이므로, 단위마다 마지막 제목만 남긴다.
    Leftovers,
}

/// 묶음 안에서 한 단위의 번호들.
struct Run {
    first: u32,
    last: u32,
    last_index: usize,
    /// 서로 다른 번호의 수.
    count: usize,
}

impl<'a> Outline<'a> {
    fn new(candidates: &'a [Candidate]) -> Self {
        let mut upcoming: HashMap<Series, u32> = HashMap::new();
        let mut next_number = vec![None; candidates.len()];
        for (candidate, next) in candidates.iter().zip(&mut next_number).rev() {
            let series = candidate.heading.series();
            *next = upcoming.get(&series).copied();
            if let Some(number) = candidate.heading.number {
                upcoming.insert(series, number);
            }
        }
        Self {
            candidates,
            last_seen: (0..)
                .zip(candidates)
                .map(|(index, one)| (one.key(), index))
                .collect(),
            next_number,
        }
    }

    /// `start`에서 시작하는 묶음. 이어지지 않거나, 앞의 제목이 다시 나오거나,
    /// 번호가 작아지는 데서 끝난다.
    fn group(&self, start: usize, spacing: Spacing) -> Group {
        let mut group = Group {
            start,
            end: start,
            repeats: false,
            series: HashMap::new(),
        };
        let mut seen = HashSet::new();
        for (index, one) in self.candidates.iter().enumerate().skip(start) {
            if let Some(before) = index.checked_sub(1).filter(|&before| before >= start) {
                let before = &self.candidates[before];
                let linked = match spacing {
                    Spacing::Adjacent => before.next_line == Some(one.line),
                    Spacing::Near => one.line - before.line <= CONTENTS_GAP,
                };
                // `1화 (1)`, `1화 (2)`처럼 잇달아 같은 번호는 한 화를 나눈 것이다.
                group.repeats = linked && one.key() != before.key() && seen.contains(&one.key());
                let run = group.run(one);
                let falls = run.is_some_and(|run| one.heading.number < Some(run.last));
                if !linked || group.repeats || falls {
                    break;
                }
            }
            seen.insert(one.key());
            group.end = index + 1;
            if let Some(number) = one.heading.number {
                let run = group.series.entry(one.heading.series()).or_insert(Run {
                    first: number,
                    last: number,
                    last_index: index,
                    count: 1,
                });
                run.count += usize::from(run.last != number);
                (run.last, run.last_index) = (number, index);
            }
        }
        group
    }

    fn judge(&self, group: &Group, spacing: Spacing) -> Judgement {
        let restarts = |run: &Run| self.next_number[run.last_index] == Some(run.first);
        let certain = |run: &Run| match spacing {
            Spacing::Adjacent => run.count >= CONTENTS_NUMBERS || (run.count > 1 && restarts(run)),
            Spacing::Near => run.count >= CONTENTS_NUMBERS && restarts(run),
        };
        let adjacent = spacing == Spacing::Adjacent;
        if !(group.series.values().any(certain) || (adjacent && group.repeats)) {
            return if adjacent && group.series.values().any(|run| run.count > 1) {
                Judgement::Leftovers
            } else {
                Judgement::Body
            };
        }
        let run_of = |index: usize| {
            group
                .run(&self.candidates[index])
                .filter(|run| run.count > 1)
        };
        let recurs = |index: usize| self.last_seen[&self.candidates[index].key()] > index;

        let mut body = group.end;
        if !group.repeats {
            // 마지막 제목 뒤에는 글이 있다. 목차의 끝인지, 그 글의 제목인지 가른다.
            let last = group.end - 1;
            let in_contents = match run_of(last) {
                Some(run) => certain(run),
                None => recurs(last) && !self.candidates[last].opens_book(),
            };
            if in_contents {
                return Judgement::Contents { body };
            }
            body = last;
        }
        // `제1부` 아래 `1화`처럼 본문을 여는 제목이 겹쳐 있을 수 있다.
        while body > group.start {
            let before = body - 1;
            let one = &self.candidates[before];
            let opens = if one.heading.number.is_some() {
                run_of(before).is_none()
            } else {
                one.opens_book()
            };
            if !opens || recurs(before) {
                break;
            }
            body = before;
        }
        Judgement::Contents { body }
    }
}

impl Group {
    fn run(&self, one: &Candidate) -> Option<&Run> {
        one.heading
            .number
            .and_then(|_| self.series.get(&one.heading.series()))
    }
}

impl Candidate {
    fn key(&self) -> Key<'_> {
        let name = match self.heading.number {
            Some(_) => "",
            None => self.entry.title.as_str(),
        };
        (self.heading, name)
    }

    fn opens_book(&self) -> bool {
        ["작가의", "프롤로그", "서장", "Prologue"]
            .iter()
            .any(|title| self.entry.title.starts_with(title))
    }
}

impl Heading {
    fn series(&self) -> Series {
        (self.rule, self.unit)
    }

    fn same_series(&self, other: &Self) -> bool {
        self.series() == other.series()
    }

    /// 같은 단위의 `next`까지 번호가 얼마나 늘었는지.
    fn step_to(&self, next: &Self) -> Option<u32> {
        let step = next.number?.checked_sub(self.number?)?;
        self.same_series(next).then_some(step)
    }
}

/// 번호 순서에서 벗어난 제목을 뺀다. 한 번 놓친 뒤의 장까지 잃지 않도록,
/// 다음 번호가 이어지거나 따로 떨어진 줄이면 받는다. 한 화씩 빠진 파일(`14, 16, 18`)은
/// 번호 셋이 이어질 때만 받는다. 둘이면 본문의 메모와 가를 수 없다.
fn in_order(candidates: Vec<Candidate>) -> Vec<Candidate> {
    let numbered: Vec<Heading> = candidates
        .iter()
        .map(|one| one.heading)
        .filter(|heading| heading.number.is_some())
        .collect();
    let mut rest = numbered.as_slice();
    // 단위마다 마지막으로 받은 제목. 방금 받은 것이 맨 뒤에 있다.
    let mut latest: Vec<Heading> = Vec::new();
    let mut kept = Vec::new();
    for candidate in candidates {
        let heading = candidate.heading;
        let Some(number) = heading.number else {
            kept.push(candidate);
            continue;
        };
        rest = rest.get(1..).unwrap_or_default();
        let last = latest.last();
        let last_in_series = latest.iter().find(|one| one.same_series(&heading));
        let advance = |from: Option<&Heading>| {
            from.and_then(|one| one.number)
                .and_then(|from| number.checked_sub(from))
        };
        let follows = |from| advance(from).is_some_and(|step| step <= NEXT_NUMBER);
        let skips = |from: &Heading, to: &Heading| {
            from.step_to(to)
                .is_some_and(|step| (1..=NEXT_NUMBER).contains(&step))
        };
        let supported = match rest {
            [next, ..] if heading.step_to(next) == Some(1) => true,
            [next, after, ..] => {
                advance(last).is_some() && skips(&heading, next) && skips(next, after)
            }
            _ => false,
        };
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
#[derive(Debug, Clone, Default)]
struct Parts {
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
    /// 다음 문단의 시작을 넣는다.
    fn push_paragraph(&mut self, here: Start) {
        let chars = here.chars;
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
