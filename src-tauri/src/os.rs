//! 클립보드와 시스템 브라우저(docs/architecture.md 2.3절).

use tauri::AppHandle;
use tauri_plugin_clipboard_manager::ClipboardExt;

use crate::ipc::ExternalPage;

/// 새 이슈 쓰기 페이지. 웹뷰가 주소를 넘기지 않도록 여기에 고정한다.
const NEW_ISSUE_URL: &str = "https://github.com/zzunsik/moon-page/issues/new?template=bug.md";

/// 가장 새 릴리스의 페이지. 시험판은 나오지 않는다.
const RELEASES_URL: &str = "https://github.com/zzunsik/moon-page/releases/latest";

/// 클립보드에 글자를 넣는다. 넣었으면 `true`다.
pub fn copy(app: &AppHandle, text: String) -> bool {
    app.clipboard().write_text(text).is_ok()
}

/// 새 이슈 쓰기 페이지를 시스템 브라우저로 연다. 열었으면 `true`다.
pub fn open_new_issue() -> bool {
    open_url(NEW_ISSUE_URL)
}

/// 앱이 정한 페이지를 시스템 브라우저로 연다. 열었으면 `true`다.
pub fn open_page(page: ExternalPage) -> bool {
    open_url(match page {
        ExternalPage::Releases => RELEASES_URL,
    })
}

fn open_url(url: &str) -> bool {
    // 플러그인을 등록하지 않고 함수만 쓴다. 등록하면 웹뷰의 링크를 가로채는 스크립트가 들어간다.
    tauri_plugin_opener::open_url(url, None::<&str>).is_ok()
}

/// OS 이름과 버전. Windows 11은 `10.0.22000`부터다.
#[must_use]
pub fn version() -> String {
    #[cfg(windows)]
    {
        let version = windows_version::OsVersion::current();
        format!(
            "Windows {}.{}.{}",
            version.major, version.minor, version.build
        )
    }
    // 정식 지원 OS가 아니라 이름만 적는다.
    #[cfg(not(windows))]
    std::env::consts::OS.to_owned()
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn version_has_the_build_number() {
        let version = super::version();
        let numbers: Vec<u32> = version
            .strip_prefix("Windows ")
            .expect("OS 이름으로 시작한다")
            .split('.')
            .map(|n| n.parse().unwrap())
            .collect();
        assert_eq!(numbers.len(), 3, "주.부.빌드 형식이어야 한다: {version}");
        assert!(numbers[2] >= 10_000, "Windows 10 이상이다: {version}");
    }
}
