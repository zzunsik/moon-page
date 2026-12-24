//! 유니코드 정규화. 같은 글자가 자모로 나뉘어 있어도(NFD) 같게 견준다.

use std::borrow::Cow;

use icu_normalizer::ComposingNormalizerBorrowed;

/// 견주는 데에만 쓴다. 저장하거나 보이는 글은 받은 그대로 둔다.
pub(crate) fn nfc(text: &str) -> Cow<'_, str> {
    ComposingNormalizerBorrowed::new_nfc().normalize(text)
}
