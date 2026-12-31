//! 열기 흐름. 갈래의 번호는 `docs/architecture.md` 5.2절 표 1·2의 줄이다.

mod bookmark;
mod finished;
mod folders;
mod format;
mod groups;
mod overlap;
mod position;
mod random;
mod released;
mod resumed;
mod rewrite;
mod search;
mod shelf;
mod undo;
mod works;

use std::collections::HashMap;
use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::{Cursor, Write as _};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Barrier, Mutex};
use std::thread::{self, ThreadId};
use std::time::{Duration, UNIX_EPOCH};

use moon_text::chapter::{RULES_VERSION, TocKind};
use moon_text::ident::{Digest, FileHasher, aux_hash};
use moon_text::scan::Format;
use moon_text::segment::{Place, Segments};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension, params};
use tempfile::TempDir;

use super::resume::resume;
use super::{
    Databases, Direction, Event, Identity, OpenError, Opened, Reader, Ready, SessionId, position_at,
};
use crate::jobs::JobRunner;
use crate::redact::Redacted;
use crate::store::{
    BookId, Cache, Day, LeftWork, Pick, Position, Stamp, Store, StoreError, WorkId,
};

/// 막힌 시험이 끝없이 기다리지 않게 하는 시간. 통과할 때는 이만큼 기다리지 않는다.
const STUCK: Duration = Duration::from_secs(30);

struct TestDbs {
    store: Mutex<Store>,
    cache: Mutex<Cache>,
    gap: Mutex<Option<Gap>>,
}

/// 저장소를 놓은 틈에 끼울 일. `thread`가 저장소를 `skip`번 놓은 다음 번에 한다.
struct Gap {
    thread: ThreadId,
    skip: usize,
    work: Box<dyn FnOnce() + Send>,
}

impl TestDbs {
    fn next_gap(&self) -> Option<Gap> {
        let mut gap = self.gap.lock().unwrap();
        match &mut *gap {
            Some(waiting) if waiting.thread != thread::current().id() => None,
            Some(waiting) if waiting.skip > 0 => {
                waiting.skip -= 1;
                None
            }
            _ => gap.take(),
        }
    }
}

impl Databases for TestDbs {
    type Error = StoreError;

    fn with_store<T>(
        &self,
        work: impl FnOnce(&mut Store) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        let result = work(&mut self.store.lock().unwrap());
        if let Some(gap) = self.next_gap() {
            (gap.work)();
        }
        result
    }

    fn with_cache<T>(
        &self,
        work: impl FnOnce(&mut Cache) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        work(&mut self.cache.lock().unwrap())
    }
}

/// 서재 하나와 소설 폴더.
struct World {
    dir: TempDir,
    reader: Arc<Reader<TestDbs>>,
    jobs: JobRunner,
    /// 해시 → 글의 이름. 서재를 글로 적을 때 쓴다.
    labels: HashMap<Vec<u8>, String>,
    clock: Mutex<Duration>,
}

/// 앞 64KB가 `head`로 정해지고 그 뒤가 `tail`로 달라지는 지어낸 글.
fn story(head: &str, tail: &str) -> String {
    let mut text = format!("제1화 {head}\n\n");
    let mut line = 0;
    while text.len() < 80 * 1024 {
        line += 1;
        write!(text, "{head} {line}번째 등불이 천천히 꺼졌다.\n\n").unwrap();
    }
    for line in 0..40 {
        write!(text, "{tail} 뒤로 {line}번째 종이 울렸다.\n\n").unwrap();
    }
    text
}

/// `needle`이 처음 나오는 바이트.
fn byte_of(text: &str, needle: &str) -> u64 {
    text.find(needle).unwrap() as u64
}

fn full_hash(text: &str) -> Digest {
    let mut hasher = FileHasher::default();
    hasher.update(text.as_bytes());
    hasher.finish()
}

