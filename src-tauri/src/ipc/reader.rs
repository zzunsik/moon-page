use std::sync::Arc;

use moon_library::index::Progress;
use moon_library::open::{Event, Identity, Opened, Ready, Target};
use moon_library::redact::Redacted;
use moon_library::{open, store};
use moon_text::segment::Place;
use moon_text::{chapter, segment};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{AppError, ErrorCode};

/// `reader_open`의 결과.
#[derive(Debug, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum OpenResult {
    Ready(ReadyBook),
    /// 후보가 여럿이다. `reader_choose`로 고를 때까지 서재는 그대로다.
    Choose {
        #[ts(type = "number")]
        session: u64,
        candidates: Vec<Candidate>,
    },
}

/// 바로 읽을 수 있는 책.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct ReadyBook {
    #[ts(type = "number")]
    pub session: u64,
    /// 세션의 책. 열라고 한 책과 다를 수 있다.
    #[ts(type = "number")]
    pub book: i64,
    pub title: String,
    pub encoding: String,
    /// 하드 랩 풀기를 껐을 때만 있고 `false`다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub unwrap: Option<bool>,
    /// 글자가 깨져 보일 것 같을 때만 있다. 인코딩을 고른 책에는 없다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub suspect: Option<bool>,
    pub start: SegmentAt,
    /// `start`의 원본 바이트.
    #[ts(type = "number")]
    pub byte: u64,
    /// 원본의 크기(바이트). 진행률은 `byte / size`고, 책의 마지막 글이 보이면 1이다.
    #[ts(type = "number")]
    pub size: u64,
    /// 이번에 열기 전에 마지막으로 연 때(유닉스 밀리초). 처음 여는 책이면 없다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub last_opened_at: Option<i64>,
    /// 읽던 책을 이어서 열었을 때만 있다. 책의 첫 글자에서 열었으면 없다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub resumed: Option<Resumed>,
}

/// 이어서 연 책을 앞서 언제까지 읽었는지. 이번에 열면서 덮이기 전의 값이다.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct Resumed {
    /// 책을 닫은 때(유닉스 밀리초). 앱이 갑자기 꺼졌으면 마지막으로 넘긴 때다.
    #[ts(type = "number")]
    pub left_at: i64,
    /// 다 읽은 적이 있다.
    pub finished: bool,
}

/// 고를 수 있는 인코딩 하나와, 그것으로 읽은 첫 몇 줄.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct EncodingPreview {
    /// `reader_set_encoding`에 넘길 이름.
    pub encoding: String,
    pub lines: Vec<String>,
}

/// `reader_toc`의 결과.
#[derive(Debug, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum Toc {
    Ready {
        kind: TocKind,
        items: Vec<TocItem>,
    },
    /// 장 색인을 만드는 중이다. `index_ready`가 오면 다시 받는다.
    Pending,
}

/// 목차 한 줄. 몇 번째인지가 `reader_seek`의 장 번호다.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct TocItem {
    pub title: String,
    /// 장이 시작하는 원본 바이트. 다음 장 앞까지가 이 장이다.
    #[ts(type = "number")]
    pub byte: u64,
}

/// 조각과 그 안의 자리.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct SegmentAt {
    pub segment: Segment,
    /// 조각 안 문단 번호.
    pub para: usize,
    /// 문단 안 글자 위치(UTF-16 단위).
    pub ch: usize,
}

/// 화면의 자리. `SegmentAt`처럼 세고, 조각은 시작 바이트로 가리킨다.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ViewPos {
    /// 조각의 `start`.
    #[ts(type = "number")]
    pub seg: u64,
    pub para: usize,
    pub ch: usize,
}

impl ViewPos {
    pub fn place(self) -> Place {
        Place {
            paragraph: self.para,
            unit: self.ch,
        }
    }
}

/// 북마크 하나.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct Bookmark {
    #[ts(type = "number")]
    pub id: i64,
    /// 원본 바이트.
    #[ts(type = "number")]
    pub byte: u64,
    /// 북마크할 때 그 자리에 있던 글. 인코딩을 바꾸면 새 글이 된다. 새 판에서는 지금 글과 다를 수 있다.
    pub snippet: String,
    /// 유닉스 밀리초.
    #[ts(type = "number")]
    pub created_at: i64,
}

/// `reader_segment`로 받을 조각의 방향.
#[derive(Debug, Clone, Copy, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Direction {
    Next,
    Prev,
}

/// `reader_seek`로 옮겨 갈 곳.
#[derive(Debug, Clone, Copy, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum SeekTo {
    /// 목차에서 몇 번째 장인지.
    Chapter(usize),
    /// 원본 바이트.
    Byte(#[ts(type = "number")] u64),
    Start,
    End,
}

