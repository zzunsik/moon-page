//! 서재의 작품 칸과 다음 파일(LIB-11).

use std::collections::HashMap;
use std::path::PathBuf;

use super::shelf::{first_found, item_of, unfinished};
use super::{Databases, LibraryItem, OpenError, Reader, SessionId};
use crate::redact::Redacted;
use crate::store::{BookId, LastRead, ShelfRow, WorkId, WorkRow};

/// 서재에 한 칸으로 보이는 작품.
#[derive(Debug, Clone, PartialEq)]
pub struct WorkItem {
    pub work: WorkId,
    pub title: Redacted<String>,
    /// 이어 읽을 책이 몇 번째인지. 1부터 센다.
    pub position: usize,
    /// 마지막 책을 다 읽은 적이 있으면 1이다. 아니면 작품 전체에서 읽던 위치고 1보다 작다. 읽은 적이 없거나
    /// 책의 크기를 하나라도 모르면 `None`이다.
    pub progress: Option<f64>,
    /// 서재에 보이는 책. 차례대로고 두 권 이상이다.
    pub volumes: Vec<Volume>,
    /// 서재에서 뺐지만 자리를 지키는 책의 수.
    pub removed: usize,
}

/// 보이는 책이 한 권뿐이라 칸으로 보이지 않는 작품.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HiddenWork {
    pub title: Redacted<String>,
    /// 서재에서 뺐지만 자리를 지키는 책의 수.
    pub removed: usize,
}

/// 작품에 든 책 하나.
#[derive(Debug, Clone, PartialEq)]
pub struct Volume {
    /// `work`는 늘 `None`이다.
    pub item: LibraryItem,
    pub file_name: Redacted<String>,
    /// 파일 크기. 모르면 `None`이다.
    pub size: Option<u64>,
}

/// 작품에서 지금 읽는 책 다음의 파일.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NextFile {
    /// 다 읽은 파일의 이름.
    pub finished: Redacted<String>,
    pub book: BookId,
    pub file_name: Redacted<String>,
    /// 파일이 하나도 없다. 잠긴 파일은 있는 것으로 본다.
    pub missing: bool,
}

impl<D: Databases> Reader<D> {
    /// 지금 읽는 책 다음의 파일. 작품에 들지 않았거나 마지막 권이면 `None`이다.
    ///
    /// # Errors
    ///
    /// 읽고 있지 않은 세션이면 [`OpenError::NoSuchSession`]이다.
    pub fn next_file(&self, session: SessionId) -> Result<Option<NextFile>, OpenError<D::Error>> {
        let book = self.book(session).ok_or(OpenError::NoSuchSession)?;
        let next = self.with_store(|store| store.next_volume(book))?;
        Ok(next.map(|(finished, next)| NextFile {
            finished: file_name(&finished.paths),
            book: next.book,
            file_name: file_name(&next.paths),
            missing: first_found(&next.paths).is_none(),
        }))
    }
}

/// 서재의 한 칸과, 이어 읽기 카드를 고르는 데 쓰는 값.
pub(super) struct Entry {
    pub item: LibraryItem,
    /// 책이 든 작품. 한 권만 보여 보통 책으로 보이는 작품도 있다.
    pub work: Option<WorkId>,
    /// 칸에 든 책 가운데 마지막으로 읽은 때.
    pub last_opened_at: Option<i64>,
    /// 이어 읽을 책에서 읽던 곳.
    pub reading: Option<LastRead>,
}

/// 작품의 책을 한 칸으로 모은다. 칸은 그 작품의 첫 책이 있던 자리에 온다.
///
/// 보이는 책이 한 권뿐인 작품은 보통 책으로 보인다.
pub(super) fn gather(rows: Vec<ShelfRow>, works: Vec<WorkRow>) -> Vec<Entry> {
    let mut works: HashMap<WorkId, WorkRow> =
        works.into_iter().map(|work| (work.work, work)).collect();
    let mut slots: Vec<Vec<ShelfRow>> = Vec::new();
    let mut slot_of = HashMap::new();
    for row in rows {
        let slot = row
            .seat
            .map(|(work, _)| *slot_of.entry(work).or_insert(slots.len()));
        match slot.and_then(|slot| slots.get_mut(slot)) {
            Some(slot) => slot.push(row),
            None => slots.push(vec![row]),
        }
    }
    slots
        .into_iter()
        .filter_map(|mut volumes| {
            volumes.sort_by_key(|row| row.seat.map(|(_, order)| order));
            let seat = volumes.first()?.seat;
            let work = seat.and_then(|(work, _)| works.remove(&work));
            Some(entry(volumes, work))
        })
        .collect()
}

fn entry(rows: Vec<ShelfRow>, work: Option<WorkRow>) -> Entry {
    let last_opened_at = rows.iter().filter_map(|row| row.last_opened_at).max();
    let last_book = work.as_ref().and_then(|work| work.last_book);
    // 마지막으로 읽은 책을 뺐거나 지웠으면 남은 책 가운데 최근 것, 읽은 적이 없으면 첫 권이다.
    let current = rows
        .iter()
        .position(|row| Some(row.book) == last_book)
        .or_else(|| {
            let read =
                |row: &ShelfRow| last_opened_at.is_some() && row.last_opened_at == last_opened_at;
            rows.iter().position(read)
        })
        .unwrap_or(0);
    let reading = &rows[current];
    let byte = reading.byte;
    let finished = reading.finished;
    let all_finished = rows.last().is_some_and(|row| row.finished);
    let reading = reading
        .file_id
        .clone()
        .zip(byte)
        .map(|(file_id, byte)| LastRead {
            file_id,
            byte,
            encoding: reading.encoding.clone(),
            unwrap: reading.unwrap.unwrap_or(true),
        });

    let volumes: Vec<Volume> = rows
        .into_iter()
        .map(|row| {
            let file_name = file_name(&row.paths);
            let (item, size) = item_of(row);
            Volume {
                item,
                file_name,
                size,
            }
        })
        .collect();
    let mut item = volumes[current].item.clone();
    let id = work.as_ref().map(|work| work.work);
    if let Some(work) = &work {
        item.group = work.group;
    }
    match work {
        Some(work) if volumes.len() > 1 => {
            item.work = Some(WorkItem {
                work: work.work,
                title: work.title,
                position: current + 1,
                progress: if all_finished {
                    Some(1.0)
                } else {
                    progress(&volumes, current, byte, finished)
                },
                volumes,
                removed: work.removed,
            });
        }
        Some(work) => {
            item.hidden_work = Some(HiddenWork {
                title: work.title,
                removed: work.removed,
            });
        }
        None => {}
    }
    Entry {
        item,
        work: id,
        last_opened_at,
        reading,
    }
}

/// 앞의 책은 다 읽은 것으로 세고, 이어 읽을 책은 다 읽지 않았으면 읽던 위치까지 센다.
fn progress(volumes: &[Volume], current: usize, byte: Option<u64>, finished: bool) -> Option<f64> {
    let sizes: Vec<u64> = volumes
        .iter()
        .map(|volume| volume.size)
        .collect::<Option<_>>()?;
    let size = sizes[current];
    let read = if finished { size } else { byte?.min(size) };
    let before: u64 = sizes[..current].iter().sum();
    Some(unfinished(before + read, sizes.iter().sum()))
}

/// 주 경로의 파일 이름에서 확장자를 뺀 것.
fn file_name(paths: &[PathBuf]) -> Redacted<String> {
    let name = paths.first().and_then(|path| path.file_stem());
    Redacted::new(name.unwrap_or_default().to_string_lossy().into_owned())
}
