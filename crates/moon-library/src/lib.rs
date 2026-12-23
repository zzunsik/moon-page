//! 서재 데이터와 책을 여는 흐름.
//!
//! 텍스트 처리는 `moon-text`에 맡기고 Tauri를 모른다.
//! 모듈 구성의 근거는 `docs/architecture.md` 2.1절이다.

// `-D warnings`라 시험이 아닌 코드에서는 쓸 수 없다(docs/architecture.md 8.1절).
#![warn(clippy::unwrap_used)]

pub mod file_name;
pub mod fonts;
pub mod index;
pub mod intake;
pub mod jobs;
mod natural;
mod nfc;
pub mod open;
pub mod redact;
pub mod store;
