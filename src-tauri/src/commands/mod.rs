//! 웹뷰가 부르는 IPC 명령. 판단 로직은 `moon-library`에 둔다(docs/architecture.md 2.3절).
//! 명령을 더하거나 이름을 바꾸면 `ipc/command_names.rs`와 capabilities도 바꾼다.

pub mod app;
pub mod bookmark;
pub mod font;
pub mod group;
pub mod library;
pub mod moved_folder;
pub mod reader;
pub mod search;
pub mod settings;
pub mod window;
pub mod work;
