//! `library.db` 사본. 규칙: `docs/architecture.md` 6.4절, 6.6절

use std::{
    fs, io,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};

use rusqlite::{
    Connection, OpenFlags,
    backup::{Backup, StepResult},
    ffi,
};

use super::{LIBRARY_FILE, StoreError, is_empty};

/// 종류마다 남기는 사본 수.
const KEEP: usize = 3;

/// 다른 연결의 잠금이 풀리기를 기다리는 시간.
const LOCK_WAIT: Duration = Duration::from_secs(5);

/// 사본 이름에 쓰는 날짜(`YYYY-MM-DD`). 글자 순서가 곧 날짜 순서다.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Day(pub(super) String);

impl Day {
    /// 이 PC의 시간대로 오늘 날짜.
    ///
    /// 표준 라이브러리에 시간대가 없어 SQLite에 묻는다.
    ///
    /// # Errors
    ///
    /// SQLite를 열지 못하거나 지역 시각을 구하지 못하면 오류다.
    pub fn today() -> Result<Self, StoreError> {
        let day = Connection::open_in_memory()?.query_row(
            "SELECT date('now', 'localtime')",
            [],
            |row| row.get(0),
        )?;
        Ok(Self(day))
    }

    /// `YYYY-MM-DD` 모양만 받는다.
    ///
    /// ```
    /// use moon_library::store::Day;
    ///
    /// assert!(Day::parse("2026-12-23").is_some());
    /// assert!(Day::parse("2026-13-01").is_none());
    /// ```
    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        let shape = text.len() == 10
            && text.bytes().enumerate().all(|(i, b)| match i {
                4 | 7 => b == b'-',
                _ => b.is_ascii_digit(),
            });
        (shape && ("01"..="12").contains(&&text[5..7]) && ("01"..="31").contains(&&text[8..]))
            .then(|| Self(text.to_owned()))
    }
}

/// 하루 한 번 사본을 만드는 일. [`super::Store::daily_backup`]으로 얻는다.
#[derive(Debug, Clone)]
pub struct DailyBackup {
    data_dir: PathBuf,
}

impl DailyBackup {
    pub(super) fn new(data_dir: &Path) -> Self {
        Self {
            data_dir: data_dir.to_owned(),
        }
    }

