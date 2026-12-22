//! `cache.db`: 다시 만들 수 있는 장 색인. 마이그레이션 없이 지우고 새로 만든다.

use std::{fs, io, path::Path};

use moon_text::chapter::{Entry, Toc, TocKind};
use rusqlite::{Connection, OptionalExtension, params};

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
        Ok(Self {
            conn,
            rules_version,
        })
    }

    /// 저장해 둔 장 색인. 없거나 읽을 수 없는 내용이면 `None`이고, 부르는 쪽이 다시 만든다.
    ///
    /// # Errors
    ///
    /// DB를 읽지 못하면 오류다.
    pub fn index(&self, key: IndexKey<'_>) -> Result<Option<Toc>, StoreError> {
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

    /// 장 색인을 저장한다. 같은 키의 색인이 있으면 바꾼다.
    ///
    /// # Errors
    ///
    /// DB에 쓰지 못하면 오류다.
    pub fn save_index(&self, key: IndexKey<'_>, toc: &Toc) -> Result<(), StoreError> {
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