/// 원본의 바이트 범위 하나를 문단으로 나눈 것(docs/architecture.md 4.1절).
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct Segment {
    #[ts(type = "number")]
    pub start: u64,
    #[ts(type = "number")]
    pub end: u64,
    /// 목차에서 몇 번째인지. 색인 전이거나 첫 장보다 앞이면 `null`이다.
    pub chapter: Option<usize>,
    /// 아주 긴 문단을 나눈 뒤쪽일 때만 있다. 첫 문단이 앞 조각의 마지막 문단에서 이어진다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub continued: Option<bool>,
    pub paragraphs: Vec<Paragraph>,
}

/// 문단. 조각마다 수백 개라 이름을 줄였다.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct Paragraph {
    /// 첫 글자의 원본 바이트.
    #[ts(type = "number")]
    pub b: u64,
    /// 글.
    pub t: String,
    /// 장 제목일 때만 있다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub heading: Option<bool>,
}

/// 어느 책에서 이어 읽을지 물을 때 보일 후보. 최근에 읽은 것부터 온다.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct Candidate {
    #[ts(type = "number")]
    pub book: i64,
    pub title: String,
    pub author: Option<String>,
    /// 경로를 모두 잃은 책이면 `null`이다.
    pub file_name: Option<String>,
    /// 읽던 위치(원본 바이트).
    #[ts(type = "number | null")]
    pub byte: Option<u64>,
    /// 파일 크기. 아직 확인하지 않은 파일이면 `null`이다.
    #[ts(type = "number | null")]
    pub size: Option<u64>,
    /// 유닉스 밀리초.
    #[ts(type = "number | null")]
    pub last_opened_at: Option<i64>,
    /// 다 읽은 적이 있을 때만 있다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub finished: Option<bool>,
}

/// 작품에서 지금 읽는 책 다음의 파일. 이름은 확장자를 뺀 파일 이름이다.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct NextFile {
    /// 다 읽은 파일.
    pub finished: String,
    #[ts(type = "number")]
    pub book: i64,
    pub file_name: String,
    /// 파일이 하나도 없다. "다시 찾기"를 보인다.
    pub missing: bool,
}

/// 열린 책이 웹뷰로 보내는 알림. `reader_open`의 채널로 보낸다(docs/architecture.md 3.4절).
/// `reader_open`이나 `reader_choose`의 응답보다 먼저 올 수 있다.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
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
    /// 전체 해시가 끝났다. `book`이 이제부터 세션의 책이다.
    Identity {
        kind: IdentityKind,
        #[ts(type = "number")]
        book: i64,
        /// `merged`일 때 `book`의 읽던 위치. 화면은 그대로 두므로 돌아갈 곳을 알린다.
        #[ts(type = "number | null")]
        saved_byte: Option<u64>,
    },
    /// 같은 파일이 이미 다른 작품에 있어 작품에서 한 권이 빠졌다.
    LeftWork {
        /// 한 권이 빠진 작품.
        #[ts(type = "number")]
        work: i64,
        work_title: String,
        /// 빠진 책의 제목.
        title: String,
        /// 남은 책과 그 책이 든 작품.
        #[ts(type = "number")]
        book: i64,
        #[ts(type = "number")]
        kept_in: i64,
        kept_in_title: String,
    },
    /// 인코딩이나 줄 잇기를 바꿔 북마크의 글을 다시 만들었다. 목록을 다시 받는다.
    BookmarksChanged,
    /// 원본이 바뀌었다. 다시 열어야 한다.
    FileChanged,
    /// 어느 책의 파일인지 확인하지 못해 이 세션의 위치를 저장하지 않는다. 까닭은 이어서 오는
    /// `job_failed`에 있다.
    PositionNotSaved,
    /// 뒤 작업이 실패했다. 본문은 계속 읽을 수 있다.
    JobFailed { code: ErrorCode },
}

/// 전체 해시로 알아낸 것.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum IdentityKind {
    /// 같은 파일이다. 알리지 않는다.
    Same,
    /// 같은 작품의 새 판일 수 있다.
    NewEdition,
    /// 다른 책의 파일이라 그 책으로 합쳤다.
    Merged,
}

/// 목차가 장인지, 글자 수로 나눈 부분인지.
#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TocKind {
    Chapters,
    Parts,
}

impl From<Opened> for OpenResult {
    fn from(opened: Opened) -> Self {
        match opened {
            Opened::Ready(ready) => Self::Ready((*ready).into()),
            Opened::Choose {
                session,
                candidates,
            } => Self::Choose {
                session: session.0,
                candidates: candidates.into_iter().map(Into::into).collect(),
            },
        }
    }
}

impl From<Ready> for ReadyBook {
    fn from(ready: Ready) -> Self {
        Self {
            session: ready.session.0,
            book: ready.book.0,
            title: text(&ready.title),
            encoding: ready.encoding.name().to_owned(),
            unwrap: (!ready.unwrap).then_some(false),
            suspect: ready.suspect.then_some(true),
            start: (ready.segment, ready.place).into(),
            byte: ready.byte,
            size: ready.size,
            last_opened_at: ready.last_opened_at,
            resumed: ready.resumed.map(|last| Resumed {
                left_at: last.left_at,
                finished: last.finished,
            }),
        }
    }
}

