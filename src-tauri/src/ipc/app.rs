use serde::Serialize;
use ts_rs::TS;

/// 앱이 웹뷰로 보내는 알림. `app_subscribe`의 채널로 보낸다(docs/architecture.md 3.4절).
#[derive(Debug, Clone, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum AppEvent {
    /// 지난 실행이 비정상 종료됐다.
    RecoveredFromCrash,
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
