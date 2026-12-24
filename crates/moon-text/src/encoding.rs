//! 인코딩 감지와 디코드.
//!
//! BOM → UTF-16 휴리스틱 → UTF-8 엄격 검사 → chardetng 순으로 본다.
//! 순서와 근거는 `docs/formats.md` 4.1절이다.

use std::borrow::Cow;
use std::io::{self, Read, Seek, SeekFrom};

use chardetng::{EncodingDetector, Iso2022JpDetection, Utf8Detection};
use encoding_rs::{BIG5, EUC_KR, Encoding, GBK, SHIFT_JIS, UTF_8, UTF_16BE, UTF_16LE};

/// 감지에 쓰는 표본 크기(64KB). 보조 해시도 같은 앞부분을 쓴다(`docs/architecture.md` 5.1절).
pub const SAMPLE_LEN: usize = 64 * 1024;

/// 사용자가 고를 수 있는 인코딩. 화면에 보이는 차례다. CP949는 `EUC_KR`이 함께 읽는다.
pub const CHOICES: [&Encoding; 7] = [UTF_8, EUC_KR, UTF_16LE, UTF_16BE, SHIFT_JIS, GBK, BIG5];

/// 깨졌다고 볼 U+FFFD의 수와 비율. 파일 끝에서 잘린 글자 하나로는 의심하지 않는다.
const SUSPECT_REPLACEMENTS: usize = 2;
const SUSPECT_REPLACEMENT_RATIO: f64 = 0.01;
/// 한국어 글로 보기에는 적은 한글의 비율.
const SUSPECT_HANGUL_RATIO: f64 = 0.1;

/// 감지 결과.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Detection {
    /// 감지한 인코딩. CP949와 EUC-KR은 둘 다 `EUC_KR`이다.
    /// WHATWG 표준의 EUC-KR이 CP949 전체를 디코드한다: <https://encoding.spec.whatwg.org/#euc-kr>
    pub encoding: &'static Encoding,
    /// BOM의 바이트 수. 본문은 여기서 시작한다. BOM이 없으면 0이다.
    pub bom_len: usize,
    /// 감지에 쓴 표본을 `encoding`으로 디코드했을 때의 품질 신호.
    pub quality: Quality,
}

/// 디코드 품질 신호. 인코딩을 잘못 골랐는지 의심할 때 쓴다.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Quality {
    /// 글자 수(공백과 줄바꿈 포함).
    pub chars: usize,
    /// U+FFFD(대체 문자) 수.
    pub replacements: usize,
    /// 한글 음절과 자모 수.
    pub hangul: usize,
}

impl Detection {
    /// 글자가 깨져 보일지 의심한다. 읽기 화면이 배너를 띄운다(`docs/formats.md` 4.7절).
    ///
    /// 한글이 적은 것은 UTF-8·UTF-16·EUC-KR이 아닐 때만 본다. 앞의 둘은 바이트로 확인했고, EUC-KR로 읽은 글은
    /// 한자나 기호가 많을 수 있다.
    #[must_use]
    pub fn is_suspect(&self) -> bool {
        let quality = &self.quality;
        let broken = quality.replacements >= SUSPECT_REPLACEMENTS
            && quality.replacement_ratio() >= SUSPECT_REPLACEMENT_RATIO;
        let sure = [UTF_8, UTF_16LE, UTF_16BE, EUC_KR].contains(&self.encoding);
        broken || (!sure && quality.hangul_ratio() < SUSPECT_HANGUL_RATIO)
    }
}

/// 감지하지 못한 이유.
#[derive(Debug, thiserror::Error)]
pub enum DetectError {
    /// 앞부분에 NUL이 있는데 UTF-16도 아니다.
    #[error("텍스트 파일이 아니다")]
    NotText,
    /// 표본을 읽지 못했다.
    #[error("표본을 읽지 못했다")]
    Io(#[from] io::Error),
}

impl Quality {
    /// 디코드한 글의 품질 신호를 센다.
    #[must_use]
    pub fn of(text: &str) -> Self {
        let mut quality = Self::default();
        for c in text.chars() {
            quality.chars += 1;
            match c {
                char::REPLACEMENT_CHARACTER => quality.replacements += 1,
                // 첫가끝 자모, 호환 자모, 완성형 음절
                '\u{1100}'..='\u{11FF}' | '\u{3130}'..='\u{318F}' | '가'..='힣' => {
                    quality.hangul += 1;
                }
                _ => {}
            }
        }
        quality
    }

