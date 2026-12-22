//! SQLite 저장소: 스키마, 마이그레이션, 백업, 설정.
//!
//! `library.db`는 사용자 데이터, `cache.db`는 다시 만들 수 있는 장 색인이다.
//! 근거: `docs/architecture.md` 6장

mod backup;
mod cache;
mod error;
mod migrate;
mod settings;

#[cfg(test)]
mod tests;

use std::{fs, path::Path};

use rusqlite::{Connection, config::DbConfig};

pub use backup::{DailyBackup, Day};
pub use cache::Cache;
pub use error::StoreError;
pub use settings::{
    Align, Columns, CustomTheme, Font, LibrarySort, LoadedSettings, Margin, ReaderMode, Settings,
    Theme,
};

const LIBRARY_FILE: &str = "library.db";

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
    /// - [`StoreError::Corrupt`]: DB가 깨졌다. 파일은 그대로다.
    /// - [`StoreError::MigrationFailed`]: 스키마를 올리지 못해 이전 상태로 되돌렸다.
    /// - 그 밖의 파일·DB 오류
    pub fn open(data_dir: &Path, today: &Day) -> Result<Self, StoreError> {
        Self::open_with(data_dir, today, migrate::MIGRATIONS)
    }

    fn open_with(data_dir: &Path, today: &Day, migrations: &[&str]) -> Result<Self, StoreError> {
        fs::create_dir_all(data_dir)?;
        let mut conn = Connection::open(data_dir.join(LIBRARY_FILE))?;

        // 검사가 끝나기 전에 닫히면 남아 있던 WAL도 본 파일에 합치지 않는다.
        // 새 스키마이거나 깨진 파일을 건드리지 않기 위해서다.
        conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)?;
        let version = migrate::check_version(&conn, migrations)?;
        quick_check(&conn)?;
        conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, false)?;

        set_wal(&conn)?;
        if version < migrations.len() {
            migrate::run(&mut conn, data_dir, today, migrations)?;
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
