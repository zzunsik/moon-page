//! 문제 보고서(docs/architecture.md 8.2절). 사용자가 직접 붙여 넣는다. 앱은 보내지 않는다.

use std::io;

/// 보고서에 넣는 로그 줄 수.
pub const LOG_LINES: usize = 200;
/// 보고서에 넣는 로그의 최대 글자 수. GitHub 이슈 본문은 65,536자까지 받는다.
const MAX_LOG_CHARS: usize = 60_000;

/// 앱이 도는 환경.
pub struct Environment {
    pub app: String,
    pub os: String,
    pub webview: Option<String>,
}

/// GitHub 이슈에 붙여 넣을 보고서를 만든다. 로그는 이미 가려진 것이다(docs/architecture.md 7.6절).
///
/// 로그를 읽지 못해도 보고서는 만든다.
#[must_use]
pub fn build(environment: &Environment, log: io::Result<String>) -> String {
    let Environment { app, os, webview } = environment;
    let webview = webview.as_deref().unwrap_or("알 수 없음");
    let log = match log {
        Ok(log) if log.is_empty() => "로그가 비어 있다".to_owned(),
        Ok(log) => newest(&log, MAX_LOG_CHARS).to_owned(),
        Err(error) => format!("로그를 읽지 못했다: {:?}", error.kind()),
    };
    format!(
        "## 문제 보고서\n\
         - 앱 버전: {app}\n\
         - OS와 버전: {os}\n\
         - 웹뷰 버전: {webview}\n\
         \n\
         로그 끝부분(시각은 UTC)\n\
         \n\
         ```text\n\
         {log}\n\
         ```\n"
    )
}

/// `max`자를 넘지 않게 오래된 줄부터 뺀다.
fn newest(log: &str, max: usize) -> &str {
    let mut rest = log;
    let mut chars = log.chars().count();
    while chars > max {
        let Some((line, after)) = rest.split_once('\n') else {
            break;
        };
        chars -= line.chars().count() + 1;
        rest = after;
    }
    rest
}

#[cfg(test)]
mod tests {
    use std::io;
    use std::path::PathBuf;

    use log::{Level, Log, Record};
    use moon_library::redact::Redacted;

    use super::{Environment, LOG_LINES, build, newest};
    use crate::logging::{Logger, tail};

    fn environment() -> Environment {
        Environment {
            app: "9.8.7".to_owned(),
            os: "Windows 10.0.26100".to_owned(),
            webview: Some("120.0.0.0".to_owned()),
        }
    }

    #[test]
    fn report_has_environment_and_log_without_private_values() {
        let dir = tempfile::tempdir().unwrap();
        let logger = Logger::open(dir.path()).unwrap();
        let path = Redacted::new(PathBuf::from("/novels/MARKER-PATH.txt"));
        let text = Redacted::new("MARKER-TEXT 달빛이 창가에 앉았다");
        let source = io::Error::new(io::ErrorKind::NotFound, r"C:\novels\MARKER OS.txt");
        for message in [
            format_args!("열기 실패 {path:?} {text}"),
            format_args!("열기 실패 {source:?}"),
            format_args!("색인 실패 book=42"),
        ] {
            logger.log(
                &Record::builder()
                    .level(Level::Error)
                    .target("moon_page_lib::reader")
                    .args(message)
                    .build(),
            );
        }

        let report = build(&environment(), tail(dir.path(), LOG_LINES));
        assert!(
            !report.contains("MARKER"),
            "보고서에 표지가 남았다:\n{report}"
        );
        for kept in [
            "- 앱 버전: 9.8.7\n",
            "- OS와 버전: Windows 10.0.26100\n",
            "- 웹뷰 버전: 120.0.0.0\n",
            "ERROR moon_page_lib::reader 열기 실패 ‹가림› ‹가림›\n",
            "ERROR moon_page_lib::reader 색인 실패 book=42\n```\n",
        ] {
            assert!(report.contains(kept), "보고서에 {kept:?}가 없다:\n{report}");
        }
    }

    #[test]
    fn report_is_made_without_a_log() {
        let dir = tempfile::tempdir().unwrap();
        let environment = Environment {
            webview: None,
            ..environment()
        };
        let report = build(&environment, tail(dir.path(), LOG_LINES));
        assert!(
            report.contains("- 웹뷰 버전: 알 수 없음\n"),
            "웹뷰 버전을 모른다:\n{report}"
        );
        assert!(
            report.contains("로그를 읽지 못했다: NotFound"),
            "로그 파일이 없다:\n{report}"
        );
    }

    #[test]
    fn oldest_lines_are_dropped_to_fit_an_issue() {
        assert_eq!(newest("하나\n둘\n셋", 100), "하나\n둘\n셋");
        assert_eq!(newest("하나\n둘\n셋", 6), "하나\n둘\n셋", "딱 맞는다");
        assert_eq!(newest("하나\n둘\n셋", 5), "둘\n셋");
        assert_eq!(newest("하나\n둘\n셋", 2), "셋");
    }
}
