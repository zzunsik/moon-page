//! 인코딩 감지와 품질 신호(docs/formats.md 4장, 13장).

mod common;

use std::io::Cursor;

use common::{Rng, encode, novel, numbered, sentence, utf16be, utf16le};
use encoding_rs::{BIG5, EUC_KR, Encoding, GBK, SHIFT_JIS, UTF_8, UTF_16BE, UTF_16LE};
use moon_text::encoding::{
    DetectError, Detection, Quality, SAMPLE_LEN, decode, detect as detect_in, read_head,
};

const UTF8_BOM: &[u8] = b"\xEF\xBB\xBF";
const SHORT: &str = "도하는 낡은 등대에서 편지를 펼쳐 읽었다.";

fn try_detect(bytes: &[u8]) -> Result<Detection, DetectError> {
    let mut file = Cursor::new(bytes);
    let head = read_head(&mut file).expect("메모리에서 읽기는 실패하지 않는다");
    detect_in(&head, &mut file)
}

fn detect(bytes: &[u8]) -> Detection {
    try_detect(bytes).expect("텍스트로 감지해야 한다")
}

fn body() -> String {
    novel(24, 10)
}

fn quality(chars: usize, replacements: usize, hangul: usize) -> Quality {
    Quality {
        chars,
        replacements,
        hangul,
    }
}

/// 시료를 감지해 인코딩, BOM 길이, 품질 신호를 한 번에 본다.
#[track_caller]
fn assert_sample(bytes: &[u8], encoding: &'static Encoding, bom_len: usize, quality: Quality) {
    assert_eq!(
        detect(bytes),
        Detection {
            encoding,
            bom_len,
            quality
        }
    );
}

// 아래 17건이 docs/formats.md 4.2절 표에서 정답이 있는 시료다. 시험 이름은 표의 파일 이름을 따른다.
// 품질 신호의 기대값은 같은 시료를 Python으로 따로 세어 얻었다.

const BODY: Quality = Quality {
    chars: 3260,
    replacements: 0,
    hangul: 2214,
};

#[test]
fn sample_utf8() {
    assert_sample(body().as_bytes(), UTF_8, 0, BODY);
}

#[test]
fn sample_utf8_bom() {
    let bytes = [UTF8_BOM, body().as_bytes()].concat();
    assert_sample(&bytes, UTF_8, 3, BODY);
}

#[test]
fn sample_utf16le_bom() {
    let bytes = [b"\xFF\xFE", &*utf16le(&body())].concat();
    assert_sample(&bytes, UTF_16LE, 2, BODY);
}

#[test]
fn sample_utf16be_bom() {
    let bytes = [b"\xFE\xFF", &*utf16be(&body())].concat();
    assert_sample(&bytes, UTF_16BE, 2, BODY);
}

#[test]
fn sample_utf16le_nobom() {
    assert_sample(&utf16le(&body()), UTF_16LE, 0, BODY);
}

#[test]
fn sample_utf16be_nobom() {
    assert_sample(&utf16be(&body()), UTF_16BE, 0, BODY);
}

#[test]
fn sample_euckr() {
    assert_sample(&encode(EUC_KR, &body()), EUC_KR, 0, BODY);
}

#[test]
fn sample_cp949_ext() {
    // 똠, 햏, 뷁은 KS X 1001에 없고 CP949 확장에만 있다.
    let text = body() + "똠방각하가 햏 하고 웃더니 뷁 하고 울었다.\n";
    assert_sample(&encode(EUC_KR, &text), EUC_KR, 0, quality(3285, 0, 2231));
}

#[test]
fn sample_cp949_short() {
    assert_sample(&encode(EUC_KR, SHORT), EUC_KR, 0, quality(23, 0, 17));
}

#[test]
fn sample_utf8_short() {
    assert_sample(SHORT.as_bytes(), UTF_8, 0, quality(23, 0, 17));
}

