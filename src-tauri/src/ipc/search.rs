use moon_library::open;
use moon_text::search;
use serde::Serialize;
use ts_rs::TS;

use super::{AppError, ErrorCode};

/// 검색이 차례로 보내는 것. `search_start`의 채널로 보내고 그 응답보다 먼저 올 수 있다.
/// `done`, `cancelled`, `failed` 가운데 하나가 마지막에 한 번 온다.
///
/// 글이 들어 있어 `Debug`를 붙이지 않는다.
#[derive(Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum SearchEvent {
    /// 새로 찾은 것. 책에 나오는 차례다.
    Hits {
        items: Vec<SearchHit>,
    },
    Progress {
        #[ts(type = "number")]
        done_bytes: u64,
        #[ts(type = "number")]
        total_bytes: u64,
    },
    Done {
        total: usize,
        /// 결과가 더 있는데 10,000개에서 멈췄다.
        truncated: bool,
    },
    Cancelled,
    /// 원본이 바뀌었거나 읽지 못했다. 그 전에 보낸 결과는 남아 있다.
    Failed {
        code: ErrorCode,
    },
}

/// 찾은 곳 하나. 장은 웹뷰가 목차에서 찾는다. 색인이 끝나기 전에는 장을 모르기 때문이다.
#[derive(Serialize, TS)]
#[ts(export)]
pub struct SearchHit {
    /// 첫 글자의 원본 바이트.
    #[ts(type = "number")]
    pub byte: u64,
    pub before: String,
    /// 화면에 보이는 그대로의 찾은 글.
    #[serde(rename = "match")]
    pub text: String,
    pub after: String,
}

impl From<open::SearchEvent<AppError>> for SearchEvent {
    fn from(event: open::SearchEvent<AppError>) -> Self {
        match event {
            open::SearchEvent::Hits(hits) => Self::Hits {
                // 화면에 보일 값이라 가림을 벗긴다.
                items: hits.expose().iter().cloned().map(Into::into).collect(),
            },
            open::SearchEvent::Progress(progress) => Self::Progress {
                done_bytes: progress.done_bytes,
                total_bytes: progress.total_bytes,
            },
            open::SearchEvent::Done { total, truncated } => Self::Done { total, truncated },
            open::SearchEvent::Cancelled => Self::Cancelled,
            open::SearchEvent::Failed(error) => Self::Failed {
                code: error.map_or(ErrorCode::Internal, |error| AppError::from(error).code),
            },
        }
    }
}

impl From<search::Hit> for SearchHit {
    fn from(hit: search::Hit) -> Self {
        Self {
            byte: hit.byte,
            before: hit.before,
            text: hit.text,
            after: hit.after,
        }
    }
}
