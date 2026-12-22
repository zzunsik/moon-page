//! 마이그레이션. 규칙: `docs/architecture.md` 6.4절

use std::path::Path;

use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};

use super::{
    StoreError,
    backup::{self, Day},
};

/// 순서가 곧 스키마 판 번호다. 머지된 파일은 고치지 않고 새 파일을 끝에 더한다.
/// 파일을 더하면 `migrations/LOCK`과 `migrations/schema.sql`도 함께 고친다.
pub(super) const MIGRATIONS: &[&str] = &[include_str!("../../migrations/0001_init.sql")];

/// DB의 스키마 판을 읽는다. 앱이 아는 것보다 크면 [`StoreError::Newer`]다.
pub(super) fn check_version(conn: &Connection, migrations: &[&str]) -> Result<usize, StoreError> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    // 앱은 음수를 쓰지 않는다. 음수면 파일이 깨진 것이다.
    let version = usize::try_from(version).map_err(|_| StoreError::Corrupt)?;
    if version > migrations.len() {
        return Err(StoreError::Newer);
    }
    Ok(version)
}

/// 최신 스키마로 올린다. 실패하면 적용 전 사본으로 되돌린다.
pub(super) fn run(
    conn: &mut Connection,
    data_dir: &Path,
    today: &Day,
    migrations: &[&str],
) -> Result<(), StoreError> {
    // 방금 만든 빈 DB는 남길 것이 없다.
    let copy = if is_empty(conn)? {
        None
    } else {
        // 하루 사본도 올리기 전에 만든다. 뒤에 만들면 그날 사본에 옛 형식이 남지 않는다.
        backup::create_daily(conn, data_dir, today)?;
        Some(backup::create_before_migration(
            conn,
            data_dir,
            migrations.len(),
            today,
        )?)
    };

    // 켜 두면 표를 다시 만드는 마이그레이션의 DROP TABLE이 딸린 줄까지 지운다.
    // 대신 마이그레이션마다 외래 키를 검사한다. https://sqlite.org/lang_altertable.html#otheralter
    conn.pragma_update(None, "foreign_keys", false)?;
    let steps = migrations
        .iter()
        .map(|sql| M::up(sql).foreign_key_check())
        .collect();
    let Err(migration) = Migrations::new(steps).to_latest(conn) else {
        return Ok(());
    };
    let migration = Box::new(migration);

    // 트랜잭션이 되돌리지만, SQL이 중간에 커밋했을 수도 있어 사본으로 한 번 더 되돌린다.
    if let Some(copy) = copy
        && let Err(restore) = backup::restore(conn, &copy)
    {
        return Err(StoreError::RestoreFailed {
            migration,
            restore: Box::new(restore),
        });
    }
    Err(StoreError::MigrationFailed(migration))
}

fn is_empty(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row("SELECT count(*) = 0 FROM sqlite_schema", [], |row| {
        row.get(0)
    })
}
