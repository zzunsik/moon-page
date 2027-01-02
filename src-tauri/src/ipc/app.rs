use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::AppError;

/// 앱이 웹뷰로 보내는 알림. `app_subscribe`의 채널로 보낸다(docs/architecture.md 3.4절).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum AppEvent {
    /// 지난 실행이 비정상 종료됐다.
    RecoveredFromCrash,
    /// 업데이트 확인을 할지 아직 고르지 않았다. 웹뷰가 묻는다.
    AskUpdateCheck,
    /// 시작할 때 확인해 보니 새 버전이 있다.
    UpdateAvailable { version: String },
    /// 업데이트한 뒤 새로워진 점을 아직 확인하지 않았다. `since` 다음부터 `version`까지 보인다.
    /// `since`가 `null`이면 `version`만 보인다.
    Updated {
        version: String,
        since: Option<String>,
    },
    /// 대화상자, 끌어다 놓기, 연결 프로그램으로 고른 책이다. 웹뷰가 연다.
    OpenRequested {
        #[ts(type = "number")]
        book: i64,
    },
    /// 여러 파일을 골랐다. 서재에 넣기만 하고 열지 않는다.
    FilesAdded {
        /// 새로 넣은 책의 수. 서재에서 뺐다가 다시 넣은 책도 센다.
        added: usize,
        /// 이미 서재에 있던 책의 수.
        existing: usize,
        /// 열 수 없어 넣지 않은 파일의 수.
        failed: usize,
    },
    /// 고른 파일을 하나도 넣지 못했다. 까닭은 첫 파일의 것이다.
    OpenFailed { error: AppError },
    /// 파일을 창 위로 끌고 있는지.
    FileDrag { over: bool },
    /// 창을 닫으려 한다. 웹뷰가 읽던 위치를 다 보내고 `app_close_ready`로 답하면 닫는다.
    CloseRequested,
}

/// 업데이트를 바로 확인한 결과.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum UpdateStatus {
    /// 새 버전이 있다.
    Available { version: String },
    /// 새 버전이 없다. 아직 낸 릴리스가 없을 때도 이것이다.
    UpToDate,
    /// GitHub가 요청 횟수를 제한해 알 수 없다. 오류로 알리지 않는다.
    RateLimited,
    /// 사용자가 껐거나 아직 고르지 않아 확인하지 않았다.
    Off,
}

/// 시스템 브라우저로 여는 페이지. 주소는 Rust에 고정하고 웹뷰는 이름만 넘긴다.
#[derive(Debug, Clone, Copy, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ExternalPage {
    /// 가장 새 릴리스.
    Releases,
    /// 새 이슈 쓰기.
    NewIssue,
    /// 저장소의 첫 페이지.
    Repository,
}

/// 앱 정보 화면에 보일 값.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct AppInfo {
    /// 앱 버전.
    pub version: String,
    /// 웹뷰 런타임 버전. 읽지 못하면 `null`이다.
    pub webview_version: Option<String>,
    /// 라이선스 고지 파일이 앱에 들어 있는지.
    pub notices_available: bool,
}

/// 문제 보고서를 클립보드에 넣은 결과.
#[derive(Debug, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ProblemReport {
    /// 새 이슈 쓰기 페이지를 열었는지. 열지 못했으면 웹뷰가 직접 여는 방법을 알린다.
    pub page_opened: bool,
}