impl World {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let data_dir = dir.path().join("data");
        fs::create_dir(dir.path().join("novels")).unwrap();
        let dbs = TestDbs {
            store: Mutex::new(Store::open(&data_dir, &Day::parse("2026-12-23").unwrap()).unwrap()),
            cache: Mutex::new(Cache::open(&data_dir, RULES_VERSION).unwrap()),
            gap: Mutex::new(None),
        };
        Self {
            dir,
            reader: Arc::new(Reader::new(dbs)),
            jobs: JobRunner::new().unwrap(),
            labels: HashMap::new(),
            clock: Mutex::new(Duration::from_secs(1_700_000_000)),
        }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.path().join("novels").join(name)
    }

    /// 쓸 때마다 수정 시각이 1초씩 늘게 한다. 파일 시스템의 시각이 성기면 잇달아 쓴 두 파일의
    /// 시각이 같을 수 있다.
    fn write(&self, name: &str, text: &str) {
        let mut clock = self.clock.lock().unwrap();
        *clock += Duration::from_secs(1);
        let mut file = File::create(self.path(name)).unwrap();
        file.write_all(text.as_bytes()).unwrap();
        file.set_modified(UNIX_EPOCH + *clock).unwrap();
    }

    fn sql<T>(&self, work: impl FnOnce(&Connection) -> T) -> T {
        work(self.reader.dbs.store.lock().unwrap().conn())
    }

    fn run(&self, sql: &str) {
        self.sql(|conn| conn.execute_batch(sql).unwrap());
    }

    /// 글에 이름을 붙인다. 파일 ID는 `이름`, 보조 해시도 같은 표로 찾는다.
    fn label(&mut self, name: &str, text: &str) {
        let full = full_hash(text).as_bytes().to_vec();
        self.labels.insert(full, name.to_owned());
        let aux = aux_hash(text.as_bytes()).as_bytes().to_vec();
        let head = text.lines().next().unwrap().trim_start_matches("제1화 ");
        self.labels.insert(aux, head.to_owned());
    }

    /// 폴더 추가처럼 파일을 넣는다. 열어 본 기록이 없다.
    fn add(&self, name: &str, text: &str) -> BookId {
        self.write(name, text);
        let title = Path::new(name).file_stem().unwrap().to_str().unwrap();
        let book = self.sql(|conn| {
            conn.execute(
                "INSERT INTO book (title, title_source, added_at) VALUES (?1, 'file_name', 1)",
                [title],
            )
            .unwrap();
            BookId(conn.last_insert_rowid())
        });
        self.add_path(book, name, true);
        book
    }

    fn add_path(&self, book: BookId, name: &str, primary: bool) {
        let path = self.path(name);
        let stamp = Stamp::read(&path).unwrap();
        self.sql(|conn| {
            conn.execute(
                "INSERT INTO book_path (book_id, path, path_key, size, mtime_ns, is_primary)
                 VALUES (?1, ?2, ?2, ?3, ?4, ?5)",
                params![
                    book.0,
                    path.to_str().unwrap(),
                    stamp.size,
                    stamp.mtime_ns,
                    primary
                ],
            )
            .unwrap();
        });
    }

    /// 전에 끝까지 확인하며 읽은 책. `byte`까지 읽었다.
    fn known(&self, name: &str, text: &str, byte: u64) -> BookId {
        let book = self.add(name, text);
        self.sql(|conn| {
            conn.execute(
                "UPDATE book SET file_id = ?2, aux_hash = ?3, last_opened_at = 5 WHERE id = ?1",
                params![
                    book.0,
                    full_hash(text).as_bytes(),
                    aux_hash(text.as_bytes()).as_bytes()
                ],
            )
            .unwrap();
        });
        self.save_position(book, byte);
        book
    }

    /// 읽기 화면이 위치를 저장한 것처럼 적는다(#30).
    fn save_position(&self, book: BookId, byte: u64) {
        self.sql(|conn| {
            conn.execute(
                "INSERT INTO reading_position (book_id, byte, anchor, updated_at)
                 VALUES (?1, ?2, '', 7)
                 ON CONFLICT (book_id) DO UPDATE SET byte = excluded.byte",
                [book.0, i64::try_from(byte).unwrap()],
            )
            .unwrap();
        });
    }

    fn mark(&self, book: BookId, byte: i64) {
        self.sql(|conn| {
            conn.execute(
                "INSERT INTO bookmark (book_id, byte, snippet, created_at) VALUES (?1, ?2, '', 1)",
                [book.0, byte],
            )
            .unwrap();
        });
    }

    /// 작품을 만들고 책을 차례로 넣는다.
    fn work(&self, title: &str, books: &[BookId]) -> WorkId {
        self.sql(|conn| {
            conn.execute(
                "INSERT INTO work (title, created_at) VALUES (?1, 1)",
                [title],
            )
            .unwrap();
            let work = conn.last_insert_rowid();
            for (order, book) in (1_i64..).zip(books) {
                conn.execute(
                    "UPDATE book SET work_id = ?2, work_order = ?3 WHERE id = ?1",
                    [book.0, work, order],
                )
                .unwrap();
            }
            WorkId(work)
        })
    }

    /// 책마다 한 줄. 서재 화면의 카드가 여기에 있는 값으로 나온다.
    ///
    /// `제목: 파일ID/보조해시 @위치 [경로…]`. 경로의 `*`는 주 경로고, 캐시 키는
    /// `=` 지금 파일과 같음, `!` 다름, `?` 비움이다. 숨긴 책은 `(숨김)`이 붙는다.
    fn books(&self) -> Vec<String> {
        self.sql(|conn| {
            let mut statement = conn
                .prepare(
                    "SELECT id, title, file_id, aux_hash, byte, removed_at IS NOT NULL
                     FROM book LEFT JOIN reading_position ON book_id = id ORDER BY id",
                )
                .unwrap();
            statement
                .query_map([], |row| {
                    let id: i64 = row.get(0)?;
                    let title: String = row.get(1)?;
                    let label = |hash: Option<Vec<u8>>| match hash {
                        Some(hash) => self.labels.get(&hash).cloned().unwrap_or("?".to_owned()),
                        None => "-".to_owned(),
                    };
                    let byte: Option<i64> = row.get(4)?;
                    let hidden = if row.get(5)? { " (숨김)" } else { "" };
                    Ok(format!(
                        "{title}: {}/{} @{} [{}]{hidden}",
                        label(row.get(2)?),
                        label(row.get(3)?),
                        byte.map_or("-".to_owned(), |byte| byte.to_string()),
                        paths(conn, id).join(" "),
                    ))
                })
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        })
    }

    fn marks(&self, book: BookId) -> Vec<i64> {
        self.sql(|conn| {
            let mut statement = conn
                .prepare("SELECT byte FROM bookmark WHERE book_id = ?1 ORDER BY byte")
                .unwrap();
            let rows = statement.query_map([book.0], |row| row.get(0)).unwrap();
            rows.collect::<Result<_, _>>().unwrap()
        })
    }

    /// 작품에 든 책의 제목과 마지막으로 읽은 책의 제목. 푼 작품이면 비었다.
    fn volumes(&self, work: WorkId) -> (Vec<String>, Option<String>) {
        self.sql(|conn| {
            let mut statement = conn
                .prepare("SELECT title FROM book WHERE work_id = ?1 ORDER BY work_order")
                .unwrap();
            let titles = statement.query_map([work.0], |row| row.get(0)).unwrap();
            let last = conn
                .query_row(
                    "SELECT (SELECT title FROM book WHERE id = last_book_id) FROM work WHERE id = ?1",
                    [work.0],
                    |row| row.get(0),
                )
                .optional()
                .unwrap()
                .flatten();
            (titles.collect::<Result<_, _>>().unwrap(), last)
        })
    }

    fn try_open(&self, book: BookId) -> (Result<Opened, OpenError<StoreError>>, Events) {
        let (sender, received) = mpsc::channel();
        let opened = self.reader.open(&self.jobs, book, move |event| {
            let _ = sender.send(event);
        });
        (opened, Events(received))
    }

    fn open(&self, book: BookId) -> (Ready, Events) {
        let (opened, events) = self.try_open(book);
        match opened.unwrap() {
            Opened::Ready(ready) => (*ready, events),
            Opened::Choose { candidates, .. } => panic!("후보를 물었다: {candidates:?}"),
        }
    }

    /// 후보를 묻는 책을 연다. 후보의 번호도 돌려준다.
    fn open_choosing(&self, book: BookId) -> (SessionId, Vec<BookId>, Events) {
        let (opened, events) = self.try_open(book);
        match opened.unwrap() {
            Opened::Choose {
                session,
                candidates,
            } => {
                let mut books: Vec<BookId> = candidates.iter().map(|one| one.book).collect();
                books.sort_by_key(|book| book.0);
                (session, books, events)
            }
            Opened::Ready(ready) => panic!("묻지 않고 {:?}를 열었다", ready.book),
        }
    }

    fn choose(&self, session: SessionId, pick: Pick) -> Ready {
        self.reader.choose(&self.jobs, session, pick).unwrap()
    }

    /// 뒤 작업이 시작하지 못하게 작업 스레드를 모두 붙잡는다. 돌려준 값을 버리면 풀린다.
    fn hold_jobs(&self) -> Vec<Sender<()>> {
        (0..2)
            .map(|_| {
                let (release, held) = mpsc::channel::<()>();
                self.jobs.spawn(move || held.recv_timeout(STUCK).is_err());
                release
            })
            .collect()
    }
}

/// 지금까지 맡긴 뒤 작업이 모두 끝날 때까지 기다린다.
fn finish_jobs(jobs: &JobRunner) {
    // 작업 스레드마다 하나씩 서로 기다리므로, 다 모이면 앞의 작업은 끝났다.
    let all = Arc::new(Barrier::new(2));
    let waiting = [(); 2].map(|()| {
        let all = Arc::clone(&all);
        jobs.spawn(move || all.wait().is_leader())
    });
    for job in waiting {
        job.join().unwrap();
    }
}

