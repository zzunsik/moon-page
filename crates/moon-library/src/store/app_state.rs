//! 앱이 기억하는 값. 사용자가 고르는 설정이 아니다(`docs/architecture.md` 6.2절 `app_state`).

use rusqlite::{Connection, OptionalExtension, params};

use super::{Store, StoreError};

/// 업데이트 확인을 할지 사용자가 골랐으면 줄이 있다.
pub(super) const UPDATE_ANSWERED: &str = "update.answered";
/// 마지막으로 업데이트를 확인한 시각(유닉스 초).
const UPDATE_LAST_CHECK: &str = "update.last_check";
/// 읽기 화면의 첫 실행 안내를 보였으면 줄이 있다.
const READER_GUIDE_SHOWN: &str = "reader.guide_shown";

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
