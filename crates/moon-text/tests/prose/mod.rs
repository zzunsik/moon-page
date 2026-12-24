//! 문단과 장 시험이 함께 쓰는 지어낸 문장. seed가 같으면 결과도 늘 같다(docs/formats.md 13장).

const NAMES: [&str; 6] = ["하린", "도겸", "새봄", "이안", "라온", "윤슬"];
const PLACES: [&str; 6] = [
    "낡은 등대 아래",
    "물안개 낀 나루터",
    "언덕 위 온실",
    "불 꺼진 간이역",
    "골목 끝 헌책방",
    "바람이 드는 다락방",
];
const ACTIONS: [&str; 6] = [
    "젖은 편지를 조심스럽게 펼쳐 읽었다.",
    "한참 동안 아무 말도 하지 않았다.",
    "주머니 속 열쇠를 만지작거렸다.",
    "발소리가 멎기를 기다렸다.",
    "식어 버린 차를 한 모금 마셨다.",
    "등불을 하나 더 켜 두었다.",
];

pub struct Prose(u64);

impl Prose {
    pub fn new(seed: u64) -> Self {
        assert_ne!(seed, 0, "xorshift의 seed는 0이 아니어야 한다");
        Self(seed)
    }

    fn below(&mut self, limit: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        // 아래 비트는 덜 고르게 나와서 위쪽을 쓴다.
        (self.0 >> 33) as usize % limit
    }

    pub fn sentence(&mut self) -> String {
        let name = NAMES[self.below(NAMES.len())];
        let place = PLACES[self.below(PLACES.len())];
        let action = ACTIONS[self.below(ACTIONS.len())];
        // 문장 길이가 고르면 하드 랩의 줄 끝과 문장 끝이 우연히 겹친다. 길이를 섞는다.
        match self.below(4) {
            0 => format!("{name}은 {action}"),
            1 => format!("비가 그치고 해가 기울 무렵, {name}은 {place}에서 혼자 {action}"),
            _ => format!("{name}은 {place}에서 {action}"),
        }
    }

    /// 문장 1~5개를 이은 문단 하나. 줄바꿈이 없다.
    pub fn paragraph(&mut self) -> String {
        let count = 1 + self.below(5);
        let sentences: Vec<_> = (0..count).map(|_| self.sentence()).collect();
        sentences.join(" ")
    }

    pub fn paragraphs(&mut self, count: usize) -> Vec<String> {
        (0..count).map(|_| self.paragraph()).collect()
    }
}

/// `width`자마다 끊는다. 빈칸도 그대로 남아 다음 줄 앞에 올 수 있다.
pub fn wrap_chars(paragraph: &str, width: usize) -> String {
    let chars: Vec<char> = paragraph.chars().collect();
    let lines: Vec<String> = chars
        .chunks(width)
        .map(|line| line.iter().collect())
        .collect();
    lines.join("\n")
}

/// `width`자를 넘지 않게 낱말 사이에서 끊는다. 끊은 자리의 빈칸은 없앤다.
pub fn wrap_words(paragraph: &str, width: usize) -> String {
    let mut lines = vec![String::new()];
    for word in paragraph.split(' ') {
        let line = lines.last_mut().expect("줄이 늘 하나는 있다");
        if line.is_empty() {
            line.push_str(word);
        } else if line.chars().count() + 1 + word.chars().count() <= width {
            line.push(' ');
            line.push_str(word);
        } else {
            lines.push(word.to_owned());
        }
    }
    lines.join("\n")
}