    /// U+FFFD 비율(0~1). 글자가 없으면 0이다.
    #[must_use]
    pub fn replacement_ratio(&self) -> f64 {
        self.ratio(self.replacements)
    }

    /// 한글 비율(0~1). 글자가 없으면 0이다.
    #[must_use]
    pub fn hangul_ratio(&self) -> f64 {
        self.ratio(self.hangul)
    }

    fn ratio(&self, count: usize) -> f64 {
        count as f64 / self.chars.max(1) as f64
    }
}

/// 파일 앞 [`SAMPLE_LEN`]바이트를 읽는다. 파일이 더 작으면 전체다.
///
/// # Errors
///
/// 읽지 못하면 입출력 오류를 돌려준다.
pub fn read_head(reader: &mut (impl Read + Seek)) -> io::Result<Vec<u8>> {
    read_sample(reader, 0)
}

fn read_sample(reader: &mut (impl Read + Seek), start: u64) -> io::Result<Vec<u8>> {
    let mut sample = Vec::with_capacity(SAMPLE_LEN);
    reader.seek(SeekFrom::Start(start))?;
    reader.take(SAMPLE_LEN as u64).read_to_end(&mut sample)?;
    Ok(sample)
}

/// 인코딩을 감지한다.
///
/// `head`는 [`read_head`]로 읽은 파일 앞부분이다. `reader`는 `head`가 꽉 찼고 앞쪽 절반이 ASCII뿐일 때만
/// 다시 읽는다.
/// 비ASCII 바이트가 나올 때까지 읽으므로 ASCII뿐인 큰 파일은 끝까지 읽는다.
/// 끝난 뒤 `reader`의 위치는 정해져 있지 않다.
///
/// # Errors
///
/// - [`DetectError::NotText`]: `head`에 NUL이 있는데 UTF-16이 아니다.
/// - [`DetectError::Io`]: 뒤를 읽지 못했다.
///
/// # Examples
///
/// ```
/// use std::io::Cursor;
/// use moon_text::encoding::{decode, detect, read_head};
///
/// // "한글"을 CP949로 쓴 바이트
/// let bytes = b"\xC7\xD1\xB1\xDB";
/// let mut file = Cursor::new(bytes);
/// let head = read_head(&mut file)?;
/// let found = detect(&head, &mut file)?;
/// assert_eq!(found.encoding.name(), "EUC-KR");
/// assert_eq!(decode(found.encoding, &bytes[found.bom_len..]), "한글");
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
pub fn detect(head: &[u8], reader: &mut (impl Read + Seek)) -> Result<Detection, DetectError> {
    if let Some((encoding, bom_len)) = Encoding::for_bom(head) {
        return Ok(Detection {
            encoding,
            bom_len,
            quality: sample_quality(encoding, head, bom_len),
        });
    }
    if memchr::memchr(0, head).is_some() {
        let encoding = guess_utf16(head).ok_or(DetectError::NotText)?;
        return Ok(Detection {
            encoding,
            bom_len: 0,
            quality: sample_quality(encoding, head, 0),
        });
    }
    let resampled = match resample_start(head, reader)? {
        Some(start) => Some(read_sample(reader, start)?),
        None => None,
    };
    let sample = resampled.as_deref().unwrap_or(head);
    let encoding = if is_utf8(sample) {
        UTF_8
    } else {
        guess_legacy(sample)
    };
    Ok(Detection {
        encoding,
        bom_len: 0,
        quality: sample_quality(encoding, sample, 0),
    })
}

/// `encoding`으로 디코드한다. 읽을 수 없는 바이트는 U+FFFD가 된다.
///
/// BOM을 따로 다루지 않는다. 파일 앞부분이면 [`Detection::bom_len`]만큼 건너뛴 바이트를 넘긴다.
#[must_use]
pub fn decode<'a>(encoding: &'static Encoding, bytes: &'a [u8]) -> Cow<'a, str> {
    encoding.decode_without_bom_handling(bytes).0
}

/// 표본이 파일 끝까지 담았는지 본다. 꽉 찬 표본은 뒤가 더 있다고 본다.
fn reaches_end(sample: &[u8]) -> bool {
    sample.len() < SAMPLE_LEN
}

/// 표본의 품질 신호. 표본 끝에서 잘린 글자는 깨진 글자가 아니므로 세지 않는다.
fn sample_quality(encoding: &'static Encoding, sample: &[u8], bom_len: usize) -> Quality {
    let bytes = &sample[bom_len..];
    let mut decoder = encoding.new_decoder_without_bom_handling();
    let capacity = decoder
        .max_utf8_buffer_length(bytes.len())
        .expect("표본은 64KB라 넘치지 않는다");
    let mut text = String::with_capacity(capacity);
    // 파일이 더 이어지면 last를 false로 둔다. 그러면 잘린 글자를 U+FFFD로 쓰지 않고 남겨 둔다.
    let _ = decoder.decode_to_string(bytes, &mut text, reaches_end(sample));
    Quality::of(&text)
}

/// 표본을 다시 뜰 위치. `head`로 충분하면 `None`이다.
///
/// 비ASCII가 표본 끝 몇 바이트에만 있으면 단서가 모자란다. CP949 글자의 첫 바이트 하나만 걸리면 끝에서
/// 잘린 UTF-8로도 보인다. 그래서 앞쪽 절반이 ASCII뿐이면 처음 나오는 비ASCII 바이트로 옮긴다.
fn resample_start(head: &[u8], reader: &mut (impl Read + Seek)) -> io::Result<Option<u64>> {
    let ascii_len = Encoding::ascii_valid_up_to(head);
    if reaches_end(head) || ascii_len < SAMPLE_LEN / 2 {
        return Ok(None);
    }
    if ascii_len < head.len() {
        return Ok(Some(ascii_len as u64));
    }
    find_non_ascii(reader, head.len() as u64)
}

/// `start`부터 읽어 처음 나오는 비ASCII 바이트의 위치를 찾는다.
///
/// 앞이 모두 ASCII이므로 이 바이트는 여러 바이트 글자의 첫 바이트다. 여기서 표본을 뜨면 글자 중간에서
/// 시작하지 않는다.
fn find_non_ascii(reader: &mut (impl Read + Seek), mut start: u64) -> io::Result<Option<u64>> {
    loop {
        let block = read_sample(reader, start)?;
        let ascii_len = Encoding::ascii_valid_up_to(&block);
        if ascii_len < block.len() {
            return Ok(Some(start + ascii_len as u64));
        }
        if reaches_end(&block) {
            return Ok(None);
        }
        start += block.len() as u64;
    }
}

/// BOM 없는 UTF-16의 바이트 순서를 고른다. 글자다운 단위가 90%를 넘는 쪽이 없으면 `None`이다.
fn guess_utf16(sample: &[u8]) -> Option<&'static Encoding> {
    [
        (UTF_16LE, u16::from_le_bytes as fn([u8; 2]) -> u16),
        (UTF_16BE, u16::from_be_bytes),
    ]
    .into_iter()
    .filter_map(|(encoding, read)| {
        let (mut units, mut plausible, mut ascii) = (0usize, 0usize, 0usize);
        for &pair in sample.as_chunks::<2>().0 {
            units += 1;
            match read(pair) {
                0x09 | 0x0A | 0x0D | 0x20..=0x7E => {
                    plausible += 1;
                    ascii += 1;
                }
                // 문장부호와 기호(구분선 ─, ■ 포함), CJK 문장부호·가나·호환 자모,
                // 한자, 한글 음절, 전각 글자
                0x2000..=0x27BF
                | 0x3000..=0x318F
                | 0x4E00..=0x9FFF
                | 0xAC00..=0xD7A3
                | 0xFF00..=0xFFEF => plausible += 1,
                _ => {}
            }
        }
        (plausible * 10 > units * 9).then_some((encoding, ascii))
    })
    // 영문은 바이트 순서를 뒤집어도 한자와 문장부호로 읽혀 둘 다 90%를 넘는다.
    // 진짜 순서에서만 ASCII 글자가 많이 나온다.
    .max_by_key(|&(_, ascii)| ascii)
    .map(|(encoding, _)| encoding)
}

