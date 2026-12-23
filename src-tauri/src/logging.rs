//! 로그 파일과 패닉 훅(docs/architecture.md 7.6절, 8.2절, 8.3절).
//!
//! 로그에는 경로, 파일 이름, 제목, 작가, 본문, 검색어를 남기지 않는다. 그런 값은
//! `moon_library::redact::Redacted`로 감싼다. `io::Error`는 `kind()`만 적는다.
//! 여기서 경로 모양을 한 번 더 가리지만, 본문이나 제목은 알아볼 수 없다.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::panic::{self, Location};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, PoisonError};

use log::{LevelFilter, Log, Metadata, Record};
use regex::Regex;
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

/// 로그 파일 하나의 최대 크기.
const MAX_BYTES: u64 = 1024 * 1024;
/// 지금 파일 말고 남기는 옛 파일 수.
const OLD_FILES: u32 = 3;
/// 로그 한 줄에 적는 메시지의 최대 글자 수.
const MAX_CHARS: usize = 500;
/// 로그를 남기는 크레이트. 의존성은 무엇을 적을지 통제할 수 없어 뺀다.
const OWN_CRATES: [&str; 3] = ["moon_page_lib", "moon_library", "moon_text"];

const LEVEL: LevelFilter = if cfg!(debug_assertions) {
    LevelFilter::Debug
} else {
    LevelFilter::Info
};

/// `dir`에 로그를 남기기 시작하고 패닉 훅을 단다.
///
/// # Errors
///
/// 로그 파일을 열지 못하면 실패한다. 앱은 로그 없이 돌 수 있다.
pub fn init(dir: &Path) -> io::Result<()> {
    if log::set_boxed_logger(Box::new(Logger::open(dir)?)).is_ok() {
        log::set_max_level(LEVEL);
        install_panic_hook();
    }
    Ok(())
}

/// 데이터 폴더 안의 로그 폴더.
#[must_use]
pub fn dir(data_dir: &Path) -> PathBuf {
    data_dir.join("logs")
}

/// 로그의 마지막 `lines`줄. 지금 파일이 짧으면 바로 앞 파일에서 이어 채운다.
///
/// # Errors
///
/// 지금 로그 파일을 읽지 못하면 실패한다.
pub fn tail(dir: &Path, lines: usize) -> io::Result<String> {
    // 쓰다가 앱이 끊기면 마지막 글자가 깨져 있을 수 있다.
    let read = |old| fs::read(path(dir, old)).map(|b| String::from_utf8_lossy(&b).into_owned());
    let mut text = read(0)?;
    if text.lines().count() < lines {
        text.insert_str(0, &read(1).unwrap_or_default());
    }
    let skipped = text.lines().count().saturating_sub(lines);
    Ok(text.lines().skip(skipped).collect::<Vec<_>>().join("\n"))
}

/// 패닉을 로그에만 남긴다. DB를 만지지 않는다. DB 잠금을 쥔 스레드가 패닉하면 멈추기 때문이다.
fn install_panic_hook() {
    let default_hook = panic::take_hook();
    panic::set_hook(Box::new(move |info| {
        let place = info.location().map(place).unwrap_or_default();
        let message = info.payload_as_str().unwrap_or("메시지 없음");
        log::error!("패닉 {place}: {message}");
        // 기본 훅은 가리지 않은 메시지를 콘솔에 찍는다. 개발할 때만 쓴다.
        if cfg!(debug_assertions) {
            default_hook(info);
        }
    }));
}

/// 패닉 위치. 의존성의 위치는 빌드한 컴퓨터의 절대 경로라 끝 세 마디만 남긴다.
fn place(location: &Location<'_>) -> String {
    let mut parts: Vec<&str> = location.file().rsplit(['/', '\\']).take(3).collect();
    parts.reverse();
    format!("{}:{}", parts.join("/"), location.line())
}

/// 로그를 파일에 쓰는 기록기.
pub struct Logger(Mutex<LogFile>);

impl Logger {
    /// `dir`의 로그 파일에 이어 쓴다.
    pub fn open(dir: &Path) -> io::Result<Self> {
        LogFile::open(dir).map(|file| Self(Mutex::new(file)))
    }
}

impl Log for Logger {
    fn enabled(&self, metadata: &Metadata<'_>) -> bool {
        let name = metadata.target().split("::").next().unwrap_or_default();
        metadata.level() <= LEVEL && OWN_CRATES.contains(&name)
    }

    fn log(&self, record: &Record<'_>) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let time = OffsetDateTime::now_utc()
            .truncate_to_second()
            .format(&Rfc3339)
            .unwrap_or_default();
        // 잠그기 전에 메시지를 다 만든다. 만들다 패닉하면 패닉 훅이 같은 잠금을 기다리게 된다.
        let line = format!(
            "{time} {} {} {}\n",
            record.level(),
            record.target(),
            clean(&record.args().to_string())
        );
        // 로그를 쓰지 못해도 앱은 계속 돈다.
        let _ = self
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .write(line.as_bytes());
    }

    fn flush(&self) {}
}

