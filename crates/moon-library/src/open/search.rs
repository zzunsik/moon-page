//! 책 안 본문 검색(SEARCH-01, SEARCH-02). 책 하나에서 한 번에 하나만 돈다.

use std::fs::File;
use std::ops::ControlFlow;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use moon_text::scan::Format;
use moon_text::search::{Hit, Query, QueryError, Step, search};

use super::{Databases, OpenError, PanicNotice, Reader, SessionId, Slot};
use crate::index::Progress;
use crate::jobs::{Cancel, JobRunner};
use crate::redact::Redacted;
use crate::store::Stamp;

/// 결과의 상한. 하나라도 더 있으면 멈춘다.
pub const MAX_HITS: usize = 10_000;

/// 결과를 모아 보내는 수와 가장 긴 간격.
const BATCH: usize = 50;
const INTERVAL: Duration = Duration::from_millis(100);

/// 검색 하나의 번호. 앱을 켠 동안 다시 쓰지 않는다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SearchId(pub u64);

/// 검색이 차례로 알리는 것. [`Reader::search`]가 돌아오기 전에 올 수도 있다.
/// `Done`, `Cancelled`, `Failed` 가운데 하나가 마지막에 한 번 온다.
#[derive(Debug)]
pub enum SearchEvent<E> {
    /// 책에 나오는 차례다.
    Hits(Redacted<Vec<Hit>>),
    Progress(Progress),
    Done {
        total: usize,
        /// [`MAX_HITS`]개를 찾고 멈췄다. 결과가 더 있다.
        truncated: bool,
    },
    Cancelled,
    /// `None`은 패닉이다. 그 전에 온 결과는 남아 있다.
    Failed(Option<OpenError<E>>),
}

struct Task {
    path: PathBuf,
    stamp: Stamp,
    format: Format,
    query: Query,
}

/// 모아서 보낼 결과.
struct Outbox<'a, E> {
    on_event: &'a dyn Fn(SearchEvent<E>),
    hits: Vec<Hit>,
    total: usize,
    sent_at: Option<Instant>,
    progress_at: Option<Instant>,
}

impl<D: Databases> Reader<D> {
    /// 책에서 `query`를 찾는다. 기다리지 않는다. 같은 책의 앞 검색은 취소한다. 책을 닫아도 취소된다.
    ///
    /// `order`는 화면이 누른 차례대로 매긴 순번이고 1부터다. 명령은 스레드 여럿에서 돌아 뒤바뀌어 올 수 있다.
    /// 더 나중에 누른 검색을 이미 받았으면 찾지 않고 곧바로 취소로 끝낸다.
    ///
    /// # Errors
    ///
    /// 검색어를 받을 수 없으면 [`OpenError::Query`]고, 앞 검색은 그대로 돈다.
    pub fn search(
        &self,
        jobs: &JobRunner,
        session: SessionId,
        query: &str,
        order: u64,
        on_event: impl Fn(SearchEvent<D::Error>) + Send + 'static,
    ) -> Result<SearchId, OpenError<D::Error>> {
        let query = Query::new(query)?;
        let mut sessions = self.sessions();
        let search = SearchId(sessions.last_search + 1);
        let Some(Slot::Reading(reading)) = sessions.slots.get_mut(&session) else {
            return Err(OpenError::NoSuchSession);
        };
        if order <= reading.search_order {
            sessions.last_search = search.0;
            drop(sessions);
            on_event(SearchEvent::Cancelled);
            return Ok(search);
        }
        reading.search_order = order;
        let task = Task {
            path: reading.path.clone(),
            stamp: reading.stamp,
            format: reading.format,
            query,
        };
        let group = jobs.group();
        group.spawn(move |cancel| run(&task, cancel, &on_event));
        reading.search = Some((search, group));
        sessions.last_search = search.0;
        Ok(search)
    }

    /// 검색을 멈춘다. 이미 끝났거나 다른 검색이 시작했으면 아무것도 하지 않는다.
    pub fn cancel_search(&self, search: SearchId) {
        let mut sessions = self.sessions();
        for slot in sessions.slots.values_mut() {
            if let Slot::Reading(reading) = slot {
                reading.search.take_if(|(running, _)| *running == search);
            }
        }
    }
}

impl<E> From<QueryError> for OpenError<E> {
    fn from(error: QueryError) -> Self {
        Self::Query(error)
    }
}

fn run<E>(task: &Task, cancel: &Cancel, on_event: &dyn Fn(SearchEvent<E>)) {
    let failed = |error| on_event(SearchEvent::Failed(error));
    let _notice = PanicNotice(&failed);
    let found = find(task, cancel, on_event);
    if cancel.is_cancelled() {
        on_event(SearchEvent::Cancelled);
        return;
    }
    match found {
        Ok((total, truncated)) => on_event(SearchEvent::Done { total, truncated }),
        Err(error) => failed(Some(error)),
    }
}

/// 찾은 수와 상한에서 멈췄는지.
fn find<E>(
    task: &Task,
    cancel: &Cancel,
    on_event: &dyn Fn(SearchEvent<E>),
) -> Result<(usize, bool), OpenError<E>> {
    if cancel.is_cancelled() {
        return Ok((0, false));
    }
    let mut file = File::open(&task.path)?;
    if Stamp::of(&file.metadata()?)? != task.stamp {
        return Err(OpenError::FileChanged);
    }
    let total_bytes = file.metadata()?.len();
    let mut outbox = Outbox {
        on_event,
        hits: Vec::new(),
        total: 0,
        sent_at: None,
        progress_at: None,
    };
    let mut truncated = false;
    search(&mut file, task.format, &task.query, |step| {
        if cancel.is_cancelled() {
            return ControlFlow::Break(());
        }
        match step {
            Step::Read(done_bytes) => outbox.report(Progress {
                done_bytes,
                total_bytes,
            }),
            Step::Hit(_) if outbox.total == MAX_HITS => {
                truncated = true;
                return ControlFlow::Break(());
            }
            Step::Hit(hit) => outbox.add(hit),
        }
        ControlFlow::Continue(())
    })?;
    if cancel.is_cancelled() {
        return Ok((outbox.total, false));
    }
    // 읽는 동안 고쳤으면 결과가 지금 파일의 것이 아니다.
    if Stamp::read(&task.path)? != task.stamp {
        return Err(OpenError::FileChanged);
    }
    outbox.send();
    Ok((outbox.total, truncated))
}

impl<E> Outbox<'_, E> {
    fn add(&mut self, hit: Hit) {
        self.hits.push(hit);
        self.total += 1;
        if self.hits.len() >= BATCH || is_due(self.sent_at) {
            self.send();
        }
    }

    fn report(&mut self, progress: Progress) {
        if is_due(self.sent_at) {
            self.send();
        }
        if is_due(self.progress_at) {
            (self.on_event)(SearchEvent::Progress(progress));
            self.progress_at = Some(Instant::now());
        }
    }

    fn send(&mut self) {
        if self.hits.is_empty() {
            return;
        }
        let hits = std::mem::take(&mut self.hits);
        (self.on_event)(SearchEvent::Hits(Redacted::new(hits)));
        self.sent_at = Some(Instant::now());
    }
}

fn is_due(last: Option<Instant>) -> bool {
    last.is_none_or(|at| at.elapsed() >= INTERVAL)
}
