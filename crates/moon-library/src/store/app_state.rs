//! 앱이 기억하는 값. 사용자가 고르는 설정이 아니다(`docs/architecture.md` 6.2절 `app_state`).

use rusqlite::{Connection, OptionalExtension, params};
use semver::Version;

use super::{Store, StoreError};

/// 업데이트 확인을 할지 사용자가 골랐으면 줄이 있다.
pub(super) const UPDATE_ANSWERED: &str = "update.answered";
/// 마지막으로 업데이트를 확인한 시각(유닉스 초).
const UPDATE_LAST_CHECK: &str = "update.last_check";
/// 읽기 화면의 첫 실행 안내를 보였으면 줄이 있다.
const READER_GUIDE_SHOWN: &str = "reader.guide_shown";
/// 새로워진 점을 마지막으로 확인한 앱 버전. 새로 만든 DB에는 만든 앱의 버전이 처음부터 있다.
const LAST_VERSION: &str = "app.last_version";

/// 업데이트를 확인해도 되는지(APP-02).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UpdateCheck {
    /// 아직 묻지 않았거나 답을 받지 못했다. 확인하지 않는다.
    Unanswered,
    /// 사용자가 껐다.
    Off,
    /// 확인한다.
    On {
        /// 마지막 확인 시각(유닉스 초). 확인한 적이 없으면 `None`이다.
        last: Option<i64>,
    },
}

/// 업데이트한 뒤 사용자가 아직 확인하지 않은 새로워진 점의 구간(APP-06).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnseenUpdate {
    /// 지금 앱의 버전. 이 버전까지 보인다.
    pub version: String,
    /// 마지막으로 확인한 버전. 이 버전은 빼고 다음 버전부터 보인다. 알 수 없으면 `None`이고 지금 버전만 보인다.
    pub since: Option<String>,
}

impl Store {
    /// 업데이트를 확인해도 되는지와 마지막 확인 시각.
    ///
    /// # Errors
    ///
    /// DB를 읽지 못하면 오류다.
    pub fn update_check(&self) -> Result<UpdateCheck, StoreError> {
        if read(&self.conn, UPDATE_ANSWERED)?.is_none() {
            return Ok(UpdateCheck::Unanswered);
        }
        if !self.settings()?.settings.update_enabled {
            return Ok(UpdateCheck::Off);
        }
        let last = read(&self.conn, UPDATE_LAST_CHECK)?.and_then(|text| text.parse().ok());
        Ok(UpdateCheck::On { last })
    }

    /// 업데이트를 확인한 시각(유닉스 초)을 남긴다.
    ///
    /// # Errors
    ///
    /// DB에 쓰지 못하면 오류다.
    pub fn record_update_check(&mut self, now: i64) -> Result<(), StoreError> {
        write(&self.conn, UPDATE_LAST_CHECK, &now.to_string())
    }

    /// 읽기 화면의 첫 실행 안내를 보일지(READ-07). 처음 부를 때만 `true`다.
    ///
    /// # Errors
    ///
    /// DB를 읽거나 쓰지 못하면 오류다.
    pub fn take_reader_guide(&mut self) -> Result<bool, StoreError> {
        let first = read(&self.conn, READER_GUIDE_SHOWN)?.is_none();
        if first {
            write(&self.conn, READER_GUIDE_SHOWN, "true")?;
        }
        Ok(first)
    }

    /// 확인하지 않은 업데이트. `current`는 지금 앱의 버전이다.
    ///
    /// 적힌 버전이 없거나 읽을 수 없으면 버전을 적지 않던 v0.1.x에서 업데이트한 것으로 본다. 적힌 버전이 지금과
    /// 같거나 더 새것이면 `None`이다.
    ///
    /// # Errors
    ///
    /// DB를 읽지 못하면 오류다.
    pub fn unseen_update(&self, current: &str) -> Result<Option<UnseenUpdate>, StoreError> {
        let Ok(now) = Version::parse(current) else {
            return Ok(None);
        };
        let last = read(&self.conn, LAST_VERSION)?.and_then(|text| Version::parse(&text).ok());
        // 빌드 정보(`+…`)만 다르면 같은 버전이다.
        if last
            .as_ref()
            .is_some_and(|last| last.cmp_precedence(&now).is_ge())
        {
            return Ok(None);
        }
        Ok(Some(UnseenUpdate {
            version: now.to_string(),
            since: last.map(|last| last.to_string()),
        }))
    }

    /// 새로워진 점을 확인했다고 남긴다. `current`는 지금 앱의 버전이다. 더 새 버전이 적혀 있으면 그대로 둔다.
    ///
    /// # Errors
    ///
    /// DB를 읽거나 쓰지 못하면 오류다.
    pub fn record_update_seen(&mut self, current: &str) -> Result<(), StoreError> {
        if self.unseen_update(current)?.is_some() {
            write(&self.conn, LAST_VERSION, current)?;
        }
        Ok(())
    }
}

/// 새로 만든 DB에 버전을 적는 SQL. 마이그레이션에 붙여 돌리므로 값을 따로 묶어 넘길 수 없다.
pub(super) fn insert_last_version(version: &str) -> String {
    let version = version.replace('\'', "''");
    format!("INSERT INTO app_state (key, value) VALUES ('{LAST_VERSION}', '{version}');")
}

fn read(conn: &Connection, key: &str) -> Result<Option<String>, StoreError> {
    let value = conn
        .query_row("SELECT value FROM app_state WHERE key = ?1", [key], |row| {
            row.get(0)
        })
        .optional()?;
    Ok(value)
}

pub(super) fn write(conn: &Connection, key: &str, value: &str) -> Result<(), StoreError> {
    conn.execute(
        "INSERT INTO app_state (key, value) VALUES (?1, ?2)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}
