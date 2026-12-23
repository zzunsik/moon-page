use tauri::webview::{PageLoadEvent, PageLoadPayload};
use tauri::{Webview, Window};

use crate::backdrop;
use crate::ipc::{AppError, ErrorCode};

/// 전체 화면을 켜거나 끈다. 끄면 앞의 크기와 최대화 상태로 돌아간다.
#[tauri::command]
pub fn window_set_fullscreen(window: Window, on: bool) -> Result<(), AppError> {
    window.set_fullscreen(on).map_err(|_| {
        log::error!("전체 화면을 바꾸지 못했다: {on}");
        ErrorCode::Internal.into()
    })
}

/// 화면을 새로 불러오면 웹뷰는 전체 화면이었던 것을 모른다. 나올 길이 막히지 않게 보통 창으로 맞춘다.
/// 앱을 켜고 처음 불러올 때는 숨겨 둔 웹뷰를 보인다.
pub fn on_page_load(webview: &Webview, payload: &PageLoadPayload<'_>) {
    backdrop::show_webview(webview);
    if payload.event() == PageLoadEvent::Started && webview.window().set_fullscreen(false).is_err()
    {
        log::warn!("전체 화면에서 나오지 못했다");
    }
}