impl From<Option<Arc<chapter::Toc>>> for Toc {
    fn from(toc: Option<Arc<chapter::Toc>>) -> Self {
        let Some(toc) = toc else {
            return Self::Pending;
        };
        let items = toc.entries.iter().map(|entry| TocItem {
            title: entry.title.clone(),
            byte: entry.offset,
        });
        Self::Ready {
            kind: toc.kind.into(),
            items: items.collect(),
        }
    }
}

impl From<(segment::Segment, Place)> for SegmentAt {
    fn from((segment, place): (segment::Segment, Place)) -> Self {
        Self {
            segment: segment.into(),
            para: place.paragraph,
            ch: place.unit,
        }
    }
}

impl From<Direction> for open::Direction {
    fn from(direction: Direction) -> Self {
        match direction {
            Direction::Next => Self::Next,
            Direction::Prev => Self::Prev,
        }
    }
}

impl From<SeekTo> for Target {
    fn from(to: SeekTo) -> Self {
        match to {
            SeekTo::Chapter(chapter) => Self::Chapter(chapter),
            SeekTo::Byte(byte) => Self::Byte(byte),
            SeekTo::Start => Self::Start,
            SeekTo::End => Self::End,
        }
    }
}

impl From<segment::Segment> for Segment {
    fn from(segment: segment::Segment) -> Self {
        let paragraphs = segment.paragraphs.into_iter().map(|one| Paragraph {
            b: one.byte,
            t: one.text,
            heading: one.heading.then_some(true),
        });
        Self {
            start: segment.range.start,
            end: segment.range.end,
            chapter: segment.chapter,
            continued: segment.continued.then_some(true),
            paragraphs: paragraphs.collect(),
        }
    }
}

impl From<store::Candidate> for Candidate {
    fn from(candidate: store::Candidate) -> Self {
        Self {
            book: candidate.book.0,
            title: text(&candidate.title),
            author: candidate.author.as_ref().map(text),
            file_name: candidate.file_name.as_ref().map(text),
            byte: candidate.byte,
            size: candidate.size,
            last_opened_at: candidate.last_opened_at,
            finished: candidate.finished.then_some(true),
        }
    }
}

impl From<open::EncodingPreview> for EncodingPreview {
    fn from(preview: open::EncodingPreview) -> Self {
        Self {
            encoding: preview.encoding.name().to_owned(),
            lines: preview.lines.expose().clone(),
        }
    }
}

impl From<open::NextFile> for NextFile {
    fn from(next: open::NextFile) -> Self {
        Self {
            finished: text(&next.finished),
            book: next.book.0,
            file_name: text(&next.file_name),
            missing: next.missing,
        }
    }
}

impl From<store::Bookmark> for Bookmark {
    fn from(bookmark: store::Bookmark) -> Self {
        Self {
            id: bookmark.id.0,
            byte: bookmark.byte,
            snippet: text(&bookmark.snippet),
            created_at: bookmark.created_at,
        }
    }
}

/// 화면에 보일 값이라 가림을 벗긴다.
fn text(value: &Redacted<String>) -> String {
    value.expose().clone()
}

impl From<Event<AppError>> for BookEvent {
    fn from(event: Event<AppError>) -> Self {
        match event {
            Event::IndexProgress(progress) => progress.into(),
            Event::IndexReady(kind) => Self::IndexReady {
                toc_kind: kind.into(),
            },
            Event::Identity(identity) => identity.into(),
            Event::LeftWork(left) => Self::LeftWork {
                work: left.work.0,
                work_title: text(&left.work_title),
                title: text(&left.title),
                book: left.book.0,
                kept_in: left.kept_in.0,
                kept_in_title: text(&left.kept_in_title),
            },
            Event::BookmarksChanged => Self::BookmarksChanged,
            Event::FileChanged => Self::FileChanged,
            Event::PositionNotSaved => Self::PositionNotSaved,
            Event::JobFailed(error) => Self::JobFailed {
                code: error.map_or(ErrorCode::Internal, |error| AppError::from(error).code),
            },
        }
    }
}

impl From<Identity> for BookEvent {
    fn from(identity: Identity) -> Self {
        let (kind, book, saved_byte) = match identity {
            Identity::Same { book } => (IdentityKind::Same, book, None),
            Identity::NewEdition { book } => (IdentityKind::NewEdition, book, None),
            Identity::Merged { book, saved_byte } => (IdentityKind::Merged, book, Some(saved_byte)),
        };
        Self::Identity {
            kind,
            book: book.0,
            saved_byte,
        }
    }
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

    use super::{BookEvent, ErrorCode, SeekTo, Target};

    #[test]
    fn seek_targets_match_the_generated_type() {
        for (json, expected) in [
            (json!({ "chapter": 2 }), Target::Chapter(2)),
            (json!({ "byte": 9 }), Target::Byte(9)),
            (json!("start"), Target::Start),
            (json!("end"), Target::End),
        ] {
            let to: SeekTo = serde_json::from_value(json).unwrap();
            assert_eq!(Target::from(to), expected);
        }
    }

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
