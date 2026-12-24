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

/// 한글 바로 뒤에 붙은 한자가 비ASCII 글자에서 차지하는 비율.
fn attached_hanja_ratio(text: &str) -> f64 {
    let chars: Vec<char> = text.chars().collect();
    let attached = chars
        .windows(2)
        .filter(|pair| matches!(pair[0], '가'..='힣') && matches!(pair[1], '\u{4E00}'..='\u{9FFF}'))
        .count();
    attached as f64 / chars.iter().filter(|c| !c.is_ascii()).count() as f64
}

#[test]
fn korean_with_attached_hanja_is_detected() {
    // 한자를 괄호 없이 한글에 바로 붙여 쓴 한국어. 힌트 없이 물으면 GBK나 Big5로 나온다.
    for (text, count) in [
        ("노인老人은 말없이 산을 올랐다.", 1),
        (
            "도현은 청운검靑雲劍을 뽑아 들고 한 걸음 앞으로 나섰다. 무림맹武林盟의 고수들이 그를 막았다.\n",
            100,
        ),
        ("그날 밤 도현은 청운검靑雲劍을 뽑았다.\n", 100),
        ("제1장 풍운風雲\n제2장 출도出道\n제3장 비무比武\n", 20),
        ("서장序章\n결전決戰\n종장終章\n", 1),
        ("사부師父의 유언遺言은 짧았다.", 1),
        ("은거隱居하던 고수高手가 객잔客棧 문을 밀었다.\n", 50),
        ("월영검月影劍 하나로 산채山寨를 무너뜨렸다.\n", 200),
    ] {
        let text = text.repeat(count);
        let ratio = attached_hanja_ratio(&text);
        assert!(ratio > 0.05, "붙여 쓴 한자가 5%를 넘지 않는 시료다: {text}");
        let found = detect(&encode(EUC_KR, &text));
        assert_eq!(found.encoding, EUC_KR, "{text}");
    }
}

#[test]
fn korean_novel_with_attached_hanja_is_detected() {
    // 64KB 표본이 꽉 차는 글. 네 줄에 세 줄꼴로 한자를 붙여 쓴다.
    let names = [
        "청운검靑雲劍",
        "무림맹武林盟",
        "혈마血魔",
        "천마신공天魔神功",
        "장문인掌門人",
        "흑풍채黑風寨",
        "비무대比武臺",
    ];
    for seed in 1..=10 {
        let mut rng = Rng::new(seed);
        let mut text = String::new();
        for index in 0..3000 {
            if index % 4 == 0 {
                text += &sentence(&mut rng);
            } else {
                text += &format!("{}의 소문.", names[index % names.len()]);
            }
            text.push('\n');
        }
        let ratio = attached_hanja_ratio(&text);
        assert!(ratio > 0.05, "seed {seed}: 붙여 쓴 한자가 {ratio}");
        let bytes = encode(EUC_KR, &text);
        assert!(bytes.len() > SAMPLE_LEN);
        assert_eq!(detect(&bytes).encoding, EUC_KR, "seed {seed}");
    }
}

#[test]
fn short_korean_with_rare_syllables_is_detected() {
    // CP949 확장 음절이 글자의 3분의 1을 넘는다.
    for text in [
        "으앜!",
        "됬음",
        "아햏햏",
        "믜야믜야",
        "헠헠",
        "뾱뾱",
        "꾺꾺 뮝뮝",
        "앜ㅋㅋ",
        "왘ㅇㅇ",
        "쀼쀼쀼",
    ] {
        assert_eq!(detect(&encode(EUC_KR, text)).encoding, EUC_KR, "{text}");
    }
}

