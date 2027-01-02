//! 업데이트한 뒤 처음 켰을 때 새로워진 점을 보이게 한다(APP-06).
//!
//! 글은 웹뷰에 든 `CHANGELOG.md`에 있다. 여기서는 어느 버전부터 보일지만 정한다.

use crate::ipc::AppEvent;
use crate::library::Library;

/// 시작할 때 부른다. 아직 확인하지 않은 업데이트가 있으면 웹뷰에 알릴 것을 돌려준다.
pub fn at_start(library: &Library, current: &str) -> Option<AppEvent> {
    // 저장소를 열거나 읽지 못한 오류는 Library가 로그에 남긴다.
    let update = library.with(|store| store.unseen_update(current)).ok()??;
    Some(AppEvent::Updated {
        version: update.version,
        since: update.since,
    })
}