/// 경로를 가리고 한 줄로 만든 뒤 [`MAX_CHARS`]에서 자른다.
fn clean(message: &str) -> String {
    hide_paths(message)
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(MAX_CHARS)
        .collect()
}

/// 경로 모양(`X:\…`, `\\…`, `/…`)을 `‹경로›`로 바꾼다.
///
/// 파일 이름에는 빈칸과 대부분의 문장 부호가 들어갈 수 있어 경로의 끝을 알 수 없다.
/// 큰따옴표로 감싼 경로는 닫는 따옴표까지, 그 밖에는 메시지 끝까지 가린다.
///
/// 글자 바로 뒤에 붙은 `/`는 경로인지 알기 어려워 다 가리지 못한다.
/// - 한글처럼 영문·숫자가 아닌 글자 뒤: 빈칸 없이 `/`가 한 번 더 나올 때만 가린다. `읽기/쓰기`와
///   구별할 수 없어 `경로는/달.txt`와 `경로는/내 책/달.txt`는 남는다.
/// - 영문·숫자 뒤: 가리지 않는다. 패닉 위치(`src-tauri/src/logging.rs`)와 구별할 수 없어
///   `path/home/달.txt`는 남는다.
///
/// 거꾸로 경로가 아닌 글을 가릴 때도 있다. 한글 낱말을 `/`로 셋 이상 이으면(`읽기/쓰기/삭제 실패: NotFound`)
/// 그 뒤가 메시지 끝까지 가려져 오류 종류가 남지 않는다. 로그 문구에는 그렇게 쓰지 않는다.
fn hide_paths(message: &str) -> String {
    static QUOTED: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?s)"(?:[A-Za-z]:[\\/]|\\\\|/)(?:[^"\\]|\\.)*""#).expect("고정된 정규식")
    });
    // `file:///`의 `e:/`는 드라이브로 보지 않는다.
    static BARE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?s)(?:[A-Za-z]:(?:\\|/[^/])|\\\\|\B/\S|(?-u:\B)/[^\s/]+/).*")
            .expect("고정된 정규식")
    });
    let message = QUOTED.replace_all(message, "\"‹경로›\"");
    BARE.replace(&message, "‹경로›").into_owned()
}

/// 크기가 [`MAX_BYTES`]를 넘지 않게 돌려 쓰는 로그 파일.
struct LogFile {
    dir: PathBuf,
    file: File,
    size: u64,
}

impl LogFile {
    fn open(dir: &Path) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(path(dir, 0))?;
        let size = file.metadata()?.len();
        Ok(Self {
            dir: dir.to_owned(),
            file,
            size,
        })
    }

    fn write(&mut self, line: &[u8]) -> io::Result<()> {
        let len = line.len() as u64;
        if self.size + len > MAX_BYTES {
            self.rotate()?;
        }
        self.file.write_all(line)?;
        self.size += len;
        Ok(())
    }

    fn rotate(&mut self) -> io::Result<()> {
        for old in (0..OLD_FILES).rev() {
            // 아직 없는 옛 파일이 있을 수 있다. 지금 파일을 옮기지 못했으면 아래에서 비워 크기 상한을 지킨다.
            let _ = fs::rename(path(&self.dir, old), path(&self.dir, old + 1));
        }
        self.file = File::create(path(&self.dir, 0))?;
        self.size = 0;
        Ok(())
    }
}