fn paths(conn: &Connection, book: i64) -> Vec<String> {
    let mut statement = conn
        .prepare("SELECT path, size, mtime_ns, is_primary FROM book_path WHERE book_id = ?1 ORDER BY path")
        .unwrap();
    statement
        .query_map([book], |row| {
            let path: String = row.get(0)?;
            let (size, mtime_ns): (Option<i64>, Option<i64>) = (row.get(1)?, row.get(2)?);
            let known = size
                .zip(mtime_ns)
                .map(|(size, mtime_ns)| Stamp { size, mtime_ns });
            let mark = match known {
                None => "?",
                Some(known) if Stamp::read(Path::new(&path)).ok() == Some(known) => "=",
                Some(_) => "!",
            };
            let name = Path::new(&path).file_name().unwrap().to_str().unwrap();
            let primary = if row.get(3)? { "*" } else { "" };
            Ok(format!("{name}{primary}{mark}"))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// 모든 표의 모든 값. 아무것도 바뀌지 않았는지 볼 때 쓴다.
fn dump(conn: &Connection) -> Vec<Vec<Value>> {
    let mut rows = Vec::new();
    for table in ["book", "book_path", "reading_position", "bookmark", "work"] {
        let mut statement = conn
            .prepare(&format!("SELECT * FROM {table} ORDER BY 1"))
            .unwrap();
        let columns = statement.column_count();
        let read = statement
            .query_map([], |row| (0..columns).map(|at| row.get(at)).collect())
            .unwrap();
        rows.extend(read.collect::<Result<Vec<Vec<Value>>, _>>().unwrap());
    }
    rows
}

struct Events(Receiver<Event<StoreError>>);

/// 뒤 작업이 끝날 때까지 온 알림. 진행률은 뺀다.
#[derive(Debug, Default, PartialEq, Eq)]
struct Outcome {
    identity: Option<Identity>,
    left_work: Option<LeftWork>,
    index: Option<TocKind>,
    file_changed: bool,
    failed: bool,
}

impl Events {
    fn finish(&self) -> Outcome {
        let mut outcome = Outcome::default();
        loop {
            match self.0.recv_timeout(STUCK).expect("뒤 작업이 끝나지 않았다") {
                Event::IndexProgress(_) | Event::PositionNotSaved | Event::BookmarksChanged => {
                    continue;
                }
                Event::Identity(identity) => {
                    outcome.identity = Some(identity);
                    continue;
                }
                Event::LeftWork(left_work) => {
                    outcome.left_work = Some(left_work);
                    continue;
                }
                Event::IndexReady(kind) => outcome.index = Some(kind),
                Event::FileChanged => outcome.file_changed = true,
                Event::JobFailed(_) => outcome.failed = true,
            }
            return outcome;
        }
    }

    fn identity(&self) -> Identity {
        self.finish().identity.expect("전체 해시의 결과가 없다")
    }
}

/// 처음 보인 자리의 원본 바이트.
fn shown(ready: &Ready) -> u64 {
    ready.segment.byte_at(ready.place).unwrap()
}

// 표 1: 열 때

#[test]
fn case_1_1_unchanged_file_opens_at_the_saved_position() {
    let mut world = World::new();
    let text = story("달", "하나");
    world.label("달1", &text);
    let byte = byte_of(&text, "달 900번째");
    let book = world.known("달.txt", &text, byte);
    let _held = world.hold_jobs();

    let (ready, _events) = world.open(book);

    assert_eq!((ready.book, shown(&ready)), (book, byte));
    assert_eq!(world.books(), [format!("달: 달1/달 @{byte} [달.txt*=]")]);
}

#[test]
fn case_1_2_appended_file_opens_at_the_saved_position() {
    let mut world = World::new();
    let text = story("달", "하나");
    world.label("달1", &text);
    let byte = byte_of(&text, "달 900번째");
    let book = world.known("달.txt", &text, byte);
    world.write("달.txt", &format!("{text}이어진 글이 붙었다.\n"));
    let _held = world.hold_jobs();

    let (ready, _events) = world.open(book);

    assert_eq!((ready.book, shown(&ready)), (book, byte));
    assert_eq!(
        world.books(),
        [format!("달: 달1/달 @{byte} [달.txt*!]")],
        "전체 해시가 끝날 때까지 캐시 키는 옛 값이다"
    );
}

#[test]
fn case_1_3_replaced_file_opens_the_book_it_belongs_to() {
    let mut world = World::new();
    let (moon, star) = (story("달", "하나"), story("별", "하나"));
    world.label("달1", &moon);
    world.label("별1", &star);
    let byte = byte_of(&star, "별 900번째");
    let opened = world.known("달.txt", &moon, 5);
    let found = world.known("별.txt", &star, byte);
    world.write("달.txt", &star);
    let _held = world.hold_jobs();

    let (ready, _events) = world.open(opened);

    assert_eq!((ready.book, shown(&ready)), (found, byte));
    assert_eq!(
        world.books(),
        [
            "달: 달1/달 @5 []".to_owned(),
            format!("별: 별1/별 @{byte} [달.txt*? 별.txt=]"),
        ],
        "연 책은 기록이 남고 파일만 잃는다"
    );
}

#[test]
fn case_1_3_book_that_lost_its_primary_path_uses_another() {
    let mut world = World::new();
    let (moon, star) = (story("달", "하나"), story("별", "하나"));
    world.label("달1", &moon);
    world.label("별1", &star);
    let opened = world.known("달.txt", &moon, 5);
    world.write("없음.txt", &moon);
    world.write("사본.txt", &moon);
    world.add_path(opened, "사본.txt", false);
    world.add_path(opened, "없음.txt", false);
    fs::remove_file(world.path("없음.txt")).unwrap();
    world.known("별.txt", &star, 5);
    world.write("달.txt", &star);
    let _held = world.hold_jobs();

    world.open(opened);

    assert_eq!(
        world.books(),
        [
            "달: 달1/달 @5 [사본.txt*= 없음.txt!]",
            "별: 별1/별 @5 [달.txt*? 별.txt=]",
        ],
        "파일이 있는 대체 경로가 주 경로가 된다"
    );
}

#[test]
fn case_1_4_unknown_content_becomes_a_new_book() {
    let mut world = World::new();
    let (moon, star) = (story("달", "하나"), story("별", "하나"));
    world.label("달1", &moon);
    world.label("별1", &star);
    let opened = world.known("달.txt", &moon, 5);
    world.run("UPDATE book SET title = '고친 제목', title_source = 'user'");
    world.write("달.txt", &star);
    let _held = world.hold_jobs();

    let (ready, _events) = world.open(opened);

    assert_ne!(ready.book, opened);
    assert_eq!(ready.title.expose(), "달", "제목은 파일 이름에서 뽑는다");
    assert_eq!(shown(&ready), 0);
    assert_eq!(
        world.books(),
        ["고친 제목: 달1/달 @5 []", "달: -/별 @0 [달.txt*=]"]
    );
}

/// 열어 본 기록이 있는 책 `달`에 연재분이 붙었고, 앞이 같은 책 `사본`이 있다.
fn appended_with_two_candidates() -> (World, BookId, BookId) {
    let mut world = World::new();
    let (first, second) = (story("달", "하나"), story("달", "둘"));
    world.label("달1", &first);
    world.label("달2", &second);
    let opened = world.known("달.txt", &first, 5);
    let other = world.known("사본.txt", &second, 9);
    world.write("달.txt", &format!("{first}이어진 글이 붙었다.\n"));
    (world, opened, other)
}

#[test]
fn cases_1_5_to_1_7_follow_the_choice() {
    for (case, expected) in [
        (
            "1-5",
            vec!["달: 달1/달 @5 [달.txt*!]", "사본: 달2/달 @9 [사본.txt*=]"],
        ),
        (
            "1-6",
            vec!["달: 달1/달 @5 []", "사본: 달2/달 @9 [달.txt*? 사본.txt=]"],
        ),
        (
            "1-7",
            vec![
                "달: 달1/달 @5 []",
                "사본: 달2/달 @9 [사본.txt*=]",
                "달: -/달 @0 [달.txt*=]",
            ],
        ),
    ] {
        let (world, opened, other) = appended_with_two_candidates();
        let _held = world.hold_jobs();
        let (session, candidates, _events) = world.open_choosing(opened);
        assert_eq!(candidates, [opened, other], "{case}: 자기 자신도 후보다");
        let pick = match case {
            "1-5" => Pick::Book(opened),
            "1-6" => Pick::Book(other),
            _ => Pick::New,
        };

        let ready = world.choose(session, pick);

        assert_eq!(world.books(), expected, "{case}");
        match pick {
            Pick::Book(book) => assert_eq!(ready.book, book, "{case}"),
            Pick::New => assert!(![opened, other].contains(&ready.book), "{case}"),
        }
    }
}

#[test]
fn case_2_1_first_open_starts_the_book_itself() {
    let mut world = World::new();
    let text = story("달", "하나");
    world.label("달1", &text);
    let book = world.add("달.txt", &text);
    let _held = world.hold_jobs();

    let (ready, _events) = world.open(book);

    assert_eq!((ready.book, shown(&ready)), (book, 0));
    assert_eq!(world.books(), ["달: -/달 @0 [달.txt*=]"]);
}

#[test]
fn case_2_2_moved_file_opens_the_original_book() {
    for changed_after_adding in [false, true] {
        let mut world = World::new();
        let text = story("달", "하나");
        world.label("달1", &text);
        let byte = byte_of(&text, "달 900번째");
        let found = world.known("달.txt", &text, byte);
        world.run("UPDATE book SET removed_at = 3");
        let opened = world.add("옮김.txt", &text);
        if changed_after_adding {
            world.write("옮김.txt", &format!("{text}이어진 글이 붙었다.\n"));
        }
        let _held = world.hold_jobs();

        let (ready, _events) = world.open(opened);

        assert_eq!((ready.book, shown(&ready)), (found, byte));
        assert_eq!(
            world.books(),
            [format!("달: 달1/달 @{byte} [달.txt= 옮김.txt*?]")],
            "연 책의 줄은 지우고, 숨긴 책은 다시 보인다"
        );
    }
}

#[test]
fn case_2_2_book_without_a_record_is_not_its_own_candidate() {
    let mut world = World::new();
    let text = story("달", "하나");
    world.label("달1", &text);
    let found = world.known("달.txt", &text, 5);
    let opened = world.add("옮김.txt", &text);
    // 보조 해시만 미리 구해 둔 책이다. 읽은 적은 없다.
    world.run("UPDATE book SET aux_hash = (SELECT aux_hash FROM book WHERE id = 1)");
    let _held = world.hold_jobs();

    let (ready, _events) = world.open(opened);

    assert_eq!(ready.book, found, "묻지 않고 읽던 책을 연다");
    assert_eq!(world.books(), ["달: 달1/달 @5 [달.txt= 옮김.txt*?]"]);
}

/// 앞이 같은 책 둘(`달`, `별`)이 있고, 처음 여는 `새것`의 내용은 `달`과 같다.
fn fresh_with_two_candidates() -> (World, [BookId; 3]) {
    let mut world = World::new();
    let (first, second) = (story("달", "하나"), story("달", "둘"));
    world.label("달1", &first);
    world.label("달2", &second);
    let moon = world.known("달.txt", &first, 5);
    let star = world.known("별.txt", &second, 9);
    let fresh = world.add("새것.txt", &first);
    (world, [moon, star, fresh])
}

#[test]
fn cases_2_3_and_2_4_follow_the_choice() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    let _held = world.hold_jobs();
    let (session, candidates, _events) = world.open_choosing(fresh);
    assert_eq!(candidates, [moon, star], "자기 자신은 후보가 아니다");
    assert_eq!(world.choose(session, Pick::Book(star)).book, star, "2-3");
    assert_eq!(
        world.books(),
        [
            "달: 달1/달 @5 [달.txt*=]",
            "별: 달2/달 @9 [별.txt= 새것.txt*?]"
        ],
        "2-3"
    );

    let (world, [_, _, fresh]) = fresh_with_two_candidates();
    let _held = world.hold_jobs();
    let (session, _, _events) = world.open_choosing(fresh);
    assert_eq!(world.choose(session, Pick::New).book, fresh, "2-4");
    assert_eq!(
        world.books(),
        [
            "달: 달1/달 @5 [달.txt*=]",
            "별: 달2/달 @9 [별.txt*=]",
            "새것: -/달 @0 [새것.txt*=]",
        ],
        "2-4: 새 줄을 만들지 않는다"
    );
}

#[test]
fn case_2_5_closing_without_a_choice_changes_nothing() {
    let (with_record, opened, _) = appended_with_two_candidates();
    let (without_record, [_, _, fresh]) = fresh_with_two_candidates();
    let (touched, [_, _, touched_fresh]) = fresh_with_two_candidates();
    let same_head = story("달", "셋");
    touched.write("새것.txt", &same_head);
    for (case, world, book) in [
        ("기록 있음, 캐시 키 바뀜", with_record, opened),
        ("기록 없음, 캐시 키 그대로", without_record, fresh),
        ("기록 없음, 캐시 키 바뀜", touched, touched_fresh),
    ] {
        let before = world.sql(dump);

        let (session, _, _events) = world.open_choosing(book);
        world.reader.close(session);

        assert_eq!(world.sql(dump), before, "{case}");
        let late = world.reader.choose(&world.jobs, session, Pick::New);
        assert!(matches!(late, Err(OpenError::NoSuchSession)), "{case}");
    }
}

#[test]
fn only_a_candidate_can_be_chosen_and_the_choice_stays_open() {
    let (world, [moon, _, fresh]) = fresh_with_two_candidates();
    let before = world.sql(dump);
    let (session, _, _events) = world.open_choosing(fresh);

    let wrong = world
        .reader
        .choose(&world.jobs, session, Pick::Book(BookId(99)));

    assert!(matches!(wrong, Err(OpenError::NotCandidate)));
    assert_eq!(world.sql(dump), before);
    assert_eq!(world.choose(session, Pick::Book(moon)).book, moon);
}

#[test]
fn candidates_carry_what_the_dialog_shows() {
    let (world, [_, _, fresh]) = fresh_with_two_candidates();
    world.run("UPDATE book SET last_opened_at = 8, author = '지은이' WHERE title = '별'");
    let (opened, _events) = world.try_open(fresh);
    let Ok(Opened::Choose { candidates, .. }) = opened else {
        panic!("묻지 않았다");
    };

    let first = &candidates[0];
    assert_eq!(first.title.expose(), "별", "최근에 읽은 책이 먼저다");
    assert_eq!(first.author, Some(Redacted::new("지은이".to_owned())));
    assert_eq!(first.file_name, Some(Redacted::new("별.txt".to_owned())));
    assert_eq!(first.byte, Some(9));
    assert_eq!(first.size, Some(story("달", "둘").len() as u64));
    assert_eq!(first.last_opened_at, Some(8));
}

// 표 2: 전체 해시가 끝났을 때

#[test]
fn case_f1_same_file_is_merged_into_the_known_book() {
    let (world, [moon, _, fresh]) = fresh_with_two_candidates();
    for byte in [10, 20] {
        world.mark(moon, byte);
    }
    let mut held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::New);
    let (second, second_events) = world.open(fresh);
    world.save_position(fresh, 700);
    for byte in [20, 30] {
        world.mark(fresh, byte);
    }

    // 하나만 풀어 두 작업이 맡긴 순서대로 돌게 한다.
    held.pop();

    assert_eq!(
        events.identity(),
        Identity::Merged {
            book: moon,
            saved_byte: 5
        }
    );
    assert_eq!(
        world.books(),
        [
            "달: 달1/달 @5 [달.txt= 새것.txt*=]",
            "별: 달2/달 @9 [별.txt*=]",
        ],
        "읽던 위치는 있던 책의 것이다"
    );
    assert_eq!(world.marks(moon), [10, 20, 30], "같은 자리는 하나만 남긴다");
    // 같은 책을 읽던 다른 세션도 남은 책을 가리킨다.
    assert_eq!(world.reader.book(second.session), Some(moon));
    assert_eq!(second_events.identity(), Identity::Same { book: moon });
}

#[test]
fn case_f1_moves_paths_and_drops_the_missing_ones() {
    let (world, [moon, _, fresh]) = fresh_with_two_candidates();
    world.write("다른 곳.txt", "아직 확인하지 않은 파일");
    world.add_path(fresh, "다른 곳.txt", false);
    fs::remove_file(world.path("달.txt")).unwrap();
    world.sql(|conn| {
        conn.execute("DELETE FROM reading_position WHERE book_id = ?1", [moon.0])
            .unwrap()
    });
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::New);
    world.save_position(fresh, 700);
    drop(held);

    assert_eq!(
        events.identity(),
        Identity::Merged {
            book: moon,
            saved_byte: 700
        }
    );
    assert_eq!(
        world.books(),
        [
            "달: 달1/달 @700 [다른 곳.txt? 새것.txt*=]",
            "별: 달2/달 @9 [별.txt*=]",
        ],
        "있던 책에 위치가 없으면 옮기고, 확인하지 않은 경로의 캐시 키는 비운다"
    );
}

