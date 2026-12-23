//! `cache.db`: 다시 만들 수 있는 장 색인. 마이그레이션 없이 지우고 새로 만든다.

use std::{fs, io, path::Path};

use moon_text::chapter::{Entry, Toc, TocKind};
use rusqlite::{Connection, ErrorCode, OptionalExtension, config::DbConfig, params};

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
    pub(super) conn: Connection,
    rules_version: u32,
}

/// 장 색인을 찾는 값. 장 규칙의 판은 [`Cache`]가 더한다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct IndexKey<'a> {
    /// 파일 전체의 해시(docs/architecture.md 5.1절).
    pub file_id: &'a [u8],
    /// 색인할 때 쓴 인코딩의 이름.
    pub encoding: &'a str,
    /// 하드 랩을 풀었는지.
    pub unwrap: bool,
}

impl Cache {
    /// 데이터 폴더의 `cache.db`를 연다. 스키마 판이 다르거나 읽을 수 없으면 새로 만든다.
    /// 장 규칙 판이 `rules_version`과 다른 색인은 지운다.
    ///
    /// # Errors
    ///
    /// 잠겼거나 디스크가 가득 찼으면 파일을 그대로 두고 오류를 돌려준다. 새로 만들지 못해도 오류다.
    pub fn open(data_dir: &Path, rules_version: u32) -> Result<Self, StoreError> {
        fs::create_dir_all(data_dir)?;
        let path = data_dir.join(CACHE_FILE);
        let conn = match open_current(&path, rules_version) {
            Ok(Some(conn)) => conn,
            Err(error) if is_temporary(&error) => return Err(error),
            Ok(None) | Err(_) => rebuild(&path)?,
        };
        Ok(Self {
            conn,
            rules_version,
        })
    }

    /// 저장해 둔 장 색인. 없거나 읽을 수 없는 내용이면 `None`이고, 부르는 쪽이 다시 만든다.
    /// 파일이 깨졌으면 비우고 `None`을 돌려준다.
    ///
    /// # Errors
    ///
    /// 손상이 아닌 까닭으로 DB를 읽지 못하면 오류다.
    pub fn index(&self, key: IndexKey<'_>) -> Result<Option<Toc>, StoreError> {
        match self.read_index(key) {
            Err(error) if self.is_lost(&error) => {
                reset(&self.conn)?;
                Ok(None)
            }
            // SQLite는 읽었지만 값의 모양이 틀렸다. 다시 저장하면 바뀐다.
            Err(StoreError::Sqlite(cause)) if cause.sqlite_error_code().is_none() => Ok(None),
            result => result,
        }
    }

    fn read_index(&self, key: IndexKey<'_>) -> Result<Option<Toc>, StoreError> {
        let row: Option<(String, Vec<u8>)> = self
            .conn
            .query_row(
                "SELECT kind, entries FROM chapter_index
                 WHERE file_id = ?1 AND rules_version = ?2 AND encoding = ?3 AND unwrap = ?4",
                params![key.file_id, self.rules_version, key.encoding, key.unwrap],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        Ok(row.and_then(|(kind, entries)| {
            let kind = match kind.as_str() {
                "chapters" => TocKind::Chapters,
                "parts" => TocKind::Parts,
                _ => return None,
            };
            let entries = unpack(&entries)?;
            Some(Toc { kind, entries })
        }))
    }

    /// 파일의 `byte`가 든 장의 제목. 색인이 없거나 첫 장보다 앞이면 `None`이다.
    ///
    /// `encoding`과 `unwrap`은 책마다 고른 것이다. 인코딩을 고르지 않았으면 서재는 무엇으로 읽었는지 모르므로
    /// 마지막에 만든 색인에서 찾는다.
    ///
    /// # Errors
    ///
    /// [`Cache::index`]와 같다.
    pub fn chapter_at(
        &self,
        file_id: &[u8],
        byte: u64,
        encoding: Option<&str>,
        unwrap: bool,
    ) -> Result<Option<String>, StoreError> {
        let latest = match self.latest_encoding(file_id, encoding, unwrap) {
            Err(error) if self.is_lost(&error) => {
                reset(&self.conn)?;
                None
            }
            latest => latest?,
        };
        let Some(encoding) = latest else {
            return Ok(None);
        };
        let key = IndexKey {
            file_id,
            encoding: &encoding,
            unwrap,
        };
        let entries = self.index(key)?.map(|toc| toc.entries).unwrap_or_default();
        let chapter = entries.into_iter().rfind(|entry| entry.offset <= byte);
        Ok(chapter.map(|entry| entry.title))
    }

    /// 마지막에 만든 색인의 인코딩. `encoding`을 골랐으면 그것으로 만든 색인만 본다.
    fn latest_encoding(
        &self,
        file_id: &[u8],
        encoding: Option<&str>,
        unwrap: bool,
    ) -> Result<Option<String>, StoreError> {
        Ok(self
            .conn
            .query_row(
                "SELECT encoding FROM chapter_index
                 WHERE file_id = ?1 AND rules_version = ?2 AND unwrap = ?3
                       AND encoding = coalesce(?4, encoding)
                 ORDER BY built_at DESC LIMIT 1",
                params![file_id, self.rules_version, unwrap, encoding],
                |row| row.get(0),
            )
            .optional()?)
    }

    /// 비우고 다시 만들어야 하는지. 파일이 깨졌거나, 비운 직후 디스크가 가득 차거나 꺼져 표가 없다.
    fn is_lost(&self, error: &StoreError) -> bool {
        if matches!(error, StoreError::Corrupt) {
            return true;
        }
        let has_table = self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name = 'chapter_index')",
            [],
            |row| row.get(0),
        );
        !is_temporary(error) && matches!(has_table, Ok(false))
    }

    /// 장 색인을 저장한다. 같은 키의 색인이 있으면 바꾼다. 파일이 깨졌으면 비우고 저장한다.
    ///
    /// # Errors
    ///
    /// 손상이 아닌 까닭으로 DB에 쓰지 못하면 오류다. 저장해 둔 색인은 그대로다.
    pub fn save_index(&self, key: IndexKey<'_>, toc: &Toc) -> Result<(), StoreError> {
        match self.write_index(key, toc) {
            Err(error) if self.is_lost(&error) => {
                reset(&self.conn)?;
                self.write_index(key, toc)
            }
            result => result,
        }
    }

    fn write_index(&self, key: IndexKey<'_>, toc: &Toc) -> Result<(), StoreError> {
        let kind = match toc.kind {
            TocKind::Chapters => "chapters",
            TocKind::Parts => "parts",
        };
        self.conn.execute(
            "INSERT OR REPLACE INTO chapter_index
                 (file_id, rules_version, encoding, unwrap, kind, entries, built_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, unixepoch())",
            params![
                key.file_id,
                self.rules_version,
                key.encoding,
                key.unwrap,
                kind,
                pack(&toc.entries)?
            ],
        )?;
        Ok(())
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

/// 파일 내용과 관계없이 잠시 쓰지 못하는 오류. 이때는 저장해 둔 색인을 버리지 않는다.
fn is_temporary(error: &StoreError) -> bool {
    let StoreError::Sqlite(cause) = error else {
        return false;
    };
    matches!(
        cause.sqlite_error_code(),
        Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked | ErrorCode::DiskFull)
    )
}