/// 0은 지금 파일, 1부터는 옛 파일이다. 숫자가 클수록 오래됐다.
fn path(dir: &Path, old: u32) -> PathBuf {
    dir.join(match old {
        0 => "moon-page.log".to_owned(),
        _ => format!("moon-page.{old}.log"),
    })
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::io;
    use std::path::PathBuf;

    use moon_library::jobs::{JobPanicked, JobRunner};
    use moon_library::redact::Redacted;

    use super::{LogFile, MAX_BYTES, MAX_CHARS, clean, init, path, tail};

    /// 읽지 않아도 `Debug`로 로그에 나갈 수 있는 값이다.
    #[derive(Debug)]
    #[expect(dead_code)]
    struct OpenFailed {
        path: Redacted<PathBuf>,
        text: Redacted<String>,
        source: io::Error,
    }

    /// 로거와 패닉 훅은 프로세스에 하나다. `init`을 부르는 시험은 이것과 `commands::reader`의 것뿐이고
    /// nextest가 프로세스를 나눠 돌린다.
    #[test]
    fn log_file_has_no_private_values() {
        let dir = tempfile::tempdir().unwrap();
        init(dir.path()).unwrap();

        let error = OpenFailed {
            path: Redacted::new(PathBuf::from("/novels/MARKER-PATH.txt")),
            text: Redacted::new("MARKER-TEXT 달빛이 창가에 앉았다".to_owned()),
            source: io::Error::new(
                io::ErrorKind::NotFound,
                r"C:\novels\MARKER OS.txt: 찾을 수 없음",
            ),
        };
        log::error!("열기 실패 {error:?}");
        log::error!("열기 실패 {} {}", error.path, error.text);
        log::error!(target: "some_dependency", "MARKER-DEPENDENCY");

        let job = JobRunner::new().unwrap().spawn(|| {
            panic!("읽지 못함: /novels/MARKER PANIC.txt");
        });
        assert_eq!(job.join(), Err(JobPanicked));

        let log = fs::read_to_string(path(dir.path(), 0)).unwrap();
        assert!(!log.contains("MARKER"), "로그에 표지가 남았다:\n{log}");
        assert_eq!(
            log.lines().count(),
            3,
            "의존성의 로그는 남기지 않는다:\n{log}"
        );
        for kept in [
            "ERROR moon_page_lib::logging::tests 열기 실패",
            "NotFound",
            "패닉 src-tauri/src/logging.rs:",
            "읽지 못함: ‹경로›",
        ] {
            assert!(log.contains(kept), "로그에 {kept:?}가 없다:\n{log}");
        }
    }

    #[test]
    fn paths_are_hidden() {
        for (message, expected) in [
            (r"열기 C:\책\달 빛.txt 실패", "열기 ‹경로›"),
            (r"파일D:/책/달.txt", "파일‹경로›"),
            (r"공유 \\server\책\달.txt", "공유 ‹경로›"),
            ("열기 /home/책/달 빛.txt", "열기 ‹경로›"),
            ("(file:///home/달.txt)", "(file:‹경로›"),
            (
                r#"path: "C:\\책\\달 \"빛\".txt", code: 2"#,
                r#"path: "‹경로›", code: 2"#,
            ),
            (
                r#"path: "/책/달.txt" 다음 /책/별.txt"#,
                r#"path: "‹경로›" 다음 ‹경로›"#,
            ),
            ("읽기/쓰기 3/5, 1 / 2", "읽기/쓰기 3/5, 1 / 2"),
        ] {
            assert_eq!(clean(message), expected, "입력: {message}");
        }
    }

    #[test]
    fn paths_right_after_letters_are_hidden() {
        for (message, expected) in [
            (r"pathC:\책\달.txt", "path‹경로›"),
            ("pathC:/책/달.txt", "path‹경로›"),
            (r"path\\server\책\달.txt", "path‹경로›"),
            ("경로는/home/책/달.txt", "경로는‹경로›"),
            // 가리지 못하는 모양이다. `읽기/쓰기`, 소스 위치와 구별할 수 없다.
            ("경로는/달.txt", "경로는/달.txt"),
            ("src-tauri/src/logging.rs:1", "src-tauri/src/logging.rs:1"),
        ] {
            assert_eq!(clean(message), expected, "입력: {message}");
        }
    }

    #[test]
    fn message_is_one_short_line() {
        assert_eq!(clean("첫 줄\r\n둘째 줄"), "첫 줄  둘째 줄");
        assert_eq!(clean(&"가".repeat(MAX_CHARS + 1)), "가".repeat(MAX_CHARS));
    }

    #[test]
    fn log_files_stay_under_the_limit() {
        let dir = tempfile::tempdir().unwrap();
        let line = |n: u64| format!("{n:>999}\n");
        let lines = 6 * MAX_BYTES / 1000;
        let mut file = LogFile::open(dir.path()).unwrap();
        for n in 0..lines {
            // 앱을 다시 켜도 이어 쓰는 파일의 크기를 센다.
            if n % 500 == 0 {
                file = LogFile::open(dir.path()).unwrap();
            }
            file.write(line(n).as_bytes()).unwrap();
        }

        let mut names = Vec::new();
        for entry in fs::read_dir(dir.path()).unwrap() {
            let entry = entry.unwrap();
            let size = entry.metadata().unwrap().len();
            assert!(
                size <= MAX_BYTES,
                "{:?}가 1MB를 넘는다: {size}",
                entry.file_name()
            );
            names.push(entry.file_name().into_string().unwrap());
        }
        names.sort();
        assert_eq!(
            names,
            [
                "moon-page.1.log",
                "moon-page.2.log",
                "moon-page.3.log",
                "moon-page.log"
            ]
        );

        // 오래된 파일부터 이어 붙이면 최근 기록이 빠짐없이 차례로 남아 있다.
        let kept: String = (0..=3)
            .rev()
            .map(|old| fs::read_to_string(path(dir.path(), old)).unwrap())
            .collect();
        let first = lines - kept.len() as u64 / 1000;
        let expected: String = (first..lines).map(line).collect();
        assert!(kept == expected, "최근 기록이 빠지거나 순서가 바뀌었다");
        assert!(
            kept.len() as u64 > 3 * MAX_BYTES - 3000,
            "옛 파일 셋이 차 있어야 한다"
        );
    }

    #[test]
    fn tail_continues_from_the_previous_file() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(path(dir.path(), 0), "4\n5\n").unwrap();
        assert_eq!(tail(dir.path(), 3).unwrap(), "4\n5", "앞 파일이 없다");

        fs::write(path(dir.path(), 1), "1\n2\n3\n").unwrap();
        assert_eq!(tail(dir.path(), 3).unwrap(), "3\n4\n5");
        assert_eq!(tail(dir.path(), 1).unwrap(), "5");
    }
}