#[test]
fn case_f2_wrong_choice_is_undone() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    let work = world.work("별 연작", &[star]);
    world.mark(star, 40);
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    let ready = world.choose(session, Pick::Book(star));
    world.save_position(star, 700);
    drop(held);

    assert_eq!(
        events.identity(),
        Identity::Merged {
            book: moon,
            saved_byte: 5
        }
    );
    assert_eq!(
        world.books(),
        [
            "달: 달1/달 @5 [달.txt= 새것.txt*=]",
            "별: 달2/달 @9 [별.txt*=]",
        ],
        "잘못 고른 책의 위치와 주 경로는 열기 전과 같다"
    );
    assert_eq!(world.reader.book(ready.session), Some(moon));
    assert_eq!(world.marks(star), [40]);
    let opened_at = |title: &str| -> i64 {
        world.sql(|conn| {
            let sql = "SELECT last_opened_at FROM book WHERE title = ?1";
            conn.query_row(sql, [title], |row| row.get(0)).unwrap()
        })
    };
    assert_eq!(opened_at("별"), 5, "읽은 적 없는 것이 된다");
    assert!(opened_at("달") > 5);
    assert_eq!(world.volumes(work), (vec!["별".to_owned()], None));
}

#[test]
fn case_f2_returns_a_missing_position_and_the_inherited_seat() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    let work = world.work("연작", &[fresh]);
    world.sql(|conn| {
        conn.execute("DELETE FROM reading_position WHERE book_id = ?1", [star.0])
            .unwrap()
    });
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    assert_eq!(world.volumes(work).0, ["별"], "고른 책이 자리를 잇는다");
    drop(held);

    events.identity();

    assert_eq!(
        world.books(),
        [
            "달: 달1/달 @5 [달.txt= 새것.txt*=]",
            "별: 달2/달 @- [별.txt*=]",
        ]
    );
    assert_eq!(
        world.volumes(work),
        (vec!["달".to_owned()], Some("달".to_owned())),
        "작품의 자리는 진짜 책이 잇는다"
    );
    assert_eq!(world.reader.book(SessionId(2)), Some(moon));
}

