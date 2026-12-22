//! 로그에 남기면 안 되는 값을 감싸는 타입.

use std::fmt;

/// 경로, 파일 이름, 제목, 작가, 본문, 검색어처럼 로그에 남기면 안 되는 값(docs/architecture.md 7.6절).
///
/// `{}`와 `{:?}`로 찍으면 내용 대신 `‹가림›`이 나온다. 내용은 [`expose`](Self::expose)로만 꺼낸다.
///
/// ```
/// use moon_library::redact::Redacted;
///
/// let title = Redacted::new("달빛 아래".to_owned());
/// assert_eq!(format!("{title} {title:?}"), "‹가림› ‹가림›");
/// assert_eq!(title.expose(), "달빛 아래");
/// ```
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct Redacted<T>(T);

impl<T> Redacted<T> {
    /// 값을 감싼다.
    #[must_use]
    pub fn new(value: T) -> Self {
        Self(value)
    }

    /// 내용을 꺼낸다. 꺼낸 값을 로그, 오류 문구, 패닉 메시지에 넣지 않는다.
    #[must_use]
    pub fn expose(&self) -> &T {
        &self.0
    }
}

impl<T> fmt::Display for Redacted<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("‹가림›")
    }
}

impl<T> fmt::Debug for Redacted<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}
