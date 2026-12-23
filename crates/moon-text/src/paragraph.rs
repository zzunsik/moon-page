//! 줄바꿈 통일, 문단 형태 판정, 하드 랩 풀기.
//!
//! 규칙과 측정값은 `docs/formats.md` 5장에 있다.

use crate::chapter::heading;

/// 문단 형태를 판정할 때 보는 줄 수. 파일 앞부분만 본다.
const SAMPLE_LINES: usize = 2_000;
/// 폭에서 이만큼 짧은 줄까지 "폭 근처"로 본다.
const NEAR_WIDTH: usize = 3;
/// 구분선으로 볼 때, 앞 문장이 끝나지 않았어도 받는 부호의 수.
const CLEAR_DIVIDER: usize = 3;
/// 폭 근처인 줄이 이만큼 있어야 전각 들여쓰기까지 세어 끊은 파일인지 본다.
const ENOUGH_LINES: usize = 100;
/// 이보다 좁으면 하드 랩으로 보지 않는다. 짧은 줄로만 된 시를 잇지 않으려는 것이다.
const MIN_WRAP_WIDTH: usize = 20;

/// 줄 하나. 줄바꿈은 들어 있지 않다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Line<'a> {
    /// 줄머리가 원래 글에서 있는 바이트 위치.
    pub start: usize,
    pub text: &'a str,
}

/// 하드 랩 파일이 줄을 끊은 방식. 이을 때 빈칸을 넣을지가 달라진다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wrap {
    /// 글자 수로 끊었다. 낱말 중간에서도 끊긴다.
    Chars { width: usize },
    /// 낱말 사이에서 끊었다. 끊은 자리의 빈칸은 파일에 없다.
    Words { width: usize },
}

/// 문단 형태.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Form {
    HardWrap(Wrap),
    BlankLine,
    Indent,
    LinePerParagraph,
}

/// 문단 형태를 정하는 데 쓰는 신호. 비율은 0~1이다.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Signals {
    /// 전체 줄 가운데 빈 줄.
    pub blank: f64,
    /// 빈 줄이 아닌 줄 가운데 들여쓴 줄.
    pub indented: f64,
    /// 빈 줄이 아닌 줄 가운데 길이가 폭 근처인 줄. 줄이 하나뿐이면 폭을 알 수 없어 0이다.
    pub near_width: f64,
    /// 폭 근처인 줄 가운데 문장부호 없이 끝난 줄. 문단의 마지막 줄은 하드 랩에서도
    /// 문장부호로 끝나므로, 문단이 짧은 파일을 놓치지 않게 폭 근처만 센다.
    pub mid_sentence: f64,
    /// 줄 길이의 90분위(글자 수). 줄머리의 전각 공백은 빼고 센다.
    pub width: usize,
    /// 폭 근처에서 가장 흔한 줄 길이. 글자 수로 끊은 파일의 폭이다.
    /// 끊은 뒤에 빈칸으로 들여쓴 줄은 이보다 길 수 있어 90분위와 따로 잰다.
    pub common_length: usize,
    /// 폭 근처인 줄 가운데 길이가 `common_length`인 줄. 전각 들여쓰기까지 세어 끊은 파일이면
    /// `common_length`와 함께 들여쓰기를 넣고 잰다.
    pub at_common_length: f64,
}

/// 문단 하나. 하드 랩을 풀었고 줄바꿈은 LF뿐이다.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Paragraph {
    pub text: String,
    /// 문단을 이룬 줄 조각. 문단 안 위치를 원래 글의 위치로 되돌릴 때 쓴다.
    pub pieces: Vec<Piece>,
}

/// `text[at..]`가 원래 글의 `source`에서 왔다는 표시. 바이트 단위다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Piece {
    pub at: usize,
    pub source: usize,
}

/// CRLF, CR, LF에서 줄을 나눈다. 마지막 줄바꿈 뒤에 빈 줄을 더하지 않는다.
pub fn lines(text: &str) -> impl Iterator<Item = Line<'_>> {
    let mut start = 0;
    std::iter::from_fn(move || {
        let rest = text.get(start..).filter(|rest| !rest.is_empty())?;
        let end = memchr::memchr2(b'\r', b'\n', rest.as_bytes()).unwrap_or(rest.len());
        let line = Line {
            start,
            text: &rest[..end],
        };
        let newline = if rest[end..].starts_with("\r\n") {
            2
        } else {
            1
        };
        start += end + newline;
        Some(line)
    })
}

