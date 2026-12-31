//! 웹뷰와 주고받는 타입. IPC로 나가는 타입은 이 폴더에만 둔다(docs/architecture.md 2.1절).
//!
//! `#[ts(export)]`를 붙인 타입은 Rust 시험이 `src/lib/ipc/types/`에 `.ts`로 쓴다.
//! 타입을 바꾸면 `npm run check:ipc-types`를 돌리고 바뀌거나 지워진 파일을 함께 커밋한다.

mod app;
#[cfg(test)]
mod command_names;
mod error;
mod font;
mod library;
mod reader;
mod search;
mod settings;

pub use app::{AppEvent, AppInfo, ExternalPage, ProblemReport, UpdateStatus};
pub use error::{AppError, ErrorCode, UiErrorCode};
pub use font::FontInfo;
pub use library::{
    FolderAnswer, FolderCheck, FolderProgress, FolderResult, LibraryView, MovedFolder,
};
pub use reader::{
    BookEvent, Bookmark, Direction, EncodingPreview, NextFile, OpenResult, ReadyBook, SeekTo,
    Segment, SegmentAt, Toc, ViewPos,
};
pub use search::SearchEvent;
pub use settings::Settings;

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::path::Path;

    use regex::Regex;

    use super::command_names::COMMAND_NAMES;

    const COMMANDS_TS: &str = include_str!("../../../src/lib/ipc/commands.ts");

    /// `source`의 `invoke`가 부르는 명령 이름. 주석은 지우고 찾는다.
    ///
    /// 문자열 안의 `//`도 주석으로 본다. 그 줄의 `invoke`가 빠지면 이름이 모자라 시험이 실패한다.
    fn invoked_names(source: &str) -> BTreeSet<String> {
        let comment = Regex::new(r"(?s)/\*.*?\*/|//[^\n]*").unwrap();
        let source = &comment.replace_all(source, " ");
        let call = Regex::new(r"\binvoke\s*[<(]").unwrap();
        let named_call = Regex::new(r#"\binvoke\s*(?:<[^()]*>)?\s*\(\s*['"]([^'"]+)['"]"#).unwrap();
        assert_eq!(
            named_call.find_iter(source).count(),
            call.find_iter(source).count(),
            "commands.ts의 invoke에는 명령 이름을 문자열로 바로 적는다"
        );
        named_call
            .captures_iter(source)
            .map(|c| c[1].to_owned())
            .collect()
    }

    #[test]
    fn command_names_match_commands_ts() {
        let in_rust: BTreeSet<String> = COMMAND_NAMES.iter().map(|&n| n.to_owned()).collect();
        assert_eq!(
            in_rust,
            invoked_names(COMMANDS_TS),
            "왼쪽은 command_names.rs(build.rs), 오른쪽은 commands.ts의 명령 이름이다"
        );
    }

    #[test]
    fn commented_out_invoke_is_not_a_call() {
        let source = "
            // return invoke<A>('line');
            /* invoke('block'); */
            /**
             * invoke('doc');
             */
            return invoke<B>('real'); // invoke('trailing')
        ";
        assert_eq!(
            invoked_names(source),
            BTreeSet::from(["real".to_owned()]),
            "주석 안의 invoke는 호출이 아니다"
        );
    }

    /// 다른 폴더에 쓰면 생성 타입 검사(`check:ipc-types`)가 바뀐 타입을 보지 못한다.
    #[test]
    fn types_are_exported_to_web_source() {
        let export_dir = std::env::var("TS_RS_EXPORT_DIR")
            .expect(".cargo/config.toml의 TS_RS_EXPORT_DIR이 없다");
        let expected = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/lib/ipc/types");
        assert_eq!(
            Path::new(&export_dir).canonicalize().unwrap(),
            expected.canonicalize().unwrap(),
            "ts-rs가 src/lib/ipc/types/가 아닌 곳에 쓴다"
        );
    }
}