#[test]
fn case_f2_chosen_book_with_only_a_position_is_not_merged_away() {
    let (world, [moon, star, fresh]) = fresh_with_two_candidates();
    // 읽다가 전체 해시가 끝나기 전에 닫은 책이다.
    world.run(&format!(
        "UPDATE book SET file_id = NULL WHERE id = {}",
        star.0
    ));
    let work = world.work("별 연작", &[star]);
    world.mark(star, 40);
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    let ready = world.choose(session, Pick::Book(star));
    world.save_position(star, 700);
    drop(held);

    assert_eq!(
        events.identity(),
        Identity::Merged {
            book: moon,
            saved_byte: 5
        }
    );
    assert_eq!(
        world.books(),
        [
            "달: 달1/달 @5 [달.txt= 새것.txt*=]",
            "별: -/달 @9 [별.txt*=]",
        ],
        "고른 책은 고르기 전과 같고 파일만 내용이 같은 책으로 간다"
    );
    assert_eq!((world.marks(star), world.marks(moon)), (vec![40], vec![]));
    assert_eq!(world.volumes(work), (vec!["별".to_owned()], None));
    assert_eq!(world.reader.book(ready.session), Some(moon));
}

#[test]
fn case_f1_book_closed_before_the_hash_is_merged_next_time() {
    let (world, [moon, _, fresh]) = fresh_with_two_candidates();
    let held = world.hold_jobs();
    let (session, _, _events) = world.open_choosing(fresh);
    let first = world.choose(session, Pick::New);
    world.reader.close(first.session);
    // 이제 위치가 있어 묻지 않고 자기 파일로 열린다. 고른 책이 아니다.
    let (_ready, events) = world.open(fresh);
    drop(held);

    assert_eq!(
        events.identity(),
        Identity::Merged {
            book: moon,
            saved_byte: 5
        }
    );
    assert_eq!(
        world.books(),
        [
            "달: 달1/달 @5 [달.txt= 새것.txt*=]",
            "별: 달2/달 @9 [별.txt*=]",
        ]
    );
}

#[test]
fn case_f3_moved_file_is_the_same_book() {
    for old_file_exists in [true, false] {
        let mut world = World::new();
        let text = story("달", "하나");
        world.label("달1", &text);
        let found = world.known("달.txt", &text, 5);
        let opened = world.add("옮김.txt", &text);
        if !old_file_exists {
            fs::remove_file(world.path("달.txt")).unwrap();
        }

        let (_ready, events) = world.open(opened);

        assert_eq!(events.identity(), Identity::Same { book: found });
        let paths = if old_file_exists {
            "달.txt= 옮김.txt*="
        } else {
            "옮김.txt*="
        };
        assert_eq!(world.books(), [format!("달: 달1/달 @5 [{paths}]")]);
    }
}

#[test]
fn case_f4_new_edition_follows_the_new_file() {
    let mut world = World::new();
    let (first, second) = (story("달", "하나"), story("달", "둘"));
    world.label("달1", &first);
    world.label("달2", &second);
    let found = world.known("달.txt", &first, 5);
    let opened = world.add("새 판.txt", &second);

    let (_ready, events) = world.open(opened);

    assert_eq!(events.identity(), Identity::NewEdition { book: found });
    assert_eq!(world.books(), ["달: 달2/달 @5 [새 판.txt*=]"]);
    assert_eq!(
        fs::read_to_string(world.path("달.txt")).unwrap(),
        first,
        "뺀 경로의 파일은 건드리지 않는다"
    );

    // 알려진 한계: 옛 판을 다시 넣어 열면 책이 옛 판을 따른다.
    let old = world.add("달.txt", &first);
    let (_ready, events) = world.open(old);
    assert_eq!(events.identity(), Identity::NewEdition { book: found });
    assert_eq!(world.books(), ["달: 달1/달 @5 [달.txt*=]"]);
}

#[test]
fn case_f5_first_open_stores_the_file_id() {
    let mut world = World::new();
    let text = story("달", "하나");
    world.label("달1", &text);
    let book = world.add("달.txt", &text);
    world.write("다른 곳.txt", "아직 확인하지 않은 파일");
    world.add_path(book, "다른 곳.txt", false);

    let (_ready, events) = world.open(book);

    let outcome = events.finish();
    assert_eq!(outcome.identity, Some(Identity::Same { book }));
    assert_eq!(outcome.index, Some(TocKind::Chapters));
    assert_eq!(world.books(), ["달: 달1/달 @0 [다른 곳.txt? 달.txt*=]"]);
}

// 경로와 작품

#[test]
fn missing_primary_file_promotes_the_alternate() {
    let mut world = World::new();
    let text = story("달", "하나");
    world.label("달1", &text);
    let byte = byte_of(&text, "달 900번째");
    let book = world.known("달.txt", &text, byte);
    world.write("사본.txt", &text);
    world.add_path(book, "사본.txt", false);
    fs::remove_file(world.path("달.txt")).unwrap();
    let _held = world.hold_jobs();

    let (ready, _events) = world.open(book);

    assert_eq!((ready.book, shown(&ready)), (book, byte));
    assert_eq!(
        world.books(),
        [format!("달: 달1/달 @{byte} [달.txt! 사본.txt*=]")]
    );
}