/// 빈 `cache.db`를 만든다. 제자리에서 비우지 못할 때만 파일을 지운다.
fn rebuild(path: &Path) -> Result<Connection, StoreError> {
    let reset_in_place = || {
        let conn = Connection::open(path)?;
        reset(&conn)?;
        Ok(conn)
    };
    match reset_in_place() {
        Err(error) if !is_temporary(&error) => {
            remove(path)?;
            reset_in_place()
        }
        result => result,
    }
}

/// `cache.db`를 제자리에서 비우고 스키마를 다시 만든다. 깨진 파일에도 쓸 수 있다.
///
/// 파일을 지우지 않는 이유: Windows에서는 다른 연결이 열려 있으면 지울 수 없고, 다른 OS에서는
/// 지운 파일을 쥔 연결이 새 파일의 WAL을 망칠 수 있다.
/// <https://sqlite.org/c3ref/c_dbconfig_defensive.html#sqlitedbconfigresetdatabase>
///
/// 다시 만들 수 있는 `cache.db`에만 쓴다. `library.db`에는 쓰지 않는다.
fn reset(conn: &Connection) -> Result<(), StoreError> {
    // 갓 연 연결은 한 번 읽어야 WAL인 것을 안다. 모르고 비우면 WAL을 끄려고 하고, 다른 연결이
    // 열려 있으면 잠김 오류가 난다. 깨진 파일이라 이 읽기는 실패할 수 있다.
    let _ = conn.query_row("SELECT count(*) FROM sqlite_schema", [], |_| Ok(()));
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_RESET_DATABASE, true)?;
    let emptied = conn.execute_batch("VACUUM");
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_RESET_DATABASE, false)?;
    emptied?;

    set_wal(conn)?;
    let tx = conn.unchecked_transaction()?;
    tx.execute_batch(SCHEMA)?;
    tx.execute(
        "INSERT INTO meta (key, value) VALUES ('schema_version', ?1)",
        params![SCHEMA_VERSION],
    )?;
    tx.commit()?;
    Ok(())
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

/// 항목마다 u64 위치, u16 제목 길이, UTF-8 제목을 잇는다. 숫자는 리틀 엔디언이다.
fn pack(entries: &[Entry]) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    for Entry { offset, title } in entries {
        // 제목은 40자까지라(`moon_text::chapter`) 넘지 않는다.
        let len = u16::try_from(title.len()).map_err(io::Error::other)?;
        bytes.extend(offset.to_le_bytes());
        bytes.extend(len.to_le_bytes());
        bytes.extend(title.as_bytes());
    }
    Ok(bytes)
}

/// [`pack`]을 되돌린다. 모양이 맞지 않으면 `None`이다.
fn unpack(mut bytes: &[u8]) -> Option<Vec<Entry>> {
    let mut entries = Vec::new();
    while !bytes.is_empty() {
        let (offset, rest) = bytes.split_first_chunk()?;
        let (len, rest) = rest.split_first_chunk()?;
        let (title, rest) = rest.split_at_checked(u16::from_le_bytes(*len).into())?;
        entries.push(Entry {
            offset: u64::from_le_bytes(*offset),
            title: str::from_utf8(title).ok()?.to_owned(),
        });
        bytes = rest;
    }
    // 위치가 순서대로가 아니면 장을 찾을 수 없다.
    entries
        .is_sorted_by_key(|entry| entry.offset)
        .then_some(entries)
}
