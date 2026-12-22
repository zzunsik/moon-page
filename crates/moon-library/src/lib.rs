//! 서재 데이터와 책을 여는 흐름.
//!
//! 텍스트 처리는 `moon-text`에 맡기고 Tauri를 모른다.
//! 모듈 구성의 근거는 `docs/architecture.md` 2.1절이다.

pub mod jobs;
pub mod open;
pub mod store;
