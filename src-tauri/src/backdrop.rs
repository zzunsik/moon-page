//! 웹뷰가 첫 화면을 그리기 전에 창에 칠해 두는 바탕색(docs/architecture.md 6.6절).
//!
//! 칠하지 않으면 창이 뜨고 1초 가까이 웹뷰의 기본값인 흰색이 보인다. 화면은 테마가 정해질 때까지 바탕을
//! 비워 이 색을 보인다(`src/lib/theme/tokens.css`).
//!
//! 고르는 규칙은 `src/lib/theme/theme.ts`의 `setTheme`과, 색은 `tokens.css`의 `--bg`와 같아야 한다.
//! `tests/fixtures/backdrops.json`을 양쪽 시험이 함께 읽어, 한쪽만 고치면 실패한다.

use moon_library::store::{Settings, Theme};
use tauri::WebviewWindow;
use tauri::window::Color;

const LIGHT: Color = Color(251, 248, 241, 255);
const DARK: Color = Color(30, 27, 23, 255);
const SEPIA: Color = Color(241, 231, 208, 255);
/// 고친 적 없는 사용자 색의 바탕.
const CUSTOM: Color = Color(232, 238, 233, 255);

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
    use moon_library::store::Settings;
    use serde::Deserialize;
    use tauri::window::Color;

    use super::color;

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
}