    /// 오늘 사본이 없으면 만들고 `true`를 돌려준다. 있으면 아무것도 하지 않고 `false`다.
    ///
    /// # Errors
    ///
    /// DB를 읽지 못하거나 사본을 쓰지 못하면 오류다. 연 뒤에 DB가 비었으면 [`StoreError::Corrupt`]다.
    pub fn run(&self, today: &Day) -> Result<bool, StoreError> {
        let source = Connection::open_with_flags(
            self.data_dir.join(LIBRARY_FILE),
            OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?;
        // 빈 DB의 사본이 좋은 사본을 밀어내지 않게 한다.
        if is_empty(&source)? {
            return Err(StoreError::Corrupt);
        }
        create_daily(&source, &self.data_dir, today)
    }
}

pub(super) fn create_daily(
    source: &Connection,
    data_dir: &Path,
    today: &Day,
) -> Result<bool, StoreError> {
    let copy = backups_dir(data_dir)?.join(format!("library-daily-{}.db", today.0));
    if copy.try_exists()? {
        return Ok(false);
    }
    write_copy(source, &copy)?;
    prune(&copy, |name| {
        daily_order(name).map(|day| (day <= *today, day))
    })?;
    Ok(true)
}

pub(super) fn create_before_migration(
    source: &Connection,
    data_dir: &Path,
    target_version: usize,
    today: &Day,
) -> Result<PathBuf, StoreError> {
    // 그날 첫 사본은 덮어쓰지 않는다. 되돌리기 전에 꺼졌다면 지금 DB보다 첫 사본이 온전하다.
    // 지금 상태로 되돌릴 사본도 있어야 하므로 두 번째부터는 다른 이름 하나에 덮어쓴다.
    let dir = backups_dir(data_dir)?;
    let name = format!("library-before-v{target_version}-{}", today.0);
    let mut copy = dir.join(format!("{name}.db"));
    if copy.try_exists()? {
        copy = dir.join(format!("{name}{AGAIN}.db"));
    }
    write_copy(source, &copy)?;
    prune(&copy, |name| {
        before_migration_order(name).map(|key| (key.0 <= *today, key))
    })?;
    Ok(copy)
}

/// 파일을 바꿔치기하지 않고 열린 연결에 덮어쓴다. 남은 WAL이 옛 내용을 다시 얹는 일이 없다.
pub(super) fn restore(conn: &mut Connection, copy: &Path) -> rusqlite::Result<()> {
    // 쓰지는 않는다. 읽기 전용으로 열면 닫을 때 SQLite가 사본 옆의 `-wal`과 `-shm`을 지우지 못한다.
    let source = Connection::open_with_flags(copy, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    copy_all(&source, conn)
}

/// 앱이 만든 사본이 하나라도 있는지 본다.
pub(super) fn any_copy(data_dir: &Path) -> io::Result<bool> {
    let entries = match fs::read_dir(data_dir.join("backups")) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error),
    };
    for entry in entries {
        if entry?.file_name().to_str().is_some_and(is_copy) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn backups_dir(data_dir: &Path) -> io::Result<PathBuf> {
    let dir = data_dir.join("backups");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// 다 쓴 뒤에 이름을 바꾼다. 도중에 꺼져도 반쪽 파일이 사본 이름으로 남지 않는다.
fn write_copy(source: &Connection, copy: &Path) -> Result<(), StoreError> {
    // 지난번에 쓰다 만 파일을 먼저 지워 디스크 자리를 낸다.
    remove_partials(copy);
    let result = write_partial(source, copy);
    if result.is_err() {
        remove_partials(copy);
    }
    result
}

fn write_partial(source: &Connection, copy: &Path) -> Result<(), StoreError> {
    let partial = copy.with_extension("tmp");
    let mut target = Connection::open(&partial)?;
    copy_all(source, &mut target)?;
    target.close().map_err(|(_, error)| error)?;
    fs::rename(&partial, copy)?;
    Ok(())
}

/// `copy`가 있는 폴더에서 쓰다 만 사본과 거기에 딸린 SQLite 파일을 모두 지운다.
///
/// 지우지 못한 파일은 그대로 둔다. 다음 사본을 만들 때 다시 지운다.
fn remove_partials(copy: &Path) {
    let Some(entries) = copy.parent().and_then(|dir| fs::read_dir(dir).ok()) else {
        return;
    };
    for entry in entries.flatten() {
        if entry.file_name().to_str().is_some_and(is_partial) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

fn copy_all(source: &Connection, target: &mut Connection) -> rusqlite::Result<()> {
    let backup = Backup::new(source, target)?;
    let deadline = Instant::now() + LOCK_WAIT;
    // 한 번에 모두 복사한다. 나눠 복사하면 그 사이에 쓴 것이 있을 때마다 처음부터 다시 한다.
    // `run_to_completion`은 잠금이 풀릴 때까지 끝없이 기다리므로 쓰지 않는다.
    while backup.step(-1)? != StepResult::Done {
        if Instant::now() >= deadline {
            let busy = ffi::Error::new(ffi::SQLITE_BUSY);
            return Err(rusqlite::Error::SqliteFailure(busy, None));
        }
        thread::sleep(Duration::from_millis(50));
    }
    Ok(())
}

/// 같은 종류의 사본을 최근 [`KEEP`]개만 남긴다. `order`는 그 종류의 이름이 아니면 `None`이다.
///
/// 방금 만든 `created`는 늘 남긴다. PC 시계가 뒤로 가면 날짜로는 가장 오래된 사본일 수 있다.
/// 오늘보다 뒤 날짜인 사본은 부르는 쪽의 `order`가 가장 오래된 것으로 친다. 시계가 앞서 있을 때
/// 만든 것이라, 최근 것으로 치면 그 날짜가 올 때까지 새 사본의 자리를 차지한다.
fn prune<K: Ord>(created: &Path, order: impl Fn(&str) -> Option<K>) -> io::Result<()> {
    let Some(dir) = created.parent() else {
        return Ok(());
    };
    let mut others = Vec::new();
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path == created {
            continue;
        }
        if let Some(key) = path.file_name().and_then(|n| n.to_str()).and_then(&order) {
            others.push((key, path));
        }
    }
    others.sort_by(|(a, _), (b, _)| b.cmp(a));
    for (_, path) in others.into_iter().skip(KEEP - 1) {
        fs::remove_file(path)?;
    }
    Ok(())
}

fn daily_order(name: &str) -> Option<Day> {
    Day::parse(name.strip_prefix("library-daily-")?.strip_suffix(".db")?)
}

/// 같은 날 다시 만든 마이그레이션 전 사본의 이름 끝.
const AGAIN: &str = "-2";

fn before_migration_order(name: &str) -> Option<(Day, usize, bool)> {
    let (version, day) = name
        .strip_prefix("library-before-v")?
        .strip_suffix(".db")?
        .split_once('-')?;
    let again = day.strip_suffix(AGAIN);
    let day = Day::parse(again.unwrap_or(day))?;
    Some((day, version.parse().ok()?, again.is_some()))
}

fn is_copy(name: &str) -> bool {
    daily_order(name).is_some() || before_migration_order(name).is_some()
}

/// 쓰다 만 사본(`….tmp`)이나 SQLite가 그 옆에 만든 파일의 이름인지 본다.
fn is_partial(name: &str) -> bool {
    let name = ["-journal", "-wal", "-shm"]
        .iter()
        .find_map(|suffix| name.strip_suffix(suffix))
        .unwrap_or(name);
    name.strip_suffix(".tmp")
        .is_some_and(|stem| is_copy(&format!("{stem}.db")))
}