/// 앞 2,000줄에서 문단 형태를 정할 신호를 잰다.
#[must_use]
pub fn measure(text: &str) -> Signals {
    let sample: Vec<&str> = lines(text)
        .take(SAMPLE_LINES)
        .map(|line| line.text)
        .collect();
    let filled: Vec<&str> = sample
        .iter()
        .copied()
        .filter(|line| !is_blank(line))
        .collect();
    // 끊은 뒤에 더한 전각 들여쓰기가 폭을 흐리지 않게 빼고 잰다.
    let lengths: Vec<usize> = filled
        .iter()
        .map(|line| line.trim_start_matches('\u{3000}').chars().count())
        .collect();

    let width = widest(&lengths);
    let near: Vec<&str> = filled
        .iter()
        .zip(&lengths)
        .filter(|&(_, &length)| length + NEAR_WIDTH >= width)
        .map(|(&line, _)| line)
        .collect();
    let (mut at_common_length, mut common_length) = most_common_length(&lengths);
    // 들여쓰기까지 세어 끊은 파일은 빼고 재면 문단의 첫 줄만 폭보다 짧다. 넣고 재서 길이가 더 몰리고
    // 끊긴 줄도 그 길이면 그쪽을 쓴다. 줄이 적으면 낱말에서 끊은 파일도 우연히 몰려 보이므로 전처럼
    // 빼고 잰 것만 쓴다.
    if near.len() >= ENOUGH_LINES {
        let whole: Vec<usize> = filled.iter().map(|line| line.chars().count()).collect();
        let (share, length) = most_common_length(&whole);
        if share > at_common_length && is_wrapped_at(&filled, &whole, length) {
            (at_common_length, common_length) = (share, length);
        }
    }
    let mid_sentence = near.iter().filter(|line| !ends_sentence(line)).count();
    let indented = filled.iter().filter(|line| is_indented(line)).count();

    Signals {
        blank: ratio(sample.len() - filled.len(), sample.len()),
        indented: ratio(indented, filled.len()),
        near_width: if filled.len() > 1 {
            ratio(near.len(), filled.len())
        } else {
            0.0
        },
        mid_sentence: ratio(mid_sentence, near.len()),
        width,
        common_length,
        at_common_length,
    }
}

/// 줄 길이의 90분위.
fn widest(lengths: &[usize]) -> usize {
    let mut sorted = lengths.to_vec();
    sorted.sort_unstable();
    sorted.get(sorted.len() * 9 / 10).copied().unwrap_or(0)
}

/// 폭 근처에서 가장 흔한 길이와, 폭 근처인 줄 가운데 그 길이인 줄의 비율. 비율이 앞이다.
fn most_common_length(lengths: &[usize]) -> (f64, usize) {
    let width = widest(lengths);
    let near = lengths
        .iter()
        .filter(|&&length| length + NEAR_WIDTH >= width);
    let (count, length) = (width.saturating_sub(NEAR_WIDTH)..=width)
        .map(|candidate| {
            let same = lengths.iter().filter(|&&length| length == candidate);
            (same.count(), candidate)
        })
        .max()
        .unwrap_or_default();
    (ratio(count, near.count()), length)
}

/// 전각 들여쓰기까지 세어 `width`에서 끊은 파일인지 확인한다. 그런 파일에서는 문장 중간에서 끊긴 줄이
/// 모두 `width`자다. 끊은 뒤에 들여쓴 파일은 들여쓰지 않은 줄이 `width`보다 짧고, 바이트 수로 끊은 파일은
/// 길이가 흩어진다. 끊기 전과 뒤에 모두 들여쓴 파일도 있어 들여쓴 줄은 길이가 같기만 하면 더 길어도 된다.
fn is_wrapped_at(lines: &[&str], lengths: &[usize], width: usize) -> bool {
    let cut_at = |indented: bool| {
        let mut cut: Vec<usize> = lines
            .iter()
            .zip(lengths)
            .filter(|&(line, &length)| {
                length + NEAR_WIDTH >= width
                    && line.starts_with('\u{3000}') == indented
                    && !ends_sentence(line)
            })
            .map(|(_, &length)| length)
            .collect();
        cut.sort_unstable();
        let same = cut.chunk_by(|a, b| a == b).max_by_key(|same| same.len())?;
        // 손으로 고친 줄이 섞일 수 있어 스물에 하나는 봐준다.
        (same.len() * 20 >= cut.len() * 19).then_some(same[0])
    };
    cut_at(false) == Some(width) && cut_at(true).is_some_and(|length| length >= width)
}

