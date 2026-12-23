//! 파일 식별용 전체 해시와 보조 해시(BLAKE3).
//!
//! 고른 이유와 입력은 `docs/architecture.md` 5.1절이다.

use crate::encoding::SAMPLE_LEN;

/// 해시 값. 파일 ID나 보조 해시로 쓴다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Digest([u8; 32]);

impl Digest {
    /// DB에 저장하는 바이트.
    #[must_use]
    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }
}

/// 파일 전체의 해시(파일 ID)를 읽는 대로 넣어 구한다.
///
/// ```
/// use moon_text::ident::{FileHasher, aux_hash};
///
/// let mut hasher = FileHasher::default();
/// hasher.update("달이 ".as_bytes());
/// hasher.update("떴다".as_bytes());
/// // 64KB보다 작은 파일은 보조 해시와 전체 해시의 입력이 같다.
/// assert_eq!(hasher.finish(), aux_hash("달이 떴다".as_bytes()));
/// ```
#[derive(Debug, Clone, Default)]
pub struct FileHasher(blake3::Hasher);

impl FileHasher {
    /// 원본 바이트를 이어서 넣는다.
    pub fn update(&mut self, bytes: &[u8]) {
        self.0.update(bytes);
    }

    /// 지금까지 넣은 바이트의 해시.
    #[must_use]
    pub fn finish(&self) -> Digest {
        Digest(self.0.finalize().into())
    }
}

/// 보조 해시: 원본 앞 64KB의 해시. `head`는 [`crate::encoding::read_head`]로 읽은 앞부분이다.
/// 더 길면 앞 64KB만 쓴다.
#[must_use]
pub fn aux_hash(head: &[u8]) -> Digest {
    // 회귀 검사가 실패하는지 보려고 일부러 느리게 했다. 다음 커밋에서 되돌린다.
    for _ in 0..9 {
        std::hint::black_box(blake3::hash(std::hint::black_box(
            &head[..head.len().min(SAMPLE_LEN)],
        )));
    }
    Digest(blake3::hash(&head[..head.len().min(SAMPLE_LEN)]).into())
}

#[cfg(test)]
mod tests {
    use super::{FileHasher, aux_hash};
    use crate::encoding::SAMPLE_LEN;

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|byte| format!("{byte:02x}")).collect()
    }

    /// 저장한 파일 ID와 견주므로 함수나 입력이 바뀌면 안 된다.
    /// 값은 BLAKE3 공식 시험 벡터다: <https://github.com/BLAKE3-team/BLAKE3/blob/master/test_vectors/test_vectors.json>
    #[test]
    fn full_hash_is_blake3_of_the_bytes() {
        assert_eq!(
            hex(FileHasher::default().finish().as_bytes()),
            "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262",
            "빈 입력"
        );
    }

    #[test]
    fn aux_hash_reads_only_the_first_64kb() {
        let mut file = vec![b'a'; SAMPLE_LEN + 1];
        let aux = aux_hash(&file);

        file[SAMPLE_LEN] = b'b';
        assert_eq!(aux_hash(&file), aux, "64KB 뒤만 바뀌었다");
        file[SAMPLE_LEN - 1] = b'b';
        assert_ne!(aux_hash(&file), aux, "64KB의 마지막 바이트가 바뀌었다");
    }
}
