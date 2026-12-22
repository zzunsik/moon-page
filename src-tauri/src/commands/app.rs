use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

use crate::ipc::{AppEvent, AppInfo};
use crate::lifecycle::Lifecycle;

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

/// 앱이 보내는 알림을 받기 시작한다.
#[tauri::command]
pub fn app_subscribe(app: AppHandle, events: Channel<AppEvent>) {
    // 데이터 폴더를 쓰지 못한 실행에는 Lifecycle이 없다.
    if let Some(lifecycle) = app.try_state::<Lifecycle>() {
        subscribe(&lifecycle, &events);
    }
}

fn subscribe(lifecycle: &Lifecycle, events: &Channel<AppEvent>) {
    if lifecycle.take_recovered() && events.send(AppEvent::RecoveredFromCrash).is_err() {
        log::warn!("RecoveredFromCrash를 보내지 못했다");
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;
    use std::sync::{Arc, Mutex};

    use tauri::ipc::{Channel, InvokeResponseBody};

    use super::subscribe;
    use crate::lifecycle::Lifecycle;

    /// `data_dir`에서 앱을 시작하고 구독했을 때 웹뷰가 받는 JSON.
    fn events_after_start(data_dir: &Path) -> Vec<String> {
        let received = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&received);
        let channel = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else {
                panic!("JSON이 아닌 메시지");
            };
            sink.lock().unwrap().push(json);
            Ok(())
        });
        subscribe(&Lifecycle::start(data_dir).unwrap(), &channel);
        received.lock().unwrap().clone()
    }

    #[test]
    fn leftover_marker_sends_recovered_from_crash() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("running"), "").unwrap();
        assert_eq!(
            events_after_start(dir.path()),
            [r#"{"type":"recovered_from_crash"}"#],
            "실행 표시 파일이 남아 있었다"
        );
    }

    #[test]
    fn clean_start_sends_nothing() {
        let dir = tempfile::tempdir().unwrap();
        assert!(
            events_after_start(dir.path()).is_empty(),
            "실행 표시 파일이 없었다"
        );
    }
}
