//! 실제 앱 계측(docs/architecture.md 9장). 기능 플래그 `perf`로 빌드할 때만 기록한다.
//!
//! 배포 빌드에서는 함수가 모두 비어 있다. 기록에는 코드에 적어 둔 이름과 시각만 남는다. 본문, 파일
//! 이름, 경로, 검색어를 넣지 못하게 [`mark`]는 `&'static str`만 받는다.

pub use record::{init, mark, start};

// 시험에서도 컴파일해 기본 검사가 이 코드를 보게 한다.
#[cfg(any(test, feature = "perf"))]
mod record {
    use std::fs::File;
    use std::io::Write;
    use std::path::Path;
    use std::sync::{LazyLock, Mutex, OnceLock, PoisonError};
    use std::time::{Instant, SystemTime, UNIX_EPOCH};

    /// 데이터 폴더에 쓰는 기록. 한 줄에 `{"name":"file_open","at":유닉스 시각(ms)}` 하나다.
    pub(super) const FILE_NAME: &str = "perf.jsonl";

    static FILE: OnceLock<Mutex<File>> = OnceLock::new();
    /// 앱을 시작한 때. 구간은 `Instant`로 재고, 시각은 웹뷰의 것과 견주게 유닉스 시각으로 적는다.
    static STARTED: LazyLock<(SystemTime, Instant)> =
        LazyLock::new(|| (SystemTime::now(), Instant::now()));

    /// 앱을 시작한 때를 잡는다. 가장 먼저 부른다.
    pub fn start() {
        LazyLock::force(&STARTED);
    }

    /// `data_dir`에 기록하기 시작한다. 앞 실행의 기록은 지운다.
    pub fn init(data_dir: &Path) {
        match File::create(data_dir.join(FILE_NAME)) {
            Ok(file) => {
                let _ = FILE.set(Mutex::new(file));
                write("start", STARTED.1);
            }
            Err(error) => log::error!("계측 기록을 만들지 못했다: {:?}", error.kind()),
        }
    }

    /// 지금을 `name`으로 남긴다. [`init`]을 부르기 전이면 아무 일도 없다.
    pub fn mark(name: &'static str) {
        write(name, Instant::now());
    }

    /// 앱이 갑자기 끝나도 남게 바로 쓴다.
    fn write(name: &'static str, at: Instant) {
        let Some(file) = FILE.get() else { return };
        let (epoch, started) = *STARTED;
        let since_epoch = epoch.duration_since(UNIX_EPOCH).unwrap_or_default();
        let at = (since_epoch + at.duration_since(started)).as_secs_f64() * 1000.0;
        let line = format!("{{\"name\":\"{name}\",\"at\":{at:.3}}}\n");
        let mut file = file.lock().unwrap_or_else(PoisonError::into_inner);
        if let Err(error) = file.write_all(line.as_bytes()) {
            log::error!("계측 기록을 쓰지 못했다: {:?}", error.kind());
        }
    }
}

#[cfg(not(any(test, feature = "perf")))]
mod record {
    use std::path::Path;

    pub fn start() {}
    pub fn init(_: &Path) {}
    pub fn mark(_: &'static str) {}
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    use serde_json::Value;

    use super::record::FILE_NAME;
    use super::{init, mark, start};

    include!("ipc/command_names.rs");

    fn now() -> f64 {
        let since_epoch = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
        since_epoch.as_secs_f64() * 1000.0
    }

    #[test]
    fn marks_are_names_and_times_in_order() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(FILE_NAME), "앞 실행의 기록\n").unwrap();

        let before = now();
        start();
        mark("too_early");
        init(dir.path());
        mark("file_open");
        mark("page");
        let after = now();

        let text = fs::read_to_string(dir.path().join(FILE_NAME)).unwrap();
        let lines: Vec<Value> = text
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let names: Vec<&str> = lines
            .iter()
            .map(|line| line["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, ["start", "file_open", "page"]);
        let mut last = before - 1.0;
        for line in &lines {
            assert_eq!(line.as_object().unwrap().len(), 2, "이름과 시각만 남긴다");
            let at = line["at"].as_f64().unwrap();
            assert!(last <= at && at <= after + 1.0, "{last} {at} {after}");
            last = at;
        }
    }

    #[test]
    fn default_build_has_no_instrumentation() {
        let enabled = cfg!(feature = "perf");
        assert!(!enabled, "perf는 기본 기능이 아니어야 한다");
        let commands = COMMAND_NAMES.iter().filter(|name| name.contains("perf"));
        assert_eq!(commands.count(), 0, "계측은 앱 명령을 더하지 않는다");
    }
}
