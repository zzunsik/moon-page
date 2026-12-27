//! 웹뷰가 첫 화면을 그리기 전에 창에 칠해 두는 바탕색(docs/architecture.md 6.6절).
//!
//! 칠하지 않으면 창이 뜨고 1초 가까이 웹뷰의 기본값인 흰색이 보인다. 화면은 테마가 정해질 때까지 바탕을
//! 비워 이 색을 보인다(`src/lib/theme/tokens.css`).
//!
//! 고르는 규칙은 `src/lib/theme/theme.ts`의 `setTheme`과, 색은 `tokens.css`의 `--bg`와 같아야 한다.
//! `tests/fixtures/backdrops.json`을 양쪽 시험이 함께 읽어, 한쪽만 고치면 실패한다.

use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use moon_library::store::{Settings, Theme};
use tauri::window::Color;
use tauri::{PhysicalPosition, Webview, WebviewWindow};

const LIGHT: Color = Color(251, 248, 241, 255);
const DARK: Color = Color(30, 27, 23, 255);
const SEPIA: Color = Color(241, 231, 208, 255);
/// 고친 적 없는 사용자 색의 바탕.
const CUSTOM: Color = Color(232, 238, 233, 255);

/// 화면이 테마를 그렸다는 알림을 기다리는 상한. 화면 코드가 실패해도 웹뷰는 제자리로 온다.
const WAIT: Duration = Duration::from_secs(2);

/// 화면이 테마를 그렸는지. 창은 한 번만 만들고, 알림이 창을 보이기 전에 올 수도 있다.
static DRAWN: AtomicBool = AtomicBool::new(false);

/// 창을 보이되 웹뷰는 창 옆으로 비켜 둔다. 화면이 테마를 그렸다고 알리면 `show_page`가 제자리로 옮긴다.
///
/// WebView2는 칠한 색이 아닌 색도 낸다. OS가 어둡게면 화면을 불러오기 전의 빈 문서가 `#121212`이고, 어두운
/// 테마를 입히는 순간에도 `#121212`가 한 번 나온다. 숨겨 두면 그리기를 멈췄다가 보이는 순간에 또 번쩍이므로,
/// 보이지 않는 자리에서 그리게 한다.
pub fn show_window(window: &WebviewWindow) -> tauri::Result<()> {
    if !cfg!(windows) {
        return window.show();
    }
    let webview: &Webview = window.as_ref();
    // 창이 보이면서 크기가 정해지면 웹뷰가 제자리로 돌아온다. 비켜 둘 때까지만 숨긴다.
    let _ = webview.hide();
    let shown = window.show();
    let aside = || {
        let moved = window.inner_size().and_then(|size| {
            let width = size.cast::<i32>().width;
            webview.set_position(PhysicalPosition::new(width, 0))
        });
        if moved.is_err() {
            log::warn!("웹뷰를 비켜 두지 못했다");
        }
    };
    keep_aside(&DRAWN, aside, || show_page(webview));
    if webview.show().is_err() {
        log::error!("웹뷰를 보이지 못했다");
    }

    let waiting = webview.clone();
    let timer = thread::Builder::new()
        .name("moon-backdrop".to_owned())
        .spawn(move || {
            thread::sleep(WAIT);
            show_page(&waiting);
        });
    // 상한을 둘 수 없으면 기다리지 않는다.
    if timer.is_err() {
        show_page(webview);
    }
    shown
}

/// 화면이 이미 그렸으면 비켜 두지 않는다. 비켜 두는 사이에 그렸으면 바로 되돌린다.
///
/// 알림은 다른 스레드에서 온다. 알림이 앞서 옮긴 것을 비켜 두며 덮으면 상한까지 바탕색만 보인다.
fn keep_aside(drawn: &AtomicBool, aside: impl FnOnce(), back: impl FnOnce()) {
    if drawn.load(Ordering::SeqCst) {
        return;
    }
    aside();
    if drawn.load(Ordering::SeqCst) {
        back();
    }
}

/// 비켜 둔 웹뷰를 제자리로 옮긴다. 이미 제자리면 달라지는 것이 없다.
pub fn show_page(webview: &Webview) {
    // 옮기기 전에 적는다. 그래야 `keep_aside`가 놓치지 않는다.
    DRAWN.store(true, Ordering::SeqCst);
    if cfg!(windows) && webview.set_position(PhysicalPosition::new(0, 0)).is_err() {
        log::error!("웹뷰를 제자리로 옮기지 못했다");
    }
}

/// 창과 웹뷰에 `settings`의 바탕색을 칠한다. 창을 보이기 전에 부른다.
pub fn paint(window: &WebviewWindow, settings: &Settings) {
    let dark = matches!(window.theme(), Ok(tauri::Theme::Dark));
    // 칠하지 못해도 창은 뜬다.
    if window
        .set_background_color(Some(color(settings, dark)))
        .is_err()
    {
        log::warn!("창의 바탕색을 칠하지 못했다");
    }
}

/// 화면이 `settings`로 그릴 바탕색. `dark`는 OS의 앱 밝기가 어둡게인지다.
fn color(settings: &Settings, dark: bool) -> Color {
    let theme = match (settings.theme_follow_os, dark) {
        (false, _) => settings.theme_name,
        (true, false) => settings.theme_light_pair,
        (true, true) => settings.theme_dark_pair,
    };
    match theme {
        Theme::Light => LIGHT,
        Theme::Dark => DARK,
        Theme::Sepia => SEPIA,
        Theme::Custom => settings
            .theme_custom
            .as_ref()
            .and_then(|custom| custom.background.parse().ok())
            .unwrap_or(CUSTOM),
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::sync::atomic::{AtomicBool, Ordering};

    use moon_library::store::Settings;
    use serde::Deserialize;
    use tauri::window::Color;

    use super::{color, keep_aside};

    /// 화면 코드도 같은 표로 시험한다(`src/lib/theme/backdrop.test.ts`). 한쪽만 고치면 실패한다.
    const CASES: &str = include_str!("../../tests/fixtures/backdrops.json");

    #[derive(Deserialize)]
    struct Case {
        name: String,
        os: String,
        settings: Settings,
        background: Color,
    }

    #[test]
    fn backdrop_is_the_background_the_page_will_paint() {
        let cases: Vec<Case> = serde_json::from_str(CASES).unwrap();
        assert_eq!(cases.len(), 10, "표를 모두 읽지 못했다");
        for case in cases {
            let painted = color(&case.settings, case.os == "dark");
            assert_eq!(painted, case.background, "{}", case.name);
        }
    }

    /// `before`는 비켜 두기 전에, `during`은 비켜 두는 사이에 화면이 그렸는지다.
    fn moves(before: bool, during: bool) -> Vec<&'static str> {
        let drawn = AtomicBool::new(before);
        let moves = RefCell::new(Vec::new());
        let aside = || {
            if during {
                drawn.store(true, Ordering::SeqCst);
                moves.borrow_mut().push("신호");
            }
            moves.borrow_mut().push("비킴");
        };
        keep_aside(&drawn, aside, || moves.borrow_mut().push("제자리"));
        moves.into_inner()
    }

    #[test]
    fn page_drawn_before_the_window_is_shown_does_not_stay_aside() {
        assert_eq!(moves(false, false), ["비킴"], "아직 그리지 않았다");
        assert!(moves(true, false).is_empty(), "이미 그렸다");
        assert_eq!(moves(false, true), ["신호", "비킴", "제자리"]);
    }
}
