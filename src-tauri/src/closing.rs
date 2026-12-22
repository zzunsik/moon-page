//! 창을 닫기 전에 웹뷰가 아직 보내지 않은 읽던 위치를 받는다(docs/architecture.md 4.4절).

use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::{Manager, Window, WindowEvent};

use crate::files::FileRequests;
use crate::ipc::AppEvent;

/// 웹뷰의 답을 기다리는 상한. 보통은 바로 답한다. 웹뷰가 멈췄어도 닫혀야 한다.
const WAIT: Duration = Duration::from_millis(500);

/// 닫기를 미뤘는지.
#[derive(Default)]
pub struct Closing(AtomicBool);

impl Closing {
    /// 웹뷰에 알리고 닫기를 미룰지 돌려준다. 받을 웹뷰가 없거나 이미 한 번 미뤘으면 바로 닫는다.
    fn delay(&self, webview: Option<&Channel<AppEvent>>) -> bool {
        let Some(webview) = webview else {
            return false;
        };
        !self.0.swap(true, Ordering::Relaxed) && webview.send(AppEvent::CloseRequested).is_ok()
    }

    fn waiting(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    let webview = window.state::<FileRequests>().webview();
    if !window.state::<Closing>().delay(webview.as_ref()) {
        return;
    }
    let waiting = window.clone();
    let timer = thread::Builder::new()
        .name("moon-closing".to_owned())
        .spawn(move || {
            thread::sleep(WAIT);
            finish(&waiting);
        });
    // 상한을 둘 수 없으면 기다리지 않는다.
    if timer.is_ok() {
        api.prevent_close();
    }
}

/// 미뤘던 창을 닫는다. 닫기를 미루지 않았으면 아무것도 하지 않는다.
pub fn finish(window: &Window) {
    if window.state::<Closing>().waiting() {
        // 답과 상한이 겹치면 이미 닫힌 창이다.
        let _ = window.destroy();
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;

    use serde_json::{Value, json};
    use tauri::ipc::{Channel, InvokeResponseBody};

    use super::Closing;

    #[test]
    fn closing_waits_once_and_only_for_a_webview_that_hears() {
        let (sender, received) = mpsc::channel::<Value>();
        let webview = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else {
                panic!("JSON이 아니다");
            };
            sender.send(serde_json::from_str(&json).unwrap()).unwrap();
            Ok(())
        });
        let gone = Channel::new(|_| Err(tauri::Error::WindowNotFound));

        assert!(!Closing::default().delay(None), "웹뷰가 아직 없다");
        assert!(!Closing::default().delay(Some(&gone)), "보내지 못했다");
        let closing = Closing::default();
        assert!(!closing.waiting());
        assert!(closing.delay(Some(&webview)));
        assert!(closing.waiting());
        assert!(!closing.delay(Some(&webview)), "두 번째는 바로 닫는다");

        let sent: Vec<Value> = received.try_iter().collect();
        assert_eq!(sent, [json!({ "type": "close_requested" })]);
    }
}