#[test]
fn sample_shift_jis() {
    let text = numbered("彼女は静かな港町で古い手紙を読んでいた。", 200);
    assert_sample(&encode(SHIFT_JIS, &text), SHIFT_JIS, 0, quality(4892, 0, 0));
}

#[test]
fn sample_gbk() {
    let text = numbered("她在安静的港口小镇读着一封旧信。", 200);
    assert_sample(&encode(GBK, &text), GBK, 0, quality(4092, 0, 0));
}

#[test]
fn sample_big5() {
    let text = numbered("她在安靜的港口小鎮讀著一封舊信。", 200);
    assert_sample(&encode(BIG5, &text), BIG5, 0, quality(4092, 0, 0));
}

#[test]
fn sample_cp949_late_korean() {
    // 앞 100KB가 ASCII라 첫 표본에는 단서가 없다. 품질 신호도 다시 뜬 표본에서 센다.
    let bytes = [vec![b'='; 100 * 1024], encode(EUC_KR, &body())].concat();
    assert_sample(&bytes, EUC_KR, 0, BODY);
}

#[test]
fn sample_utf8_truncated() {
    // 끝의 줄바꿈을 떼고 한글로 끝나게 한 뒤 1바이트를 자른다.
    let text = body() + "끝";
    let bytes = &text.as_bytes()[..text.len() - 1];
    assert_sample(bytes, UTF_8, 0, quality(3261, 1, 2214));
}

#[test]
fn sample_utf8_crlf() {
    let text = body().replace('\n', "\r\n");
    assert_sample(text.as_bytes(), UTF_8, 0, quality(3380, 0, 2214));
}

#[test]
fn sample_utf8_cr() {
    let text = body().replace('\n', "\r");
    assert_sample(text.as_bytes(), UTF_8, 0, BODY);
}

#[test]
fn mixed_encodings_leave_many_replacements() {
    // 정답이 없는 시료다. 깨짐을 의심할 근거(U+FFFD)가 남는지만 본다.
    let bytes = [body().as_bytes(), &encode(EUC_KR, &body())].concat();
    let ratio = detect(&bytes).quality.replacement_ratio();
    assert!(ratio > 0.05, "U+FFFD 비율이 너무 낮다: {ratio}");
}

#[test]
fn hangul_ratio_separates_euckr_from_gbk() {
    // EUC-KR 본문은 GBK로 읽어도 U+FFFD가 없다. 한글 비율을 함께 봐야 가를 수 있다.
    let bytes = encode(EUC_KR, &body());
    let right = Quality::of(&decode(EUC_KR, &bytes));
    let wrong = Quality::of(&decode(GBK, &bytes));
    assert_eq!(wrong.replacements, 0, "GBK로 읽으면 U+FFFD가 없어야 한다");
    assert_eq!(wrong.hangul, 0, "GBK로 읽으면 한글이 없어야 한다");
    assert!(
        right.hangul_ratio() > 0.6,
        "한글 비율이 낮다: {}",
        right.hangul_ratio()
    );
}

#[test]
fn quality_counts_jamo_and_replacements() {
    // 완성형 음절, 호환 자모(ㅋ), 첫가끝 자모(NFD)를 모두 한글로 센다.
    let quality = Quality::of("가ㅋ\u{1100}\u{1161}a \u{FFFD}漢");
    assert_eq!(quality, self::quality(8, 1, 4));
    assert_eq!(quality.replacement_ratio(), 0.125);
    assert_eq!(quality.hangul_ratio(), 0.5);
}

#[test]
fn quality_of_empty_text_is_zero() {
    assert_eq!(Quality::of("").replacement_ratio(), 0.0);
    assert_eq!(Quality::of("").hangul_ratio(), 0.0);
}

