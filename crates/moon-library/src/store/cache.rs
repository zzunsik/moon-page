//! `cache.db`: 다시 만들 수 있는 장 색인. 마이그레이션 없이 지우고 새로 만든다.

use std::{fs, io, path::Path};

use rusqlite::{Connection, params};

use super::{StoreError, set_wal};

const CACHE_FILE: &str = "cache.db";

/// `SCHEMA`를 바꾸면 올린다. 다른 판의 파일은 지우고 새로 만든다.
const SCHEMA_VERSION: &str = "1";

const SCHEMA: &str = "
CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;
CREATE TABLE chapter_index (
    file_id BLOB NOT NULL,
    rules_version INTEGER NOT NULL,
    encoding TEXT NOT NULL,
    unwrap INTEGER NOT NULL CHECK (unwrap IN (0, 1)),
    kind TEXT NOT NULL CHECK (kind IN ('chapters', 'parts')),
    entries BLOB NOT NULL,
    built_at INTEGER NOT NULL,
    PRIMARY KEY (file_id, rules_version, encoding, unwrap)
) STRICT;
";

/// `cache.db` 연결.
#[derive(Debug)]
pub struct Cache {
    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "장 색인을 넣고 꺼내는 일은 #27이 더한다")
    )]
    pub(super) conn: Connection,
}

impl Cache {
    /// 데이터 폴더의 `cache.db`를 연다. 스키마 판이 다르거나 열 수 없으면 새로 만든다.
    /// 장 규칙 판이 `rules_version`과 다른 색인은 지운다.
    ///
    /// # Errors
    ///
    /// 새로 만들지도 못하면 오류다.
    pub fn open(data_dir: &Path, rules_version: u32) -> Result<Self, StoreError> {
        fs::create_dir_all(data_dir)?;
        let path = data_dir.join(CACHE_FILE);
        let conn = match open_current(&path, rules_version) {
            Ok(Some(conn)) => conn,
            Ok(None) | Err(_) => {
                remove(&path)?;
                create(&path)?
            }
        };
        Ok(Self { conn })
    }
}

/// 지금 스키마 판이면 연결을, 새로 만들어야 하면 `None`을 돌려준다.
fn open_current(path: &Path, rules_version: u32) -> Result<Option<Connection>, StoreError> {
    if !path.try_exists()? {
        return Ok(None);
    }
    let conn = Connection::open(path)?;
    let version: String = conn.query_row(
        "SELECT value FROM meta WHERE key = 'schema_version'",
        [],
        |row| row.get(0),
    )?;
    if version != SCHEMA_VERSION {
        return Ok(None);
    }
    set_wal(&conn)?;
    conn.execute(
        "DELETE FROM chapter_index WHERE rules_version <> ?1",
        [rules_version],
    )?;
    Ok(Some(conn))
}

fn create(path: &Path) -> Result<Connection, StoreError> {
    let mut conn = Connection::open(path)?;
    set_wal(&conn)?;
    let tx = conn.transaction()?;
    tx.execute_batch(SCHEMA)?;
    tx.execute(
        "INSERT INTO meta (key, value) VALUES ('schema_version', ?1)",
        params![SCHEMA_VERSION],
    )?;
    tx.commit()?;
    Ok(conn)
}

/// WAL 파일도 함께 지운다. 남기면 새 파일에 옛 내용이 얹힐 수 있다.
fn remove(path: &Path) -> io::Result<()> {
    for suffix in ["", "-wal", "-shm"] {
        let mut name = path.as_os_str().to_owned();
        name.push(suffix);
        match fs::remove_file(&name) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
            _ => {}
        }
    }
    Ok(())
}
