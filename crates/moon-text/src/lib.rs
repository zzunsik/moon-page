//! 소설 텍스트를 다루는 순수 로직.
//!
//! 입력은 `Read + Seek`이나 바이트 조각이다. 파일 경로, DB, 스레드, Tauri를 모른다.
//! 모듈 구성의 근거는 `docs/architecture.md` 2.2절이다.

// `-D warnings`라 시험이 아닌 코드에서는 쓸 수 없다(docs/architecture.md 8.1절).
#![warn(clippy::unwrap_used)]

pub mod chapter;
pub mod encoding;
pub mod ident;
pub mod paragraph;
pub mod preview;
pub mod scan;
pub mod search;
pub mod segment;