#[test]
fn unseen_novels_are_detected() {
    // 위 시료를 보며 고른 규칙이 다른 본문에서도 맞는지 본다.
    for seed in 1000..1020 {
        let text = novel(seed, 5);
        let samples: [(&'static Encoding, Vec<u8>); 7] = [
            (UTF_8, text.clone().into_bytes()),
            (UTF_8, [UTF8_BOM, text.as_bytes()].concat()),
            (UTF_16LE, [b"\xFF\xFE", &*utf16le(&text)].concat()),
            (UTF_16BE, [b"\xFE\xFF", &*utf16be(&text)].concat()),
            (UTF_16LE, utf16le(&text)),
            (UTF_16BE, utf16be(&text)),
            (EUC_KR, encode(EUC_KR, &text)),
        ];
        for (index, (expected, bytes)) in samples.into_iter().enumerate() {
            let found = detect(&bytes);
            assert_eq!(found.encoding, expected, "seed {seed}, 시료 {index}");
            assert_eq!(
                decode(found.encoding, &bytes[found.bom_len..]),
                text,
                "seed {seed}, 시료 {index}: 디코드한 글이 원문과 다르다"
            );
        }
    }
}

#[test]
fn short_cp949_is_detected() {
    let mut rng = Rng::new(43);
    for count in [1, 2, 5, 20] {
        for round in 0..200 {
            let text: Vec<String> = (0..count).map(|_| sentence(&mut rng)).collect();
            let text = text.join(" ");
            assert_eq!(
                detect(&encode(EUC_KR, &text)).encoding,
                EUC_KR,
                "문장 {count}개, {round}번째: {text}"
            );
        }
    }
}

#[test]
fn chinese_and_japanese_sentences_are_detected() {
    // chardetng에 kr 힌트를 주면 이 문장 대부분이 EUC-KR로 나온다.
    let cases: [(&'static Encoding, &[&str]); 3] = [
        (
            GBK,
            &[
                "雪落在旧桥上，她提着灯笼往前走。",
                "船夫把绳子系好，抬头看了看天色。",
                "他把信折起来，放进了大衣口袋。",
                "街角的面包店每天清晨五点开门。",
                "那只黑猫又坐在屋顶上望着我们。",
            ],
        ),
        (
            BIG5,
            &[
                "雪落在舊橋上，她提著燈籠往前走。",
                "船夫把繩子繫好，抬頭看了看天色。",
                "老人把燈放在窗台上，等著遠方的船。",
            ],
        ),
        (
            SHIFT_JIS,
            &[
                "第一章　古い橋",
                "「誰かいるの？」と少女は小声で聞いた。",
                "雪の夜、船頭は綱を結んで空を見上げた。",
            ],
        ),
    ];
    for (encoding, sentences) in cases {
        for text in sentences {
            assert_eq!(detect(&encode(encoding, text)).encoding, encoding, "{text}");
        }
    }
}

#[test]
fn unusual_korean_stays_euckr() {
    // 한자가 많거나 CP949 확장 음절이 많은 한국어는 kr 힌트 없이 물으면 GBK나 Big5로 나온다.
    for text in [
        "第一章 새벽",
        "김 서방(金書房)이 왔다.",
        "春香이 李道令을 만나 廣寒樓에 올랐다.",
        "人生은 美麗한 旅行이라고 老人은 말했다.",
        "國家의 獨立을 宣言하고 民族의 自由를 主張하는 文章이다.",
        "도하는 낡은 등대에서 편지를 펼쳐 읽었다. 노인老人이 왔다.",
        "이제 됬어. 안됬네.",
        "뷁 햏햏",
    ] {
        assert_eq!(detect(&encode(EUC_KR, text)).encoding, EUC_KR, "{text}");
    }
}

#[test]
fn truncated_cp949_is_detected() {
    let bytes = encode(EUC_KR, SHORT.trim_end_matches('.'));
    let found = detect(&bytes[..bytes.len() - 1]);
    assert_eq!(found.encoding, EUC_KR);
    assert_eq!(found.quality, quality(22, 1, 16));
}

#[test]
fn character_split_at_sample_end_is_not_damage() {
    // 앞에 ASCII를 하나씩 더해 64KB 경계가 글자의 모든 자리에 걸리게 한다.
    let hangul = "가".repeat(SAMPLE_LEN);
    for pad in 0..3 {
        let text = "a".repeat(pad) + &hangul;
        for encoding in [UTF_8, EUC_KR] {
            let found = detect(&encode(encoding, &text));
            assert_eq!(found.encoding, encoding, "앞에 {pad}글자");
            assert_eq!(
                found.quality.replacements,
                0,
                "{}, 앞에 {pad}글자: 표본 끝에서 잘린 글자를 깨진 글자로 셌다",
                encoding.name()
            );
        }
    }
    // UTF-16은 두 단위로 쓰는 글자(그림 문자)가 경계에 걸릴 때 잘린다.
    let text = "가 ".repeat(SAMPLE_LEN / 4 - 1) + "가🌙" + &hangul;
    let found = detect(&utf16le(&text));
    assert_eq!(found.encoding, UTF_16LE);
    assert_eq!(found.quality.replacements, 0, "UTF-16 표본 끝");
}

#[test]
fn resampling_starts_at_first_non_ascii_byte() {
    // 비ASCII가 앞 64KB 바로 뒤, 그다음 블록 경계의 앞뒤에서 시작하는 경우.
    for start in [
        SAMPLE_LEN,
        SAMPLE_LEN + 1,
        2 * SAMPLE_LEN - 1,
        2 * SAMPLE_LEN,
    ] {
        let bytes = [vec![b'-'; start], encode(EUC_KR, SHORT)].concat();
        let found = detect(&bytes);
        assert_eq!(found.encoding, EUC_KR, "비ASCII 시작 {start}");
        assert_eq!(found.quality, quality(23, 0, 17), "비ASCII 시작 {start}");
    }
}

#[test]
fn english_utf16_keeps_byte_order() {
    // 영문은 바이트 순서를 뒤집어도 한자와 문장부호로 읽혀 두 쪽 다 그럴듯하다.
    let text = "The lamp was still warm when she came back.\n".repeat(20);
    assert_eq!(detect(&utf16le(&text)).encoding, UTF_16LE);
    assert_eq!(detect(&utf16be(&text)).encoding, UTF_16BE);
}

#[test]
fn utf16_with_separator_lines_is_text() {
    let text = "─".repeat(40) + "\n■ 1화 ■\n" + &"─".repeat(40) + "\n" + SHORT;
    assert_eq!(detect(&utf16le(&text)).encoding, UTF_16LE);
    assert_eq!(detect(&utf16be(&text)).encoding, UTF_16BE);
}

#[test]
fn binary_is_not_text() {
    // PNG 머리와 난수 비슷한 바이트. NUL이 있고 어느 순서로도 글이 아니다.
    let noise = (0..4096u32).map(|n| (n.wrapping_mul(2_654_435_761) >> 24) as u8);
    let bytes: Vec<u8> = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"
        .iter()
        .copied()
        .chain(noise)
        .collect();
    let result = try_detect(&bytes);
    assert!(matches!(result, Err(DetectError::NotText)), "{result:?}");
}

#[test]
fn ascii_and_empty_files_are_utf8() {
    assert_sample(b"plain text\n", UTF_8, 0, quality(11, 0, 0));
    let long = vec![b'a'; 3 * SAMPLE_LEN];
    assert_sample(&long, UTF_8, 0, quality(SAMPLE_LEN, 0, 0));
    assert_sample(b"", UTF_8, 0, quality(0, 0, 0));
}

#[test]
fn decode_matches_published_bytes() {
    // 시료를 encoding_rs로 만들므로, 손으로 적은 바이트로 대응을 한 번 더 확인한다.
    // 한 C7D1, 글 B1DB: KS X 1001. 똠 8C63: CP949 확장.
    assert_eq!(decode(EUC_KR, b"\xC7\xD1\xB1\xDB \x8C\x63"), "한글 똠");
    assert_eq!(decode(UTF_16LE, b"\x5C\xD5\x00\xAE"), "한글");
    assert_eq!(decode(UTF_16BE, b"\xD5\x5C\xAE\x00"), "한글");
}
