//! 앱 창의 자리와 크기. 사용자가 고르는 설정이 아니라 화면에는 주지 않는다(`docs/architecture.md` 6.6절).

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::{Store, StoreError};

/// `setting`의 키.
const KEY: &str = "window.state";
/// 창의 한 변으로 볼 수 있는 가장 큰 값. Windows의 창 좌표가 16비트로 오가는 곳이 있다.
const MAX_SIDE: f64 = 32_767.0;

/// 창을 다시 열 때 쓸 값.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct WindowState {
    /// 테두리를 포함한 창의 왼쪽 위. 모니터들이 놓인 실제 픽셀 좌표다.
    pub x: i32,
    pub y: i32,
    /// 테두리를 뺀 크기. 화면 배율로 나눈 값이라 배율이 바뀌어도 보이는 크기가 같다.
    pub width: f64,
    pub height: f64,
    /// 최대화한 창인지. 위의 자리와 크기는 최대화하기 전의 것이다.
    pub maximized: bool,
}

impl Store {
    /// 저장한 창 상태. 저장한 적이 없으면 `None`이다.
    ///
    /// # Errors
    ///
    /// 값이 깨졌으면 [`StoreError::InvalidSetting`]이다. DB를 읽지 못해도 오류다.
    pub fn window_state(&self) -> Result<Option<WindowState>, StoreError> {
        let text: Option<String> = self
            .conn
            .query_row("SELECT value FROM setting WHERE key = ?1", [KEY], |row| {
                row.get(0)
            })
            .optional()?;
        let Some(text) = text else { return Ok(None) };
        serde_json::from_str(&text)
            .ok()
            .filter(|state: &WindowState| {
                [state.width, state.height]
                    .iter()
                    .all(|side| (1.0..=MAX_SIDE).contains(side))
            })
            .map(Some)
            .ok_or(StoreError::InvalidSetting)
    }

    /// 창 상태를 저장한다.
    ///
    /// # Errors
    ///
    /// DB에 쓰지 못하면 오류다.
    pub fn save_window_state(&mut self, state: &WindowState) -> Result<(), StoreError> {
        let text = serde_json::to_string(state).map_err(|_| StoreError::InvalidSetting)?;
        self.conn.execute(
            "INSERT INTO setting (key, value) VALUES (?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![KEY, text],
        )?;
        Ok(())
    }
}
