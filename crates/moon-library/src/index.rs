//! 뒤에서 만드는 장 색인(docs/architecture.md 2.5절).

use std::io::{self, Read, Seek, SeekFrom};
use std::ops::ControlFlow;
use std::time::{Duration, Instant};

use moon_text::chapter::Toc;
use moon_text::scan::{Format, build_toc};

use crate::jobs::Cancel;

/// 진행률을 알리는 가장 짧은 간격. 초당 10번을 넘지 않는다.
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

/// 색인이 어디까지 읽었는지.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Progress {
    pub done_bytes: u64,
    pub total_bytes: u64,
}

/// 파일을 한 번 읽어 장 색인을 만든다. 취소되면 `None`을 돌려준다.
///
/// 취소는 블록을 읽은 직후에 본다. 블록을 처리하는 동안 취소하면 다음 블록을 읽기만 하고
/// 처리하지 않는다.
///
/// `file`은 이 작업만 쓰는 핸들이어야 한다. 조각을 읽는 핸들과 나눠 쓰면 서로 읽는 위치를 바꾼다.
///
/// `on_bytes`는 원본 바이트를 처음부터 빠짐없이 받는다. 전체 해시(#28)를 여기에 태우면 파일을
/// 다시 읽지 않는다. 끝난 것은 진행률이 아니라 돌려주는 값으로 안다.
///
/// # Errors
///
/// 읽지 못하면 입출력 오류를 돌려준다.
pub fn build_index(
    file: &mut (impl Read + Seek),
    format: Format,
    cancel: &Cancel,
    mut on_bytes: impl FnMut(&[u8]),
    mut on_progress: impl FnMut(Progress),
) -> io::Result<Option<Toc>> {
    if cancel.is_cancelled() {
        return Ok(None);
    }
    let total_bytes = file.seek(SeekFrom::End(0))?;
    let mut done_bytes = 0;
    let mut reported: Option<Instant> = None;
    build_toc(file, format, |block| {
        if cancel.is_cancelled() {
            return ControlFlow::Break(());
        }
        on_bytes(block);
        done_bytes += block.len() as u64;
        if reported.is_none_or(|at| at.elapsed() >= PROGRESS_INTERVAL) {
            on_progress(Progress {
                done_bytes,
                total_bytes,
            });
            reported = Some(Instant::now());
        }
        ControlFlow::Continue(())
    })
}
