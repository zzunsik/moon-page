//! 앱 시작과 종료. 지난 실행이 정상 종료했는지 알아챈다(docs/architecture.md 8.3절).

use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

/// 실행 표시 파일과 지난 실행의 결과.
///
/// 앱이 도는 동안 데이터 폴더에 `running` 파일이 있다. 시작할 때 이미 있으면 지난 실행이
/// 패닉, 강제 종료, 전원 차단으로 끝난 것이다.
pub struct Lifecycle {
    marker: PathBuf,
    recovered: AtomicBool,
}

impl Lifecycle {
    /// 실행 표시 파일을 만든다. 단일 인스턴스 검사 뒤, DB를 열기 전에 부른다.
    ///
    /// 단일 인스턴스 검사(#29)가 생기기 전에는 앱을 둘 띄우면 뒤에 뜬 쪽이 비정상 종료로 잘못 안다.
    pub fn start(data_dir: &Path) -> io::Result<Self> {
        fs::create_dir_all(data_dir)?;
        let marker = data_dir.join("running");
        let recovered = match File::create_new(&marker) {
            Ok(_) => false,
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => true,
            Err(error) => return Err(error),
        };
        Ok(Self {
            marker,
            recovered: AtomicBool::new(recovered),
        })
    }

    /// 지난 실행이 비정상 종료됐으면 처음 한 번만 `true`다.
    pub fn take_recovered(&self) -> bool {
        self.recovered.swap(false, Ordering::Relaxed)
    }

    /// 정상 종료를 남긴다. 마지막 위치를 DB에 쓴 뒤 부른다.
    pub fn finish(&self) -> io::Result<()> {
        fs::remove_file(&self.marker)
    }
}

#[cfg(test)]
mod tests {
    use super::Lifecycle;

    #[test]
    fn unfinished_run_is_reported_once() {
        let dir = tempfile::tempdir().unwrap();
        let data_dir = dir.path().join("처음 만드는 폴더");

        let first = Lifecycle::start(&data_dir).unwrap();
        assert!(!first.take_recovered(), "첫 실행이다");
        drop(first);

        let second = Lifecycle::start(&data_dir).unwrap();
        assert!(second.take_recovered(), "앞 실행이 finish 없이 끝났다");
        assert!(!second.take_recovered(), "한 번만 알린다");
        second.finish().unwrap();

        let third = Lifecycle::start(&data_dir).unwrap();
        assert!(!third.take_recovered(), "앞 실행이 정상 종료했다");
    }
}