#[test]
fn work_points_at_the_book_that_was_opened() {
    let mut world = World::new();
    let text = story("달", "하나");
    world.label("달1", &text);
    world.known("달.txt", &text, 5);
    let opened = world.add("옮김.txt", &text);
    let other = world.add("둘째 권.txt", "둘째 권의 글");
    let work = world.work("연작", &[opened, other]);
    world.run(&format!("UPDATE work SET last_book_id = {}", opened.0));

    let (_ready, events) = world.open(opened);

    assert_eq!(events.finish().left_work, None, "빠진 권이 없다");
    assert_eq!(
        world.volumes(work),
        (
            vec!["달".to_owned(), "둘째 권".to_owned()],
            Some("달".to_owned())
        ),
        "찾은 책이 지운 책의 자리를 잇는다"
    );
}

#[test]
fn losing_a_volume_is_reported() {
    let world = World::new();
    let text = story("달", "하나");
    let found = world.known("달.txt", &text, 5);
    let opened = world.add("옮김.txt", &text);
    let kept_in = world.work("있던 작품", &[found]);
    let left = world.work("빠진 작품", &[opened]);
    world.run(&format!("UPDATE work SET last_book_id = {}", opened.0));

    let (_ready, events) = world.open(opened);

    assert_eq!(
        events.finish().left_work,
        Some(LeftWork {
            work: left,
            work_title: Redacted::new("빠진 작품".to_owned()),
            title: Redacted::new("옮김".to_owned()),
            book: found,
            kept_in,
            kept_in_title: Redacted::new("있던 작품".to_owned()),
        })
    );
    assert_eq!(world.volumes(left), (vec![], None));
    assert_eq!(
        world.volumes(kept_in),
        (vec!["달".to_owned()], Some("달".to_owned()))
    );
}

#[test]
fn merging_keeps_the_volume_or_reports_it() {
    for known_book_has_work in [false, true] {
        let (world, [moon, _, fresh]) = fresh_with_two_candidates();
        let work = world.work("연작", &[fresh]);
        if known_book_has_work {
            world.work("있던 작품", &[moon]);
        }
        let (session, _, events) = world.open_choosing(fresh);
        world.choose(session, Pick::New);

        let outcome = events.finish();

        if known_book_has_work {
            let left_work = outcome.left_work.unwrap();
            assert_eq!((left_work.work, left_work.book), (work, moon));
            assert_eq!(world.volumes(work), (vec![], None));
        } else {
            assert_eq!(outcome.left_work, None);
            assert_eq!(
                world.volumes(work),
                (vec!["달".to_owned()], Some("달".to_owned()))
            );
        }
    }
}

#[test]
fn inherited_seat_keeps_its_place_in_the_work() {
    for merged_by_hash in [false, true] {
        let (world, [_, star, fresh]) = fresh_with_two_candidates();
        let (first, last) = (world.add("가.txt", "첫 권"), world.add("다.txt", "끝 권"));
        let work = world.work("연작", &[first, fresh, last]);
        let (session, _, events) = world.open_choosing(fresh);
        let pick = if merged_by_hash {
            Pick::New
        } else {
            Pick::Book(star)
        };
        let held = world.hold_jobs();
        world.choose(session, pick);
        let seated = if merged_by_hash { "새것" } else { "별" };
        assert_eq!(world.volumes(work).0, ["가", seated, "다"]);
        drop(held);

        events.finish();

        assert_eq!(world.volumes(work).0, ["가", "달", "다"]);
    }
}

#[test]
fn hidden_book_comes_back_when_the_file_is_its_own() {
    for wrong_choice in [false, true] {
        let (world, [moon, star, fresh]) = fresh_with_two_candidates();
        world.run(&format!(
            "UPDATE book SET removed_at = 3 WHERE id = {}",
            moon.0
        ));
        let (session, _, events) = world.open_choosing(fresh);
        world.choose(
            session,
            if wrong_choice {
                Pick::Book(star)
            } else {
                Pick::New
            },
        );

        events.identity();

        assert_eq!(
            world.books(),
            [
                "달: 달1/달 @5 [달.txt= 새것.txt*=]",
                "별: 달2/달 @9 [별.txt*=]",
            ],
            "잘못 고름: {wrong_choice}"
        );
    }
}

#[test]
fn hidden_book_chosen_by_mistake_is_hidden_again() {
    let (world, [_, star, fresh]) = fresh_with_two_candidates();
    world.run(&format!(
        "UPDATE book SET removed_at = 3 WHERE id = {}",
        star.0
    ));
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    assert_eq!(
        world.books()[1],
        "별: 달2/달 @9 [별.txt= 새것.txt*?]",
        "고르면 다시 보인다"
    );
    drop(held);

    events.identity();

    assert_eq!(world.books()[1], "별: 달2/달 @9 [별.txt*=] (숨김)");
}

// 지운 번호

#[test]
fn number_of_a_deleted_book_still_opens_the_book_that_was_kept() {
    let world = World::new();
    let text = story("달", "하나");
    let found = world.known("달.txt", &text, 5);
    let moved = world.add("옮김.txt", &text);
    let (ready, events) = world.open(moved);
    assert_eq!(ready.book, found);
    events.identity();

    world.add("별.txt", &story("별", "하나"));

    assert_eq!(
        world.open(moved).0.book,
        found,
        "다른 소설을 넣은 뒤에도 옛 번호는 남은 책이다"
    );
}

#[test]
fn new_book_made_while_opening_does_not_take_a_deleted_number() {
    let world = World::new();
    let text = story("달", "하나");
    let found = world.known("달.txt", &text, 5);
    let replaced = world.known("별.txt", &story("별", "하나"), 5);
    let moved = world.add("옮김.txt", &text);
    world.open(moved).1.identity();
    // 1-4: 같은 경로에 처음 보는 글이 와서 새 책이 생긴다.
    world.write("별.txt", &story("해", "하나"));
    let (made, events) = world.open(replaced);
    events.identity();

    assert_ne!(made.book, moved);
    assert_eq!(world.open(moved).0.book, found);
}

// 되돌리기

/// 쓰기 하나를 실패하게 만든다.
const WRITES: [(&str, &str); 15] = [
    ("book", "INSERT"),
    ("book", "UPDATE"),
    ("book", "DELETE"),
    ("book_path", "INSERT"),
    ("book_path", "UPDATE"),
    ("book_path", "DELETE"),
    ("reading_position", "INSERT"),
    ("reading_position", "UPDATE"),
    ("reading_position", "DELETE"),
    ("bookmark", "INSERT"),
    ("bookmark", "UPDATE"),
    ("bookmark", "DELETE"),
    ("work", "INSERT"),
    ("work", "UPDATE"),
    ("work", "DELETE"),
];

fn fail_on(world: &World, (table, operation): (&str, &str)) {
    world.run(&format!(
        "CREATE TRIGGER fail BEFORE {operation} ON {table}
         BEGIN SELECT RAISE(ABORT, '시험용 실패'); END;"
    ));
}

#[test]
fn failed_open_leaves_the_library_as_it_was() {
    let mut failed = Vec::new();
    for write in WRITES {
        let world = World::new();
        let text = story("달", "하나");
        let found = world.known("달.txt", &text, 5);
        world.run("DELETE FROM reading_position");
        let opened = world.add("옮김.txt", &text);
        world.work("연작", &[opened]);
        world.mark(found, 10);
        fail_on(&world, write);
        let before = world.sql(dump);

        if world.try_open(opened).0.is_err() {
            assert_eq!(world.sql(dump), before, "{write:?}에서 실패했다");
            failed.push(write);
        }
    }
    assert_eq!(
        failed,
        [
            ("book", "UPDATE"),
            ("book", "DELETE"),
            ("book_path", "UPDATE"),
            ("reading_position", "INSERT"),
            ("work", "UPDATE"),
        ],
        "여는 동안 하는 쓰기"
    );
}