impl Signals {
    /// 문단 형태. 하드 랩은 빈 줄이나 들여쓰기와 함께 쓰일 수 있어 먼저 본다.
    #[must_use]
    pub fn form(&self) -> Form {
        if self.width >= MIN_WRAP_WIDTH && self.near_width > 0.5 && self.mid_sentence > 0.5 {
            // 낱말에서 끊으면 길이가 폭 아래로 흩어지고, 글자 수로 끊으면 폭에 몰린다.
            Form::HardWrap(if self.at_common_length > 0.5 {
                Wrap::Chars {
                    width: self.common_length,
                }
            } else {
                Wrap::Words { width: self.width }
            })
        } else if self.blank >= 0.1 {
            Form::BlankLine
        } else if self.indented > 0.5 {
            Form::Indent
        } else {
            Form::LinePerParagraph
        }
    }
}

/// 줄을 차례로 받아 그 줄에서 문단이 시작하는지 알려 준다.
/// 문단 나누기와 글자 수 나누기가 이 판정을 함께 쓴다.
#[derive(Debug, Clone)]
pub struct Boundaries {
    form: Form,
    /// 바로 앞 줄. 글 처음이거나 앞 줄이 비어 있으면 없다.
    previous: Option<Previous>,
}

#[derive(Debug, Clone, Copy)]
struct Previous {
    length: usize,
    ends_sentence: bool,
    /// 문단을 시작한 제목 줄이다.
    is_title: bool,
    /// 제목이나 구분선이라 다음 줄과 이어지지 않는다.
    stands_alone: bool,
}

impl Boundaries {
    #[must_use]
    pub fn new(form: Form) -> Self {
        Self {
            form,
            previous: None,
        }
    }

    /// 다음 줄을 넣는다. 그 줄에서 문단이 시작하면 참이다. 빈 줄은 문단에 속하지 않는다.
    pub fn starts(&mut self, line: &str) -> bool {
        if is_blank(line) {
            self.previous = None;
            return false;
        }
        if self.form == Form::LinePerParagraph {
            return true;
        }
        let previous = self.previous;
        let starts = previous.is_none_or(|previous| {
            previous.stands_alone
                || match self.form {
                    Form::HardWrap(wrap) => {
                        starts_after_indent(line, previous, wrap)
                            || previous.ends_paragraph(line, wrap)
                    }
                    Form::BlankLine | Form::Indent | Form::LinePerParagraph => is_indented(line),
                }
        });
        // 하드 랩에서는 문단의 남은 조각이 제목이나 구분선 모양일 수 있어 앞 문장이 끝났는지 본다.
        let settled = starts
            || !matches!(self.form, Form::HardWrap(_))
            || previous.is_some_and(|previous| previous.ends_sentence || previous.is_title);
        let marks = divider_marks(line);
        let is_divider = marks.is_some_and(|marks| settled || marks >= CLEAR_DIVIDER);
        let is_title = settled && heading(line).is_some();
        self.previous = Some(Previous {
            length: line.chars().count(),
            ends_sentence: ends_sentence(line),
            is_title,
            stands_alone: is_divider || (is_title && self.ends_line(line)),
        });
        starts || is_divider || is_title
    }

    /// 제목이 이 줄에서 끝나는지 본다. 하드 랩에서 폭에 가까운 줄은 제목처럼 시작한
    /// 문단의 첫 줄일 수 있어서, 폭보다 눈에 띄게 짧은 줄만 받는다.
    fn ends_line(&self, line: &str) -> bool {
        match self.form {
            Form::HardWrap(Wrap::Chars { width } | Wrap::Words { width }) => {
                line.trim().chars().count() * 3 < width * 2
            }
            Form::BlankLine | Form::Indent | Form::LinePerParagraph => true,
        }
    }
}

/// 글자 없이 부호로만 된 구분선(`***`, `◆`, `―――`)이면 부호의 수.
/// 문장 끝의 부호만 다음 줄로 밀린 것(`.”`)은 구분선이 아니다.
fn divider_marks(line: &str) -> Option<usize> {
    let marks = || line.chars().filter(|c| !c.is_whitespace());
    if marks().any(char::is_alphanumeric) {
        return None;
    }
    let count = marks().count();
    let is_dash = |c| matches!(c, '~' | '―' | '—');
    let is_punctuation =
        |c| is_dash(c) || ".,!?…:;\"'“”‘’()[]「」『』〈〉《》【】。、！？：（）".contains(c);
    let drawn = marks().any(|c| !is_punctuation(c));
    let dashes = count >= CLEAR_DIVIDER && marks().all(is_dash);
    (drawn || dashes).then_some(count)
}