/// UTF-8인지 엄격하게 본다. 끝에서 잘린 글자는 허용한다.
fn is_utf8(sample: &[u8]) -> bool {
    match std::str::from_utf8(sample) {
        Ok(_) => true,
        // error_len이 None이면 틀린 바이트가 아니라 끝에서 잘린 글자다.
        Err(error) => error.error_len().is_none(),
    }
}

/// UTF-8도 UTF-16도 아닌 글의 인코딩을 추정한다. 애매하면 EUC-KR로 본다.
fn guess_legacy(sample: &[u8]) -> &'static Encoding {
    let mut detector = EncodingDetector::new(Iso2022JpDetection::Deny);
    // 파일 끝이어도 last를 true로 두지 않는다. true면 끝 글자가 잘린 CP949 파일에서
    // EUC-KR이 후보에서 빠진다.
    detector.feed(sample, false);
    let guessed = detector.guess(Some(b"kr"), Utf8Detection::Deny);
    if guessed != EUC_KR {
        return guessed;
    }
    // kr 힌트를 주면 GBK, Big5, Shift_JIS도 EUC-KR로 나올 때가 많다. 그래서 힌트 없이도 묻는다.
    // 그 답을 그대로 믿지는 않는다. 한자가 많은 한국어를 힌트 없이 물으면 GBK나 Big5로 나온다.
    let unhinted = detector.guess(None, Utf8Detection::Deny);
    if ![GBK, BIG5, SHIFT_JIS].contains(&unhinted) {
        return guessed;
    }
    let korean = count_chars(EUC_KR, sample, |c| COMMON_KOREAN.contains(c));
    // GBK에서 한국어 음절과 겹치는 한자는 중국어 문장부호가 함께 있을 때만 센다. 。와 ，는 두 인코딩에서 바이트가
    // 같고 한국어 글에는 거의 쓰지 않는다.
    let count_shared =
        unhinted != GBK || count_chars(unhinted, sample, |c| matches!(c, '。' | '，')) > 0;
    let foreign = count_chars(unhinted, sample, |c| {
        COMMON_CHINESE.contains(c)
            || (count_shared && SHARED_WITH_KOREAN.contains(c))
            // EUC-KR의 ㅋㅋㅋ를 GBK로 읽으면 가나가 된다. 가나는 Shift_JIS일 때만 센다.
            || (unhinted == SHIFT_JIS && matches!(c, '\u{3041}'..='\u{30FF}'))
    });
    // 한국어 파일을 틀리는 쪽이 더 나쁘므로 같으면(둘 다 0이어도) EUC-KR이다.
    if foreign > korean { unhinted } else { guessed }
}