#[test]
fn failed_merge_leaves_the_library_as_it_was() {
    // (고르는 것, 그 갈래가 하는 쓰기)
    let cases = [
        (
            "F-1",
            vec![
                ("book", "UPDATE"),
                ("book", "DELETE"),
                ("book_path", "UPDATE"),
                ("book_path", "DELETE"),
                ("reading_position", "DELETE"),
                ("bookmark", "UPDATE"),
                ("bookmark", "DELETE"),
                ("work", "UPDATE"),
            ],
        ),
        (
            "F-2",
            vec![
                ("book", "UPDATE"),
                ("book_path", "UPDATE"),
                ("book_path", "DELETE"),
                ("reading_position", "INSERT"),
                ("reading_position", "UPDATE"),
                ("work", "UPDATE"),
            ],
        ),
    ];
    for (case, expected) in cases {
        let mut failed = Vec::new();
        for write in WRITES {
            let (world, [moon, star, fresh]) = fresh_with_two_candidates();
            world.work("연작", &[fresh]);
            world.mark(moon, 10);
            fs::remove_file(world.path("달.txt")).unwrap();
            let held = world.hold_jobs();
            let (session, _, events) = world.open_choosing(fresh);
            let pick = if case == "F-1" {
                Pick::New
            } else {
                Pick::Book(star)
            };
            let ready = world.choose(session, pick);
            world.mark(ready.book, 10);
            world.mark(ready.book, 20);
            fail_on(&world, write);
            let before = world.sql(dump);
            drop(held);

            if events.finish().failed {
                assert_eq!(world.sql(dump), before, "{case} {write:?}에서 실패했다");
                assert_eq!(world.reader.book(ready.session), Some(ready.book));
                failed.push(write);
            }
        }
        assert_eq!(failed, expected, "{case}가 하는 쓰기");
    }
}

// 겹치는 열기, 닫기

#[test]
fn ready_does_not_wait_for_the_full_hash() {
    let world = World::new();
    let book = world.add("달.txt", &story("달", "하나"));
    let held = world.hold_jobs();

    let (ready, events) = world.open(book);

    assert!(!ready.segment.paragraphs.is_empty());
    let file_id = || -> Option<Vec<u8>> {
        world.sql(|conn| {
            conn.query_row("SELECT file_id FROM book", [], |row| row.get(0))
                .unwrap()
        })
    };
    assert_eq!(file_id(), None, "작업 스레드가 막혀 있어 해시할 수 없다");
    drop(held);
    events.identity();
    assert!(file_id().is_some());
}

#[test]
fn closing_before_the_hash_keeps_the_position_and_checks_again_next_time() {
    let mut world = World::new();
    let text = story("달", "하나");
    world.label("달1", &text);
    let (book, other) = (
        world.add("달.txt", &text),
        world.add("별.txt", &story("별", "하나")),
    );
    world.label("별1", &story("별", "하나"));
    let held = world.hold_jobs();
    let (ready, closed) = world.open(book);
    world.save_position(book, 700);

    world.reader.close(ready.session);
    let (_other, events) = world.open(other);
    drop(held);

    assert_eq!(events.identity(), Identity::Same { book: other });
    assert_eq!(
        world.books(),
        ["달: -/달 @700 [달.txt*=]", "별: 별1/별 @0 [별.txt*=]"],
        "닫은 책에는 아무것도 적지 않는다"
    );
    assert!(
        closed.0.try_iter().next().is_none(),
        "닫은 책의 알림이 왔다"
    );

    let (ready, events) = world.open(book);
    assert_eq!(ready.book, book);
    assert_eq!(events.identity(), Identity::Same { book });
    assert_eq!(world.books()[0], "달: 달1/달 @700 [달.txt*=]");
}

#[test]
fn opening_another_book_while_hashing_does_not_mix_them() {
    let mut world = World::new();
    let (moon_text, star_text) = (story("달", "하나"), story("별", "하나"));
    world.label("달1", &moon_text);
    world.label("별1", &star_text);
    let moon = world.add("달.txt", &moon_text);
    let star = world.add("별.txt", &star_text);
    let held = world.hold_jobs();

    let (_, moon_events) = world.open(moon);
    let (_, star_events) = world.open(star);
    drop(held);

    assert_eq!(moon_events.identity(), Identity::Same { book: moon });
    assert_eq!(star_events.identity(), Identity::Same { book: star });
    assert_eq!(
        world.books(),
        ["달: 달1/달 @0 [달.txt*=]", "별: 별1/별 @0 [별.txt*=]"]
    );
}

/// 두 스레드에서 한꺼번에 연다.
fn open_together(world: &World, books: [BookId; 2]) -> [(Ready, Events); 2] {
    let barrier = Barrier::new(2);
    thread::scope(|scope| {
        books
            .map(|book| {
                let barrier = &barrier;
                scope.spawn(move || {
                    barrier.wait();
                    world.open(book)
                })
            })
            .map(|thread| thread.join().unwrap())
    })
}

#[test]
fn opening_the_same_moved_file_twice_ends_in_one_book() {
    for _ in 0..5 {
        let mut world = World::new();
        let text = story("달", "하나");
        world.label("달1", &text);
        let found = world.known("달.txt", &text, 5);
        let opened = world.add("옮김.txt", &text);

        // 먼저 연 쪽의 해시가 끝나면 나중에 연 쪽은 확인할 것이 없으므로, 둘 다 연 뒤에 풀어 준다.
        let held = world.hold_jobs();
        let sessions = open_together(&world, [opened, opened]);
        drop(held);

        for (ready, events) in sessions {
            assert_eq!(ready.book, found);
            assert_eq!(events.identity(), Identity::Same { book: found });
        }
        assert_eq!(
            world.books(),
            ["달: 달1/달 @5 [달.txt= 옮김.txt*=]"],
            "화면이 지운 책의 번호를 들고 있어도 남은 책이 열린다"
        );
    }
}

#[test]
fn opening_two_copies_together_ends_in_one_book() {
    for _ in 0..5 {
        let mut world = World::new();
        let text = story("달", "하나");
        world.label("달1", &text);
        let copies = [world.add("가.txt", &text), world.add("나.txt", &text)];

        let held = world.hold_jobs();
        let sessions = open_together(&world, copies);
        drop(held);

        let books = sessions.map(|(ready, events)| {
            events.identity();
            world.reader.book(ready.session).unwrap()
        });
        assert_eq!(books[0], books[1], "두 세션이 같은 책을 가리킨다");
        assert_eq!(world.books().len(), 1, "{:?}", world.books());
        let line = world.books().remove(0);
        assert!(line.contains(": 달1/달 @0 ["), "{line}");
        assert!(line.contains("가.txt") && line.contains("나.txt"), "{line}");
    }
}

#[test]
fn position_from_before_the_wrong_choice_survives_a_second_session() {
    let (world, [_, star, fresh]) = fresh_with_two_candidates();
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    let first = world.choose(session, Pick::Book(star));
    world.save_position(star, 700);
    // 닫지 않고 같은 책을 한 번 더 연다. 이때 줄에 있는 위치는 다른 파일의 것이다.
    let (session, _, second_events) = world.open_choosing(star);
    world.choose(session, Pick::Book(star));
    world.reader.close(first.session);
    drop(held);

    second_events.identity();

    assert!(events.0.try_iter().next().is_none());
    assert_eq!(world.books()[1], "별: 달2/달 @9 [별.txt*=]");
}

// 바뀐 파일

