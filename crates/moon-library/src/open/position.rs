//! 읽던 위치 저장(`docs/architecture.md` 4.4절).
//!
//! 화면이 알린 위치는 세션에 두고 [`WRITE_DELAY`] 뒤에 모아 쓴다. 전체 해시로 어느 책의 파일인지
//! 확인하기 전에는 쓰지 않는다. 잘못 고른 책의 위치를 다른 파일의 위치로 덮지 않으려는 것이다.

use std::sync::Arc;
use std::thread;
use std::time::Duration;

use moon_text::segment::{Place, Segment};

use super::{Databases, OpenError, Reader, Session, SessionId, Sessions, Slot, position_at};
use crate::store::Position;

/// 위치를 알린 뒤 쓸 때까지. 갑자기 꺼져도 1초보다 많이 잃지 않는다(DATA-02).
const WRITE_DELAY: Duration = Duration::from_millis(500);

/// 세션이 기억하는 조각 수. 화면은 보통 넷까지 들고 있다(`docs/architecture.md` 4.3절).
pub(super) const REMEMBERED: usize = 8;

impl<D: Databases> Reader<D> {
    /// 화면의 위치를 저장하고 원본 바이트를 돌려준다. 메모리에 두고 곧 쓴다. `segment`는 조각이
    /// 시작하는 바이트다.
    ///
    /// # Errors
    ///
    /// 그 조각에 없는 자리면 [`OpenError::NoSuchPlace`]다. 오래전에 보낸 조각이면 원본을 다시 읽으므로
    /// 읽기 오류도 난다.
    pub fn save_position(
        self: &Arc<Self>,
        session: SessionId,
        segment: u64,
        place: Place,
    ) -> Result<u64, OpenError<D::Error>> {
        let position = self.in_segment(session, segment, |shown| position_at(shown, place))?;
        let byte = position.byte;
        self.reading(session, |session| {
            session.byte = byte;
            session.unsaved = Some(position);
        })?;
        self.write_soon();
        Ok(byte)
    }

    /// `segment`에서 시작하는 조각에서 `find`로 찾는다. 오래전에 보낸 조각이면 원본을 다시 읽는다.
    pub(super) fn in_segment<T>(
        &self,
        session: SessionId,
        segment: u64,
        find: impl Fn(&Segment) -> Option<T>,
    ) -> Result<T, OpenError<D::Error>> {
        if let Some(found) = self.reading(session, |session| session.in_sent(segment, &find))? {
            return Ok(found);
        }
        // 긴 문단을 나눈 조각은 그 안의 바이트로 찾으면(`at`) 다른 곳에서 시작한다.
        self.read(session, |segments, _| Ok(segments.next(segment)?))?
            .filter(|found| found.range.start == segment)
            .and_then(|found| find(&found))
            .ok_or(OpenError::NoSuchPlace)
    }

    /// 아직 쓰지 않은 위치를 바로 쓴다. 앱을 끝낼 때 저장소를 닫기 전에 부른다.
    ///
    /// # Errors
    ///
    /// 쓰지 못한 위치는 그대로 두고 다음에 다시 쓴다.
    pub fn flush(&self) -> Result<(), OpenError<D::Error>> {
        let mut sessions = self.sessions();
        sessions.write_scheduled = false;
        if !sessions.has_unsaved() {
            return Ok(());
        }
        drop(sessions);
        self.with_store(|store| {
            for slot in self.sessions().slots.values_mut() {
                if let Slot::Reading(session) = slot
                    && let Some(position) = session.writable()
                {
                    store.save_position(session.book, position)?;
                    session.unsaved = None;
                }
            }
            Ok(())
        })
    }

    pub(super) fn write_soon(self: &Arc<Self>) {
        let mut sessions = self.sessions();
        if sessions.write_scheduled || !sessions.has_unsaved() {
            return;
        }
        sessions.write_scheduled = true;
        drop(sessions);
        // 뒤 작업 스레드는 색인이 오래 쥘 수 있어 쓰지 않는다. 기다리는 스레드는 많아야 하나다.
        let reader = Arc::downgrade(self);
        let writer = thread::Builder::new()
            .name("moon-position".to_owned())
            .spawn(move || {
                thread::sleep(WRITE_DELAY);
                if let Some(reader) = reader.upgrade() {
                    // 실패는 저장소가 로그에 남긴다.
                    let _ = reader.flush();
                }
            });
        if writer.is_err() {
            let _ = self.flush();
        }
    }
}

impl<E> Sessions<E> {
    fn has_unsaved(&self) -> bool {
        self.reading().any(|session| session.writable().is_some())
    }
}

impl<E> Session<E> {
    /// 지금 쓸 수 있는 위치. 책을 확인하기 전이면 `None`이다.
    pub(super) fn writable(&self) -> Option<&Position> {
        self.unsaved.as_ref().filter(|_| self.confirmed)
    }

    /// 보낸 조각에서 찾는다. 색인이 끝나면 같은 곳에서 시작하고 끝이 다른 조각이 올 수 있어,
    /// 자리가 있는 조각을 새것부터 본다. 찾은 조각은 화면에 있으므로 나중에 잊게 맨 뒤로 옮긴다.
    fn in_sent<T>(&mut self, segment: u64, find: impl Fn(&Segment) -> Option<T>) -> Option<T> {
        let (index, found) = self
            .sent
            .iter()
            .enumerate()
            .rev()
            .filter(|(_, sent)| sent.range.start == segment)
            .find_map(|(index, sent)| Some((index, find(sent)?)))?;
        if let Some(shown) = self.sent.remove(index) {
            self.sent.push_back(shown);
        }
        Some(found)
    }
}