/// 한국어에 흔한 음절과, 짧은 글에 흔한 자모(ㅋㅋㅋ).
const COMMON_KOREAN: &str = "이다는을에의가고지한하은를도로서사자나그어리기아있라시인만었게대장제화해일스정\
    여보부수전주상무문원신으니과면말내마오소와거네러들야음요세조비모구우미안ㅋㅎㅠㅜ";

/// 중국어에 흔한 한자(간체와 번체).
///
/// 같은 바이트가 EUC-KR에서 흔한 글자가 되는 것은 뺐다. GBK의 过·没·看·好·第·开는
/// 법·청·였·봤·뒤·역이고 想은 拳, 它는 劍이다. 더할 때도 확인한다(`docs/formats.md` 4.6절).
const COMMON_CHINESE: &str = "的是不在人我他她这们来上下中为和以说时也而子得着天又章回很什从之自心手向\
    再只已與這個們來為說時會對著過裡沒還麼後開從";

/// 중국어에 흔하지만 GBK 바이트가 한국어 낱말에 나오는 음절과 겹치는 한자.
///
/// 차례대로 몸·죄·빈·혼·삔·품·쟁·척·페·돕·뚤·돛·떼·굳·폅·겉·콘·컸·앎·옵·뻘·콱·뒈·댕·놔다.
/// `COMMON_CHINESE`에 넣으면 `빈칸`, `몸통` 같은 짧은 한국어가 GBK로 나온다.
const SHARED_WITH_KOREAN: &str = "个了后去会前里么其到对道都被起把能那就可还你地大出";

/// `encoding`으로 읽었을 때 `wanted`인 글자 수.
fn count_chars(encoding: &'static Encoding, sample: &[u8], wanted: impl Fn(char) -> bool) -> usize {
    decode(encoding, sample)
        .chars()
        .filter(|&c| wanted(c))
        .count()
}
