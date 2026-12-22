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
/// `head`는 [`read_head`]로 읽은 파일 앞부분이다. `reader`는 `head`가 ASCII뿐일 때만 뒤를 더 읽는다.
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
    let resampled = if head.is_ascii() && !reaches_end(head) {
        match find_non_ascii(reader, head.len() as u64)? {
            Some(start) => Some(read_sample(reader, start)?),
            None => None,
        }
    } else {
        None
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

/// UTF-8도 UTF-16도 아닌 글의 인코딩을 추정한다.
fn guess_legacy(sample: &[u8]) -> &'static Encoding {
    let mut detector = EncodingDetector::new(Iso2022JpDetection::Deny);
    // 파일 끝이어도 last를 true로 두지 않는다. true면 끝 글자가 잘린 CP949 파일에서
    // EUC-KR이 후보에서 빠진다.
    detector.feed(sample, false);
    let guessed = detector.guess(Some(b"kr"), Utf8Detection::Deny);
    if guessed != EUC_KR || reads_as_korean(sample) {
        return guessed;
    }
    // kr 힌트를 주면 GBK, Big5, Shift_JIS도 EUC-KR로 나올 때가 많다. 한국어로 읽히지 않으면 힌트 없이
    // 다시 묻는다. 늘 다시 묻지 않는 이유: 한자가 많은 한국어를 힌트 없이 물으면 GBK나 Big5로 나온다.
    let unhinted = detector.guess(None, Utf8Detection::Deny);
    if [GBK, BIG5, SHIFT_JIS].contains(&unhinted) {
        unhinted
    } else {
        guessed
    }
}

/// CP949로 읽은 글이 한국어 같은지 본다. 기준값의 근거는 `docs/formats.md` 4.6절이다.
///
/// - 한국어에서는 한글 바로 뒤에 한자가 붙는 일이 드물다. GBK를 잘못 읽으면 둘이 마구 섞인다.
/// - 한국어에서는 CP949 확장에만 있는 음절(똠, 햏)이 드물다. Shift_JIS와 Big5를 잘못 읽으면 많다.
fn reads_as_korean(sample: &[u8]) -> bool {
    let (mut pairs, mut hanja_after_hangul, mut extension) = (0usize, 0usize, 0usize);
    let mut after_hangul = false;
    let mut bytes = sample.iter().copied();
    while let Some(lead) = bytes.next() {
        if lead.is_ascii() {
            after_hangul = false;
            continue;
        }
        let Some(trail) = bytes.next() else { break };
        pairs += 1;
        // 두 바이트가 모두 A1 이상이면 KS X 1001 영역이다. 첫 바이트 B0~C8은 한글, CA~FD는 한자다.
        let in_ks_x_1001 = lead >= 0xA1 && trail >= 0xA1;
        extension += usize::from(!in_ks_x_1001);
        let hanja = in_ks_x_1001 && matches!(lead, 0xCA..=0xFD);
        hanja_after_hangul += usize::from(after_hangul && hanja);
        after_hangul = in_ks_x_1001 && matches!(lead, 0xB0..=0xC8);
    }
    // 5%와 3분의 1
    hanja_after_hangul * 20 < pairs && extension * 3 < pairs
}
