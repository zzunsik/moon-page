//! 웹뷰와 주고받는 타입. IPC로 나가는 타입은 이 폴더에만 둔다(docs/architecture.md 2.1절).
//!
//! `#[ts(export)]`를 붙인 타입은 Rust 시험이 `src/lib/ipc/types/`에 `.ts`로 쓴다.
//! 타입을 바꾸면 `npm run test:rust`를 돌리고 생성된 파일을 함께 커밋한다.

mod app;
#[cfg(test)]
mod command_names;

pub use app::AppInfo;

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::path::Path;

    use regex::Regex;

    use super::command_names::COMMAND_NAMES;

    const COMMANDS_TS: &str = include_str!("../../../src/lib/ipc/commands.ts");

    #[test]
    fn command_names_match_commands_ts() {
        let call = Regex::new(r"\binvoke\s*[<(]").unwrap();
        let named_call = Regex::new(r#"\binvoke\s*(?:<[^()]*>)?\s*\(\s*['"]([^'"]+)['"]"#).unwrap();
        let in_ts: BTreeSet<&str> = named_call
            .captures_iter(COMMANDS_TS)
            .map(|c| c.get(1).unwrap().as_str())
            .collect();

        assert_eq!(
            named_call.find_iter(COMMANDS_TS).count(),
            call.find_iter(COMMANDS_TS).count(),
            "commands.ts의 invoke에는 명령 이름을 문자열로 바로 적는다"
        );
        let in_rust: BTreeSet<&str> = COMMAND_NAMES.iter().copied().collect();
        assert_eq!(
            in_rust, in_ts,
            "왼쪽은 command_names.rs(build.rs), 오른쪽은 commands.ts의 명령 이름이다"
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
