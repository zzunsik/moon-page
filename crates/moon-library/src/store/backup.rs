//! `library.db` 사본. 규칙: `docs/architecture.md` 6.4절, 6.6절

use std::{
    fs, io,
    path::{Path, PathBuf},
    time::Duration,
};

use rusqlite::{Connection, OpenFlags, backup::Backup};

use super::{LIBRARY_FILE, StoreError};

/// 종류마다 남기는 사본 수.
const KEEP: usize = 3;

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
    /// DB를 읽지 못하거나 사본을 쓰지 못하면 오류다.
    pub fn run(&self, today: &Day) -> Result<bool, StoreError> {
        let source = Connection::open_with_flags(
            self.data_dir.join(LIBRARY_FILE),
            OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?;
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
    prune(&copy, daily_order)?;
    Ok(true)
}

pub(super) fn create_before_migration(
    source: &Connection,
    data_dir: &Path,
    target_version: usize,
    today: &Day,
) -> Result<PathBuf, StoreError> {
    let copy =
        backups_dir(data_dir)?.join(format!("library-before-v{target_version}-{}.db", today.0));
    write_copy(source, &copy)?;
    prune(&copy, before_migration_order)?;
    Ok(copy)
}

/// 파일을 바꿔치기하지 않고 열린 연결에 덮어쓴다. 남은 WAL이 옛 내용을 다시 얹는 일이 없다.
pub(super) fn restore(conn: &mut Connection, copy: &Path) -> rusqlite::Result<()> {
    let source = Connection::open_with_flags(copy, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    copy_all(&source, conn)
}

fn backups_dir(data_dir: &Path) -> io::Result<PathBuf> {
    let dir = data_dir.join("backups");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// 다 쓴 뒤에 이름을 바꾼다. 도중에 꺼져도 반쪽 파일이 사본 이름으로 남지 않는다.
fn write_copy(source: &Connection, copy: &Path) -> Result<(), StoreError> {
    let partial = copy.with_extension("tmp");
    if partial.try_exists()? {
        fs::remove_file(&partial)?;
    }
    let mut target = Connection::open(&partial)?;
    copy_all(source, &mut target)?;
    target.close().map_err(|(_, error)| error)?;
    fs::rename(&partial, copy)?;
    Ok(())
}

fn copy_all(source: &Connection, target: &mut Connection) -> rusqlite::Result<()> {
    // 한 번에 모두 복사한다. 나눠 복사하면 그 사이에 쓴 것이 있을 때마다 처음부터 다시 한다.
    Backup::new(source, target)?.run_to_completion(i32::MAX, Duration::from_millis(50), None)
}

/// 같은 종류의 사본을 최근 [`KEEP`]개만 남긴다. `order`는 그 종류의 이름이 아니면 `None`이다.
///
/// 방금 만든 `created`는 늘 남긴다. PC 시계가 뒤로 가면 날짜로는 가장 오래된 사본일 수 있다.
fn prune<K: Ord>(created: &Path, order: fn(&str) -> Option<K>) -> io::Result<()> {
    let Some(dir) = created.parent() else {
        return Ok(());
    };
    let mut others = Vec::new();
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path == created {
            continue;
        }
        if let Some(key) = path.file_name().and_then(|n| n.to_str()).and_then(order) {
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

fn before_migration_order(name: &str) -> Option<(Day, usize)> {
    let (version, day) = name
        .strip_prefix("library-before-v")?
        .strip_suffix(".db")?
        .split_once('-')?;
    Some((Day::parse(day)?, version.parse().ok()?))
}
