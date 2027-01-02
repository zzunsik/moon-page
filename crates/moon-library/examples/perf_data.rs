//! 실제 앱의 성능을 잴 자료를 만든다(docs/architecture.md 9장). `scripts/perf-app.mjs`가 부른다.
//! 실행: `cargo run --release --locked -p moon-library --example perf_data -- <폴더>`
//!
//! 모두 지어낸 글이고 저장소에 넣지 않는다.
//!
//! - `books/`: 여는 시간을 잴 책. 이름은 `<인코딩>-<start|saved>-<MB>.txt`다. 크기는 UTF-8 기준이고
//!   CP949 파일은 같은 길이의 글이라 더 작다. `saved`는 3분의 2까지 읽은 책이다.
//! - `shelf/`: 서재를 채울 작은 책
//! - `data/`: 1,000권이 든 서재. `shelf`의 책과 `saved` 책이 들어 있다.

#[path = "../../moon-text/tests/common/mod.rs"]
mod common;

use std::path::{Path, PathBuf, absolute};
use std::sync::{Arc, Mutex, mpsc};
use std::{env, fs, thread};

use encoding_rs::{EUC_KR, UTF_8};
use moon_library::intake::add_files;
use moon_library::jobs::JobRunner;
use moon_library::open::{Databases, Event, Opened, Reader, Target};
use moon_library::store::{BookId, Cache, Day, LibrarySort, Store, StoreError};
use moon_text::chapter::RULES_VERSION;

const MB: usize = 1_000_000;
/// 서재의 책 수(NF-PERF-11).
const SHELF: usize = 1_000;
const BOOKS: [(&str, usize); 4] = [("start", 10), ("start", 50), ("start", 100), ("saved", 50)];

struct Dbs {
    store: Mutex<Store>,
    cache: Mutex<Cache>,
}

impl Databases for Dbs {
    type Error = StoreError;

    fn with_store<T>(
        &self,
        work: impl FnOnce(&mut Store) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        work(&mut self.store.lock().expect("다른 스레드가 패닉했다"))
    }

    fn with_cache<T>(
        &self,
        work: impl FnOnce(&mut Cache) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        work(&mut self.cache.lock().expect("다른 스레드가 패닉했다"))
    }
}

/// 여는 시간을 잴 책을 만든다. 내용이 같으면 앱이 한 책으로 합치므로 책마다 다른 글을 쓴다.
fn write_books(folder: &Path) {
    thread::scope(|scope| {
        for (n, (name, encoding)) in [("utf8", UTF_8), ("cp949", EUC_KR)].into_iter().enumerate() {
            scope.spawn(move || {
                for (k, (kind, megabytes)) in BOOKS.into_iter().enumerate() {
                    let seed = n * BOOKS.len() + k + 1;
                    let text = common::long_novel(seed as u64, megabytes * MB);
                    let path = folder.join(format!("{name}-{kind}-{megabytes}.txt"));
                    fs::write(path, common::encode(encoding, &text)).expect("책을 쓰지 못했다");
                }
            });
        }
    });
}

/// 책을 열어 3분의 2 자리까지 읽고 닫는다.
fn read_on(reader: &Arc<Reader<Dbs>>, jobs: &JobRunner, book: BookId) {
    let (sender, identified) = mpsc::channel();
    let opened = reader.open(jobs, book, move |event| {
        if matches!(event, Event::Identity(_)) {
            let _ = sender.send(());
        }
    });
    let Ok(Opened::Ready(ready)) = opened else {
        panic!("책을 열지 못했다");
    };
    let (segment, place) = reader
        .seek(ready.session, Target::Byte(ready.size * 2 / 3))
        .expect("옮겨 가지 못했다");
    reader
        .save_position(ready.session, segment.range.start, place)
        .expect("위치를 저장하지 못했다");
    // 어느 책의 파일인지 확인하기 전에 닫으면 위치를 쓰지 않는다.
    identified.recv().expect("전체 해시가 끝나지 않았다");
    reader.close(ready.session);
}

fn main() {
    let root = env::args_os().nth(1).expect("자료를 둘 폴더를 넘긴다");
    let root = absolute(PathBuf::from(root)).expect("폴더의 경로를 알 수 없다");
    let [books, shelf, data] = ["books", "shelf", "data"].map(|name| root.join(name));
    for folder in [&books, &shelf, &data] {
        fs::create_dir_all(folder).expect("폴더를 만들지 못했다");
    }
    write_books(&books);

    let saved = ["utf8", "cp949"].map(|name| books.join(format!("{name}-saved-50.txt")));
    let mut paths: Vec<PathBuf> = (1..=SHELF - saved.len())
        .map(|n| {
            let path = shelf.join(format!("지어낸 이야기 {n:04}.txt"));
            fs::write(&path, common::novel(100 + n as u64, 3)).expect("책을 쓰지 못했다");
            path
        })
        .collect();
    let small = paths.len();
    paths.extend(saved);

    let today = Day::today().expect("날짜를 알 수 없다");
    let reader = Arc::new(Reader::new(Dbs {
        store: Mutex::new(
            // 앱과 같은 버전을 적어 새로워진 점이 뜨지 않게 한다.
            Store::open_in_app(&data, &today, env!("CARGO_PKG_VERSION"))
                .expect("서재를 만들지 못했다"),
        ),
        cache: Mutex::new(Cache::open(&data, RULES_VERSION).expect("색인을 만들지 못했다")),
    }));
    let jobs = JobRunner::new().expect("뒤 작업 스레드를 만들지 못했다");
    let intake = add_files(reader.databases(), &paths).expect("서재에 넣지 못했다");
    // 작은 책은 다섯 권에 한 권이 읽던 책이다. 큰 책은 모두 읽던 책이다.
    for (n, book) in intake.books.iter().enumerate() {
        if n % 5 == 0 || n >= small {
            read_on(&reader, &jobs, *book);
        }
    }
    let view = reader
        .library(LibrarySort::Recent)
        .expect("서재를 읽지 못했다");
    assert_eq!(view.items.len(), SHELF, "서재의 책 수가 다르다");
    println!("책 {}권과 서재 {SHELF}권을 만들었습니다.", BOOKS.len() * 2);
}
