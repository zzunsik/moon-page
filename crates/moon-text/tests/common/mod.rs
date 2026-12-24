//! 지어낸 문장으로 시험 파일을 만든다. 시험과 벤치가 함께 쓴다(docs/formats.md 13장).
//! 만든 파일은 저장소에 넣지 않는다. seed가 같으면 결과도 늘 같다.

// 시험 파일마다 따로 컴파일돼서, 그 파일이 쓰지 않는 도우미가 경고로 나온다.
#![allow(dead_code)]

use std::fmt::Write;

use encoding_rs::Encoding;

const NAMES: [&str; 8] = [
    "서아", "도하", "미루", "유나", "태오", "라희", "준서", "세모",
];
const PLACES: [&str; 8] = [
    "낡은 등대",
    "골목 끝 서점",
    "안개 낀 부두",
    "언덕 위 온실",
    "비어 있는 역",
    "강가의 찻집",
    "눈 덮인 마당",
    "오래된 시계탑",
];
const TIMES: [&str; 6] = [
    "새벽녘에",
    "해 질 무렵",
    "비가 그친 뒤",
    "종이 울리자",
    "이튿날 아침",
    "자정이 지나서",
];
const ACTIONS: [&str; 8] = [
    "편지를 펼쳐 읽었다",
    "말없이 창밖을 보았다",
    "주머니 속 열쇠를 만지작거렸다",
    "천천히 계단을 올라갔다",
    "식은 차를 한 모금 마셨다",
    "발소리에 귀를 기울였다",
    "젖은 우산을 접었다",
    "등불을 하나 더 켰다",
];
const LINES: [&str; 6] = [
    "거기 누구 있어요?",
    "오늘은 돌아가지 않을래.",
    "그 이야기는 나중에 하자.",
    "별이 참 많네…….",
    "약속은 지켰어. 이제 네 차례야!",
    "문은 처음부터 열려 있었어.",
];

/// 고정 seed 난수(xorshift64). seed는 0이면 안 된다.
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        assert_ne!(seed, 0, "xorshift의 seed는 0이 아니어야 한다");
        Self(seed)
    }

    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn pick<'a>(&mut self, items: &[&'a str]) -> &'a str {
        // 아래 비트는 덜 고르게 나와서 위쪽을 쓴다.
        items[(self.next() >> 33) as usize % items.len()]
    }
}

/// 지어낸 한국어 문장 하나. 모든 글자가 KS X 1001에 있다.
pub fn sentence(rng: &mut Rng) -> String {
    let (time, name, place) = (rng.pick(&TIMES), rng.pick(&NAMES), rng.pick(&PLACES));
    if rng.next() >> 62 == 0 {
        format!("“{}” {name}의 목소리였다.", rng.pick(&LINES))
    } else {
        format!("{time} {name}는 {place}에서 {}.", rng.pick(&ACTIONS))
    }
}

/// 프롤로그, 장 `chapters`개, 에필로그가 있는 지어낸 소설. 줄바꿈은 LF다.
pub fn novel(seed: u64, chapters: usize) -> String {
    let mut rng = Rng::new(seed);
    let mut text = String::from("프롤로그\n\n");
    push_paragraphs(&mut text, &mut rng);
    for number in 1..=chapters {
        write!(text, "제{number}화\n\n").expect("String에는 늘 쓸 수 있다");
        push_paragraphs(&mut text, &mut rng);
    }
    text.push_str("에필로그\n\n");
    push_paragraphs(&mut text, &mut rng);
    text
}

fn push_paragraphs(text: &mut String, rng: &mut Rng) {
    for _ in 0..4 {
        let (first, second) = (sentence(rng), sentence(rng));
        write!(text, "{first} {second}\n\n").expect("String에는 늘 쓸 수 있다");
    }
}

/// 장 하나가 약 6KB인 지어낸 긴 책. UTF-8로 `len`바이트를 막 넘긴다(docs/formats.md 7.1절).
pub fn long_novel(seed: u64, len: usize) -> String {
    let mut rng = Rng::new(seed);
    let mut text = String::with_capacity(len + 10_000);
    let mut chapter = 0;
    while text.len() < len {
        chapter += 1;
        write!(text, "제{chapter}화\n\n").expect("String에는 늘 쓸 수 있다");
        for _ in 0..60 {
            text.push_str(&sentence(&mut rng));
            text.push_str("\n\n");
        }
    }
    text
}

/// 한 문장을 번호만 바꿔 `count`번 반복한다. 일본어와 중국어 시료에 쓴다.
pub fn numbered(sentence: &str, count: usize) -> String {
    (1..=count).fold(String::new(), |mut text, number| {
        writeln!(text, "{number} {sentence}").expect("String에는 늘 쓸 수 있다");
        text
    })
}

/// `text`를 `encoding`으로 바꾼다. 쓸 수 없는 글자가 있으면 시료가 잘못된 것이므로 멈춘다.
pub fn encode(encoding: &'static Encoding, text: &str) -> Vec<u8> {
    let (bytes, used, unmappable) = encoding.encode(text);
    assert_eq!(used, encoding, "encoding_rs가 쓰기를 지원하지 않는다");
    assert!(!unmappable, "{}로 쓸 수 없는 글자가 있다", encoding.name());
    bytes.into_owned()
}

/// UTF-16LE로 바꾼다. BOM은 붙이지 않는다.
pub fn utf16le(text: &str) -> Vec<u8> {
    text.encode_utf16().flat_map(u16::to_le_bytes).collect()
}

/// UTF-16BE로 바꾼다. BOM은 붙이지 않는다.
pub fn utf16be(text: &str) -> Vec<u8> {
    text.encode_utf16().flat_map(u16::to_be_bytes).collect()
}
