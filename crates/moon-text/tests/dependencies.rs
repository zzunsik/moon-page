//! 의존성이 설계가 기대하는 대로 도는지 본다(docs/architecture.md 2.2절, 5.1절).
//! 버전을 올렸을 때 감지·디코드·해시 결과가 달라지면 여기서 드러난다.

use chardetng::{EncodingDetector, Iso2022JpDetection, Utf8Detection};
use encoding_rs::EUC_KR;

#[test]
fn cp949_text_is_detected_and_decoded() {
    // "똠"은 KS X 1001에 없고 CP949 확장에만 있는 글자다.
    let text = "달빛이 창가에 내려앉았다. 아이는 똠방각하 이야기를 끝까지 읽었다.\r\n";
    let (bytes, _, unmappable) = EUC_KR.encode(text);
    assert!(!unmappable, "시험 문장은 모두 CP949로 쓸 수 있어야 한다");

    let mut detector = EncodingDetector::new(Iso2022JpDetection::Deny);
    detector.feed(&bytes, true);
    let guessed = detector.guess(Some(b"kr"), Utf8Detection::Allow);
    assert_eq!(guessed, EUC_KR, "CP949 문장을 다른 인코딩으로 감지했다");

    let (decoded, _, malformed) = guessed.decode(&bytes);
    assert!(!malformed, "디코드에서 깨진 글자가 나왔다");
    assert_eq!(decoded, text, "디코드한 문장이 원문과 다르다");
}

#[test]
fn blake3_matches_published_vector() {
    // 빈 입력의 공식 시험값: https://github.com/BLAKE3-team/BLAKE3/blob/master/test_vectors/test_vectors.json
    assert_eq!(
        blake3::hash(b"").to_hex().as_str(),
        "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262",
        "BLAKE3 결과가 공식 시험값과 다르다"
    );
}
