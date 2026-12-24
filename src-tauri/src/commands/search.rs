use std::sync::Arc;
use std::time::Instant;

use moon_library::jobs::JobRunner;
use moon_library::open::{SearchId, SessionId};
use tauri::AppHandle;
use tauri::ipc::Channel;

use super::reader::{log_failure, with_books};
use crate::ipc::{AppError, SearchEvent};
use crate::library::Books;

/// 책에서 찾는다. 같은 책의 앞 검색은 취소한다. 결과는 `results`로 온다. `order`는 웹뷰가 누른 차례대로
/// 매긴 순번이다. 명령이 뒤바뀌어 돌아도 나중에 누른 검색이 남는다.
#[tauri::command]
pub async fn search_start(
    app: AppHandle,
    session: u64,
    query: String,
    order: u64,
    results: Channel<SearchEvent>,
) -> Result<u64, AppError> {
    with_books(app, move |books, jobs| {
        start(books, jobs, SessionId(session), &query, order, results)
    })
    .await
}

/// 검색을 멈춘다. 이미 끝났으면 아무 일도 없다.
#[tauri::command]
pub async fn search_cancel(app: AppHandle, search: u64) -> Result<(), AppError> {
    with_books(app, move |books, _| {
        books.cancel_search(SearchId(search));
        Ok(())
    })
    .await
}

/// 검색어는 로그에 남기지 않는다.
pub(super) fn start(
    books: &Arc<Books>,
    jobs: &JobRunner,
    session: SessionId,
    query: &str,
    order: u64,
    results: Channel<SearchEvent>,
) -> Result<u64, AppError> {
    let started = Instant::now();
    let search = books.search(jobs, session, query, order, move |event| {
        let event = SearchEvent::from(event);
        match &event {
            SearchEvent::Done { total, .. } => {
                log::info!("{total}개를 찾았다: {}ms", started.elapsed().as_millis());
            }
            SearchEvent::Failed { code } => log::warn!("검색하다 실패했다: {code:?}"),
            _ => {}
        }
        // 웹뷰가 닫혔으면 받을 곳이 없다.
        let _ = results.send(event);
    });
    search
        .map(|search| search.0)
        .map_err(|error| log_failure("검색하지 못했다", error.into()))
}