impl Previous {
    /// 다음 줄의 글이 들어갈 자리가 남았는데 줄을 바꿨으면 문단이 끝난 것으로 본다.
    /// 폭을 조금 잘못 쟀을 때 문장을 끊지 않도록, 문장이 끝났거나 아주 짧은 줄(제목)만 본다.
    fn ends_paragraph(self, next: &str, wrap: Wrap) -> bool {
        let (width, needed) = match wrap {
            // 한 글자 짧은 줄은 줄 끝 빈칸이 지워진 것일 수 있다.
            Wrap::Chars { width } => (width, 2),
            Wrap::Words { width } => {
                let word = next.split_whitespace().next().unwrap_or_default();
                (width, 1 + word.chars().count())
            }
        };
        self.length + needed <= width && (self.ends_sentence || self.length * 2 < width)
    }
}

/// 들여쓴 줄은 문단의 시작이다. 글자 수로 끊은 파일에서는 낱말 사이 빈칸이 줄머리로
/// 밀려온 것일 수 있어, 꽉 찬 줄 뒤의 빈칸 하나는 들여쓰기로 보지 않는다.
fn starts_after_indent(line: &str, previous: Previous, wrap: Wrap) -> bool {
    let carried_space = matches!(wrap, Wrap::Chars { width } if previous.length >= width)
        && line.starts_with(' ')
        && !line[1..].starts_with(char::is_whitespace);
    is_indented(line) && !carried_space
}

/// 글을 문단으로 나누고 하드 랩을 푼다. 문단 앞뒤의 빈칸은 뺀다.
#[must_use]
pub fn paragraphs(text: &str, form: Form) -> Vec<Paragraph> {
    let mut boundaries = Boundaries::new(form);
    let mut found: Vec<Paragraph> = Vec::new();
    let mut previous_length = 0;
    for line in lines(text) {
        let starts = boundaries.starts(line.text);
        if is_blank(line.text) {
            continue;
        }
        match found.last_mut() {
            Some(paragraph) if !starts => paragraph.append(line, form, previous_length),
            _ => {
                let content = line.text.trim_start();
                found.push(Paragraph {
                    text: content.to_owned(),
                    pieces: vec![Piece {
                        at: 0,
                        source: line.start + line.text.len() - content.len(),
                    }],
                });
            }
        }
        previous_length = line.text.chars().count();
    }
    for paragraph in &mut found {
        paragraph.text.truncate(paragraph.text.trim_end().len());
    }
    found
}

impl Paragraph {
    /// 문단에 다음 줄을 잇는다.
    fn append(&mut self, line: Line<'_>, form: Form, previous_length: usize) {
        let content = match form {
            Form::HardWrap(Wrap::Chars { width }) => {
                let spaced = self.text.ends_with(char::is_whitespace)
                    || line.text.starts_with(char::is_whitespace);
                if previous_length < width && !spaced {
                    self.text.push(' ');
                }
                line.text
            }
            Form::HardWrap(Wrap::Words { .. }) => {
                self.text.truncate(self.text.trim_end().len());
                self.text.push(' ');
                line.text.trim_start()
            }
            Form::BlankLine | Form::Indent | Form::LinePerParagraph => {
                self.text.push('\n');
                line.text
            }
        };
        self.pieces.push(Piece {
            at: self.text.len(),
            source: line.start + line.text.len() - content.len(),
        });
        self.text.push_str(content);
    }
}

pub(crate) fn is_blank(line: &str) -> bool {
    line.trim_start().is_empty()
}

/// 전각 공백으로 시작하거나 빈칸 1~4개로 시작하는 줄. 빈칸이 더 많으면 가운데 정렬로 본다.
fn is_indented(line: &str) -> bool {
    line.starts_with('\u{3000}')
        || (1..=4).contains(&line.bytes().take_while(|&byte| byte == b' ').count())
}

/// 문장을 끝내는 부호나 닫는 부호로 끝나는 줄. 쉼표는 문장 중간이다.
fn ends_sentence(line: &str) -> bool {
    line.trim_end().ends_with([
        '.', '!', '?', '…', '~', '―', '—', ':', ';', '"', '\'', '”', '’', ')', ']', '」', '』',
        '〉', '》', '】', '。', '！', '？', '：', '）',
    ])
}

fn ratio(part: usize, whole: usize) -> f64 {
    if whole == 0 {
        0.0
    } else {
        part as f64 / whole as f64
    }
}
