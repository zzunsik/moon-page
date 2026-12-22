use crate::ipc::AppInfo;

/// 앱과 웹뷰 버전, 라이선스 고지 유무를 알려 준다.
#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo {
        version: crate::app_version().to_owned(),
        webview_version: tauri::webview_version().ok(),
        // 고지 파일은 릴리스 빌드 이슈(#12)가 만든다. 그 전에는 보일 것이 없다.
        notices_available: false,
    }
}
