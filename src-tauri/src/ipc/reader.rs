use moon_library::index::Progress;
use moon_text::chapter;
use serde::Serialize;
use ts_rs::TS;

use super::ErrorCode;

/// 열린 책의 뒤 작업이 웹뷰로 보내는 알림. `reader_open`의 채널로 보낸다(docs/architecture.md 3.4절).
#[derive(Debug, Clone, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
// 보내는 명령(`reader_open`, #28)이 들어오면 지운다.
#[allow(dead_code)]
pub enum BookEvent {
    /// 장 색인을 만드는 중이다.
    IndexProgress {
        #[ts(type = "number")]
        done_bytes: u64,
        #[ts(type = "number")]
        total_bytes: u64,
    },
    /// 장 색인이 끝났다. 목차는 `reader_toc`로 받는다.
    IndexReady { toc_kind: TocKind },
    /// 뒤 작업이 실패했다. 본문은 계속 읽을 수 있다.
    JobFailed { code: ErrorCode },
}

/// 목차가 장인지, 글자 수로 나눈 부분인지.
#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TocKind {
    Chapters,
    Parts,
}

impl From<Progress> for BookEvent {
    fn from(progress: Progress) -> Self {
        Self::IndexProgress {
            done_bytes: progress.done_bytes,
            total_bytes: progress.total_bytes,
        }
    }
}

impl From<chapter::TocKind> for TocKind {
    fn from(kind: chapter::TocKind) -> Self {
        match kind {
            chapter::TocKind::Chapters => Self::Chapters,
            chapter::TocKind::Parts => Self::Parts,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;
    use std::sync::mpsc;

    use moon_library::index::build_index;
    use moon_library::jobs::JobRunner;
    use moon_text::encoding::{detect, read_head};
    use moon_text::scan::Format;
    use serde_json::{Value, json};
    use tauri::ipc::{Channel, InvokeResponseBody};

    use super::{BookEvent, ErrorCode};

    #[test]
    fn index_job_reports_through_the_channel() {
        let text = "제1화\n\n바람이 불었다.\n\n제2화\n\n비가 왔다.\n";
        let mut file = Cursor::new(text);
        let head = read_head(&mut file).unwrap();
        let found = detect(&head, &mut file).unwrap();
        let format = Format::read(&mut file, found.encoding, found.bom_len).unwrap();
        let (sender, received) = mpsc::channel();
        let events: Channel<BookEvent> = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else {
                panic!("JSON이 아니다");
            };
            sender.send(json).unwrap();
            Ok(())
        });

        let runner = JobRunner::new().unwrap();
        let group = runner.group();
        let job = group.spawn(move |cancel| {
            let progress = |one| events.send(BookEvent::from(one)).unwrap();
            let toc = build_index(&mut file, format, cancel, |_| {}, progress);
            let toc_kind = toc.unwrap().unwrap().kind.into();
            events.send(BookEvent::IndexReady { toc_kind }).unwrap();
            let code = ErrorCode::Io;
            events.send(BookEvent::JobFailed { code }).unwrap();
        });
        job.join().unwrap();

        let received: Vec<Value> = received
            .try_iter()
            .map(|json| serde_json::from_str(&json).unwrap())
            .collect();
        let len = text.len();
        assert_eq!(
            received,
            [
                json!({ "type": "index_progress", "done_bytes": len, "total_bytes": len }),
                json!({ "type": "index_ready", "toc_kind": "chapters" }),
                json!({ "type": "job_failed", "code": "io" }),
            ]
        );
    }
}