#[test]
fn file_changed_before_the_index_job_is_not_stored() {
    let mut world = World::new();
    let text = story("달", "하나");
    world.label("달1", &text);
    let book = world.add("달.txt", &text);
    let held = world.hold_jobs();
    let (ready, events) = world.open(book);
    world.write("달.txt", &format!("{text}이어진 글이 붙었다.\n"));
    drop(held);

    let outcome = events.finish();

    assert_eq!(
        outcome,
        Outcome {
            file_changed: true,
            ..Outcome::default()
        }
    );
    assert_eq!(world.books(), ["달: -/달 @0 [달.txt*!]"]);
    let next = world.reader.segment(ready.session, 0, Direction::Next);
    assert!(matches!(next, Err(OpenError::FileChanged)));
    assert!(events.finish().file_changed, "조각을 읽을 때도 알린다");
}

#[test]
fn file_changed_while_indexing_is_not_stored() {
    let mut world = World::new();
    // 1MB 블록이 여럿이라 첫 진행률이 온 뒤에도 읽을 것이 남아 있다.
    let text = story("달", "하나").repeat(30);
    world.label("달1", &text);
    let book = world.add("달.txt", &text);
    let path = world.path("달.txt");
    let (sender, received) = mpsc::channel();
    let changed = format!("{text}이어진 글이 붙었다.\n");
    let once = Mutex::new(Some(changed));

    let opened = world.reader.open(&world.jobs, book, move |event| {
        if matches!(event, Event::IndexProgress(_))
            && let Some(changed) = once.lock().unwrap().take()
        {
            fs::write(&path, changed).unwrap();
        }
        let _ = sender.send(event);
    });

    assert!(matches!(opened, Ok(Opened::Ready(_))));
    let outcome = Events(received).finish();
    assert!(outcome.file_changed, "{outcome:?}");
    assert_eq!(outcome.identity, None);
    assert_eq!(world.books(), ["달: -/달 @0 [달.txt*!]"]);
}

#[test]
fn file_changed_while_choosing_must_be_opened_again() {
    let (world, [_, _, fresh]) = fresh_with_two_candidates();
    let (session, _, _events) = world.open_choosing(fresh);
    let before = world.sql(dump);
    world.write("새것.txt", "전혀 다른 글");

    let chosen = world.reader.choose(&world.jobs, session, Pick::New);

    assert!(matches!(chosen, Err(OpenError::FileChanged)));
    assert_eq!(world.sql(dump), before);
}

#[test]
fn unreadable_files_change_nothing() {
    let world = World::new();
    let gone = world.add("없음.txt", "글");
    fs::remove_file(world.path("없음.txt")).unwrap();
    let empty = world.add("빈 파일.txt", "");
    let binary = world.add("그림.txt", "\u{89}PNG\0\0\0\u{1}\0가");
    let before = world.sql(dump);

    let (result, _) = world.try_open(gone);
    assert!(
        matches!(&result, Err(OpenError::File(error)) if error.kind() == std::io::ErrorKind::NotFound),
        "{result:?}"
    );
    assert!(matches!(world.try_open(empty).0, Err(OpenError::EmptyFile)));
    assert!(matches!(world.try_open(binary).0, Err(OpenError::NotText)));
    assert!(matches!(
        world.try_open(BookId(99)).0,
        Err(OpenError::NoSuchBook)
    ));
    assert_eq!(world.sql(dump), before);
}

// 색인과 읽기

#[test]
fn verified_file_is_not_hashed_again() {
    let world = World::new();
    let text = "제1화\n\n바람이 불었다.\n\n제2화\n\n비가 왔다.\n";
    let book = world.known("달.txt", text, 0);

    let first = world.open(book).1.finish();
    assert_eq!(
        (first.identity, first.index),
        (None, Some(TocKind::Chapters)),
        "색인만 만든다"
    );

    let _held = world.hold_jobs();
    let (ready, events) = world.open(book);
    assert_eq!(
        events.finish().index,
        Some(TocKind::Chapters),
        "저장해 둔 색인을 써서 뒤 작업이 필요 없다"
    );
    assert_eq!(ready.segment.chapter, Some(0));
}

#[test]
fn segments_continue_from_the_first_one() {
    let world = World::new();
    let text = story("달", "하나").repeat(4);
    let book = world.add("달.txt", &text);
    let (ready, events) = world.open(book);
    events.finish();

    let mut read = ready.segment.paragraphs.len();
    let mut from = ready.segment.range.end;
    while let Some(next) = world
        .reader
        .segment(ready.session, from, Direction::Next)
        .unwrap()
    {
        read += next.paragraphs.len();
        from = next.range.end;
    }

    assert_eq!(read, text.split_terminator("\n\n").count());
    let last = world.reader.segment(ready.session, from, Direction::Prev);
    assert_eq!(last.unwrap().unwrap().range.end, from);
}

#[test]
fn originals_are_only_read() {
    let (world, [_, star, fresh]) = fresh_with_two_candidates();
    let folder = world.dir.path().join("novels");
    let snapshot = || -> Vec<_> {
        let mut files: Vec<_> = fs::read_dir(&folder)
            .unwrap()
            .map(|entry| {
                let path = entry.unwrap().path();
                let modified = File::open(&path).unwrap().metadata().unwrap().modified();
                (path.clone(), fs::read(&path).unwrap(), modified.unwrap())
            })
            .collect();
        files.sort();
        files
    };
    let before = snapshot();

    let (session, _, events) = world.open_choosing(fresh);
    let ready = world.choose(session, Pick::Book(star));
    events.identity();
    world.reader.close(ready.session);

    assert!(snapshot() == before, "원본 폴더가 바뀌었다");
}

// 앵커 글

fn resume_at(text: &str, position: &Position) -> u64 {
    let mut file = Cursor::new(text);
    let format = Format::read(&mut file, encoding_rs::UTF_8, 0).unwrap();
    let (segment, place) = resume(&mut file, format, None, position).unwrap();
    segment.byte_at(place).unwrap()
}

fn position_of(text: &str, needle: &str) -> Position {
    let mut file = Cursor::new(text);
    let format = Format::read(&mut file, encoding_rs::UTF_8, 0).unwrap();
    let byte = byte_of(text, needle);
    let segment = Segments::new(&mut file, format, None)
        .unwrap()
        .at(byte)
        .unwrap();
    let place: Place = segment.place_of(byte).unwrap();
    position_at(&segment, place).unwrap()
}

#[test]
fn anchor_finds_the_sentence_that_moved() {
    let old = story("달", "하나");
    let saved = position_of(&old, "30번째 종이");
    assert_eq!(saved.anchor.expose(), "30번째 종이 울렸다.");
    assert_eq!(resume_at(&old, &saved), saved.byte, "바뀌지 않은 글");

    let at = old.find("하나 뒤로 0번째").unwrap();
    for inserted in ["머리말이 새로 붙었다.\n\n".repeat(20), String::new()] {
        // 앞에 글이 붙거나, 앞의 문단 하나가 빠졌다.
        let cut = if inserted.is_empty() {
            at + "하나 뒤로 0번째 종이 울렸다.\n\n".len()
        } else {
            at
        };
        let new = format!("{}{inserted}{}", &old[..at], &old[cut..]);
        assert_eq!(resume_at(&new, &saved), byte_of(&new, "30번째 종이"));
    }
}

#[test]
fn position_is_kept_when_the_anchor_is_gone_or_far() {
    let old = story("달", "하나");
    let saved = position_of(&old, "하나 뒤로 30번째");
    let gone = story("달", "두울");
    assert_eq!(resume_at(&gone, &saved), saved.byte);

    let far = format!("{}{}", "먼 앞 이야기다.\n\n".repeat(5_000), old);
    let shown = resume_at(&far, &saved);
    assert!(
        shown.abs_diff(saved.byte) < 100,
        "64KB 밖까지 찾았다: {shown}"
    );
}
