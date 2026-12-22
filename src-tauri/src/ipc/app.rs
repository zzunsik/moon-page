use serde::Serialize;
use ts_rs::TS;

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