#[test]
fn unseen_chinese_and_japanese_passages_are_detected() {
    // 첫 줄 말고는 encoding.rs의 글자 목록을 고를 때 보지 않은 글이다.
    let cases: [(&'static Encoding, &[&str]); 3] = [
        (
            GBK,
            &[
                "门开了。\n",
                "清晨的集市很热闹。她买了两条鱼，又在桥头坐了一会儿。\n",
                "“你要去哪里？”船夫问。少年指着对岸的灯火，没有说话。\n",
                "大雪封山的那一年，师父把剑交给了他。\n",
            ],
        ),
        (
            BIG5,
            &[
                "清晨的市集很熱鬧。她買了兩條魚，又在橋頭坐了一會兒。\n",
                "「你要去哪裡？」船夫問。少年指著對岸的燈火，沒有說話。\n",
                "大雪封山的那一年，師父把劍交給了他。\n",
            ],
        ),
        (
            SHIFT_JIS,
            &[
                "朝の市場はにぎやかだった。彼女は魚を二匹買った。\n",
                "「どこへ行くの？」と船頭が尋ねた。少年は対岸の灯を指さした。\n",
                "大雪の年に、師匠は刀を弟子に渡した。\n",
            ],
        ),
    ];
    for (encoding, passages) in cases {
        for text in passages {
            for count in [1, 100] {
                assert_eq!(
                    detect(&encode(encoding, &text.repeat(count))).encoding,
                    encoding,
                    "{count}번 반복: {text}"
                );
            }
        }
    }
}

#[test]
fn text_starting_near_sample_end_is_resampled() {
    // 비ASCII가 표본의 마지막 몇 바이트에만 있으면 단서가 모자란다.
    let cases: [(&'static Encoding, &str); 4] = [
        (EUC_KR, "한밤에 도하는 편지를 펼쳐 읽었다."),
        (EUC_KR, "힘을 내어 도하는 계단을 올라갔다."),
        (GBK, "雪落在旧桥上，她提着灯笼往前走。"),
        (SHIFT_JIS, "雪の夜、船頭は綱を結んで空を見上げた。"),
    ];
    for start in (SAMPLE_LEN - 4..=SAMPLE_LEN).rev() {
        for (encoding, text) in cases {
            let bytes = [vec![b'='; start], encode(encoding, text)].concat();
            let found = detect(&bytes);
            assert_eq!(found.encoding, encoding, "비ASCII 시작 {start}: {text}");
            assert_eq!(
                found.quality,
                Quality::of(text),
                "비ASCII 시작 {start}: {text}"
            );
        }
    }
}

#[test]
fn korean_that_reads_as_common_chinese_is_detected() {
    // GBK로 읽으면 흔한 한자가 나오는 한국어다.
    for text in [
        // 법·拳·劍은 过·想·它와 바이트가 같다.
        "검법劍法!",
        "철권鐵拳",
        "쌍검雙劍",
        "무영권無影拳",
        // 綱은 说와 바이트가 같다. 흔한 음절이 더 많아서 한국어로 본다.
        "조정의 기강紀綱이 무너졌다.",
        "그는 삼강三綱을 어기고 강호의 기강紀綱을 흔들었다.",
    ] {
        assert_eq!(detect(&encode(EUC_KR, text)).encoding, EUC_KR, "{text}");
    }
}

#[test]
fn small_file_with_long_ascii_head_is_read_whole() {
    let start = SAMPLE_LEN / 2 + 1;
    let bytes = [vec![b'='; start], encode(EUC_KR, SHORT)].concat();
    assert_sample(&bytes, EUC_KR, 0, quality(start + 23, 0, 17));
}

#[test]
fn short_korean_sharing_bytes_with_chinese_is_detected() {
    // 몸·죄·빈은 GBK의 个·了·后, 혼·품·쟁·뒈는 去·前·里·地와 바이트가 같고, 흔한 음절이 하나도 없다.
    for text in [
        "빈칸",
        "몸통",
        "범죄",
        "몸통 → 온몸 → 빈손",
        "1. 봄\n2. 빈방\n3. 온몸\n4. 겨울\n",
        "결혼 빈손",
        "논쟁 작품 범죄",
        "뒈져",
    ] {
        for count in [1, 100] {
            assert_eq!(
                detect(&encode(EUC_KR, &text.repeat(count))).encoding,
                EUC_KR,
                "{count}번 반복: {text}"
            );
        }
    }
}

#[test]
fn chinese_sharing_bytes_with_korean_is_detected_by_punctuation() {
    // 흔한 한자가 한국어 음절과 겹치는 것뿐이다. 마침표(。)나 쉼표(，)가 있어 중국어로 본다.
    for text in ["灯灭了。", "王后病了。", "两个月后，船沉"] {
        assert_eq!(detect(&encode(GBK, text)).encoding, GBK, "{text}");
    }
}

#[test]
fn short_traditional_chinese_is_detected() {
    // 문장마다 흔한 한자가 번체 글자 하나뿐이다. 그 글자를 목록에서 지우면 EUC-KR이 된다.
    // 個·們·時·會·開은 Big5 바이트를 EUC-KR로 읽을 수 없어 목록 없이도 정해지므로 여기에 없다.
    for text in [
        "貓與狗。",
        "這邊！",
        "來信。",
        "為誰？",
        "小說。",
        "對岸。",
        "看著。",
        "路過。",
        "屋裡。",
        "沒錯！",
        "還早。",
        "怎麼？",
        "午後。",
        "服從！",
    ] {
        assert_eq!(detect(&encode(BIG5, text)).encoding, BIG5, "{text}");
    }
}

#[test]
fn big5_characters_shared_only_in_gbk_need_no_punctuation() {
    // 去·到·你·地는 GBK에서만 한국어 음절과 겹친다. Big5로 읽은 글에서는 문장부호가 없어도 센다.
    for text in ["別去！", "遲到", "你好！", "土地"] {
        assert_eq!(detect(&encode(BIG5, text)).encoding, BIG5, "{text}");
    }
}

#[test]
fn jamo_marks_short_korean() {
    // 밧줄의 줄은 Big5의 還과 바이트가 같다. 흔한 음절이 없어 자모만 한국어 증거가 된다.
    for text in ["헠ㅋ 밧줄", "헠ㅎ 밧줄", "헠ㅠ 밧줄", "헠ㅜ 밧줄"] {
        assert_eq!(detect(&encode(EUC_KR, text)).encoding, EUC_KR, "{text}");
    }
}

#[test]
fn each_syllable_shared_with_chinese_keeps_a_short_korean_word() {
    // 낱말마다 `SHARED_WITH_KOREAN`의 글자 하나와 겹친다. 그 글자를 `COMMON_CHINESE`로 옮기면 GBK가 된다.
    for (shared, text) in [
        ("个", "몸통"),
        ("了", "범죄"),
        ("后", "빈칸"),
        ("去", "결혼"),
        ("会", "삔침"),
        ("前", "품속"),
        ("里", "논쟁"),
        ("么", "척박"),
        ("其", "페달"),
        ("到", "돕던 날"),
        ("对", "뚤뚤"),
        ("道", "돛단배"),
        ("都", "떼창"),
        ("被", "굳건"),
        ("起", "폅"),
        ("把", "겉옷"),
        ("能", "팝콘"),
        ("那", "컸던"),
        ("就", "앎"),
        ("可", "옵션"),
        ("还", "뻘쭘"),
        ("你", "콱"),
        ("地", "뒈져"),
        ("大", "댕댕이"),
        ("出", "놔줘"),
        ("出", "냅둬, 놔둬"),
    ] {
        let bytes = encode(EUC_KR, text);
        assert!(
            decode(GBK, &bytes).contains(shared),
            "{text}에는 {shared}와 겹치는 음절이 있어야 한다"
        );
        for count in [1, 100] {
            assert_eq!(
                detect(&bytes.repeat(count)).encoding,
                EUC_KR,
                "{count}번 반복: {text}"
            );
        }
    }
}
