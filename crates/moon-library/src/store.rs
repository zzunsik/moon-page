//! SQLite 저장소: 스키마, 마이그레이션, 백업, 설정.
//!
//! `library.db`는 사용자 데이터, `cache.db`는 다시 만들 수 있는 장 색인이다.
//! 근거: `docs/architecture.md` 6장

mod app_state;
mod backup;
mod books;
mod cache;
mod error;
mod fonts;
mod migrate;
pub(crate) mod path_key;
mod settings;
mod window_state;

#[cfg(test)]
mod tests;

use std::{fs, io, path::Path};

use rusqlite::{Connection, config::DbConfig};

pub use app_state::{UnseenUpdate, UpdateCheck};
pub use backup::{DailyBackup, Day};
pub(crate) use books::{
    Before, BookFile, Hashed, Identified, LastRead, Opening, Overrides, PathId, Seat, Settled,
    ShelfRow, WorkRow,
};
pub use books::{
    BookId, Bookmark, BookmarkId, Candidate, GroupId, LastVisit, LeftWork, Pick, Position, Stamp,
    WorkId,
};
pub use cache::{Cache, IndexKey};
pub use error::StoreError;
pub use fonts::{FontId, UserFont};
pub use settings::{
    Align, Columns, CustomTheme, Font, LibraryShelves, LibrarySort, LoadedSettings, Margin,
    ReaderMode, Settings, Theme,
};
pub use window_state::WindowState;

const LIBRARY_FILE: &str = "library.db";

/// SQLite 파일 머리말의 길이. https://sqlite.org/fileformat2.html#the_database_header
const HEADER_LEN: u64 = 100;

/// `library.db`를 쓰는 연결 하나.
#[derive(Debug)]
pub struct Store {
    conn: Connection,
    daily_backup: DailyBackup,
}

impl Store {
    /// 데이터 폴더의 `library.db`를 연다. 없으면 만들고, 옛 스키마면 사본을 남긴 뒤 올린다.
    ///
    /// 손상 검사를 통과한 뒤에만 사본을 만든다. 깨진 DB의 사본이 좋은 사본을 밀어내지 않게 한다.
    ///
    /// # Errors
    ///
    /// - [`StoreError::Newer`]: 앱보다 새 스키마다. 파일은 그대로다.
    /// - [`StoreError::Corrupt`]: DB가 깨졌거나, 사본이나 WAL이 있는데 DB가 비었거나 없다. 파일은 그대로다.
    /// - [`StoreError::MigrationFailed`]: 스키마를 올리지 못해 이전 상태로 되돌렸다.
    /// - [`StoreError::RestoreFailed`]: 스키마를 올리지 못했고 되돌리지도 못했다.
    /// - 그 밖의 파일·DB 오류
    pub fn open(data_dir: &Path, today: &Day) -> Result<Self, StoreError> {
        Self::open_with(data_dir, today, migrate::MIGRATIONS)
    }

    /// [`Store::open`]과 같고, 새로 만든 DB에는 `app_version`을 확인한 버전으로 적는다.
    /// [`Store::unseen_update`]가 첫 설치를 업데이트와 구별하게 한다.
    ///
    /// # Errors
    ///
    /// [`Store::open`]과 같다.
    pub fn open_in_app(
        data_dir: &Path,
        today: &Day,
        app_version: &str,
    ) -> Result<Self, StoreError> {
        Self::open_or_create(data_dir, today, migrate::MIGRATIONS, Some(app_version))
    }

    fn open_with(data_dir: &Path, today: &Day, migrations: &[&str]) -> Result<Self, StoreError> {
        Self::open_or_create(data_dir, today, migrations, None)
    }

    fn open_or_create(
        data_dir: &Path,
        today: &Day,
        migrations: &[&str],
        app_version: Option<&str>,
    ) -> Result<Self, StoreError> {
        fs::create_dir_all(data_dir)?;
        // SQLite는 없는 파일과 0바이트 파일을 새 DB로 열고 남은 WAL을 지운다. 그래서 열기 전에 본다.
        check_file(data_dir)?;
        let mut conn = Connection::open(data_dir.join(LIBRARY_FILE))?;

        // 검사가 끝나기 전에 닫히면 남아 있던 WAL도 본 파일에 합치지 않는다.
        // 새 스키마이거나 깨진 파일을 건드리지 않기 위해서다.
        conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)?;
        let version = migrate::check_version(&conn, migrations)?;
        quick_check(&conn)?;
        let first_run = is_empty(&conn)?;
        if first_run && backup::any_copy(data_dir)? {
            return Err(StoreError::Corrupt);
        }
        conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, false)?;

        set_wal(&conn)?;
        if version < migrations.len() {
            let last;
            let mut steps = migrations.to_vec();
            if first_run
                && let Some(app_version) = app_version
                && let Some(step) = steps.last_mut()
            {
                // 표를 만든 뒤 버전을 적기 전에 꺼지면 다음 실행이 업데이트로 오해한다. 그래서 표를 만드는
                // 트랜잭션에서 함께 적는다.
                last = format!("{step}\n{}", app_state::insert_last_version(app_version));
                *step = &last;
            }
            migrate::run(&mut conn, data_dir, today, &steps)?;
        }
        if first_run {
            // 첫 스키마를 WAL에만 두면, 전원이 끊겨 WAL을 잃었을 때 본 파일은 비고 하루 사본만 남아
            // 다음 실행이 손상으로 본다. 사본을 만들기 전에 본 파일로 옮긴다.
            conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?;
        }
        conn.pragma_update(None, "foreign_keys", true)?;

        Ok(Self {
            conn,
            daily_backup: DailyBackup::new(data_dir),
        })
    }

    /// 하루 사본을 만드는 일. 자기 연결을 쓰므로 뒤 작업 스레드로 넘겨 돌린다.
    ///
    /// 저장소를 연 뒤에만 얻을 수 있어 손상 검사를 통과한 DB만 복사한다.
    #[must_use]
    pub fn daily_backup(&self) -> DailyBackup {
        self.daily_backup.clone()
    }
}

/// 내용을 잃은 `library.db`를 새 DB로 열지 않게 막는다.
///
/// 새 DB로 열면 빈 DB의 하루 사본이 좋은 사본을 밀어낸다. 사본은 빈 DB에서 만들지 않으므로,
/// 사본이 있는데 DB가 없거나 비었으면 데이터를 잃은 것이다. 사본도 WAL도 없으면 첫 실행이거나
/// 첫 실행이 파일을 만들다 꺼진 것이다.
fn check_file(data_dir: &Path) -> Result<(), StoreError> {
    let lost = match file_len(&data_dir.join(LIBRARY_FILE))? {
        0 => file_len(&data_dir.join("library.db-wal"))? > 0 || backup::any_copy(data_dir)?,
        len => len < HEADER_LEN,
    };
    if lost {
        Err(StoreError::Corrupt)
    } else {
        Ok(())
    }
}

/// 파일 크기. 없으면 0이다.
fn file_len(path: &Path) -> io::Result<u64> {
    match fs::metadata(path) {
        Ok(metadata) => Ok(metadata.len()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(0),
        Err(error) => Err(error),
    }
}

/// 표가 하나도 없는 DB인지 본다.
fn is_empty(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row("SELECT count(*) = 0 FROM sqlite_schema", [], |row| {
        row.get(0)
    })
}

fn set_wal(conn: &Connection) -> rusqlite::Result<()> {
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")
}

fn quick_check(conn: &Connection) -> Result<(), StoreError> {
    let result: String = conn.query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
    if result == "ok" {
        Ok(())
    } else {
        Err(StoreError::Corrupt)
    }
}
