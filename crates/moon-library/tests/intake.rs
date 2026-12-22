//! 고른 파일을 서재에 넣고, 여는 동안 원본을 건드리지 않는지 본다.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, SystemTime};

use moon_library::intake::{Intake, add_files};
use moon_library::jobs::JobRunner;
use moon_library::open::{Databases, Direction, Event, OpenError, Opened, Reader};
use moon_library::store::{Cache, Day, Store, StoreError};
use moon_text::chapter::RULES_VERSION;
use rusqlite::Connection;
use tempfile::TempDir;

const TEXT: &str = "제1화 등대\n\n바람이 불었다.\n\n제2화 항구\n\n비가 왔다.\n";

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
        work(&mut self.store.lock().unwrap())
    }

    fn with_cache<T>(
        &self,
        work: impl FnOnce(&mut Cache) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        work(&mut self.cache.lock().unwrap())
    }
}

/// 데이터 폴더와 소설 폴더. 둘을 나눠 소설 폴더에 생긴 파일을 알아챈다.
struct Folders {
    data: TempDir,
    novels: TempDir,
}

impl Folders {
    fn new() -> Self {
        Self {
            data: tempfile::tempdir().unwrap(),
            novels: tempfile::tempdir().unwrap(),
        }
    }

    fn dbs(&self) -> Dbs {
        let today = Day::parse("2026-12-23").unwrap();
        Dbs {
            store: Mutex::new(Store::open(self.data.path(), &today).unwrap()),
            cache: Mutex::new(Cache::open(self.data.path(), RULES_VERSION).unwrap()),
        }
    }

    fn write(&self, name: &str, bytes: impl AsRef<[u8]>) -> PathBuf {
        let path = self.novels.path().join(name);
        fs::write(&path, bytes).unwrap();
        path
    }

    fn sql(&self, sql: &str) {
        let conn = Connection::open(self.data.path().join("library.db")).unwrap();
        conn.execute_batch(sql).unwrap();
    }

    /// 책마다 제목, 경로의 파일 이름(주 경로는 `*`), 숨김.
    fn books(&self) -> Vec<String> {
        let conn = Connection::open(self.data.path().join("library.db")).unwrap();
        let mut statement = conn
            .prepare(
                "SELECT title, path, is_primary, removed_at IS NOT NULL
                 FROM book JOIN book_path ON book_id = book.id ORDER BY book_path.id",
            )
            .unwrap();
        let rows = statement.query_map([], |row| {
            let title: String = row.get(0)?;
            let path: String = row.get(1)?;
            let name = Path::new(&path).file_name().unwrap().to_str().unwrap();
            let primary = if row.get(2)? { "*" } else { "" };
            let hidden = if row.get(3)? { " (숨김)" } else { "" };
            Ok(format!("{title}: {name}{primary}{hidden}"))
        });
        rows.unwrap().collect::<Result<_, _>>().unwrap()
    }
}

fn reasons(intake: &Intake<StoreError>) -> Vec<String> {
    let reason = |error: &OpenError<StoreError>| match error {
        OpenError::File(cause) => format!("{:?}", cause.kind()),
        other => format!("{other:?}"),
    };
    intake.failed.iter().map(reason).collect()
}

#[test]
fn title_and_author_come_from_the_file_name() {
    let folders = Folders::new();
    let dbs = folders.dbs();
    let path = folders.write("[한여울] 달빛 정류장.txt", TEXT);

    add_files(&dbs, &[path]).unwrap();

    let conn = Connection::open(folders.data.path().join("library.db")).unwrap();
    let book: (String, Option<String>, String) = conn
        .query_row("SELECT title, author, title_source FROM book", [], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .unwrap();
    assert_eq!(
        book,
        (
            "달빛 정류장".into(),
            Some("한여울".into()),
            "file_name".into()
        )
    );
}

#[test]
fn only_readable_files_go_in_and_the_rest_are_explained() {
    let folders = Folders::new();
    let dbs = folders.dbs();
    let folder = folders.novels.path().join("폴더.txt");
    fs::create_dir(&folder).unwrap();
    let paths = [
        folders.write("달.txt", TEXT),
        folder,
        folders.write("그림.png", b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01"),
        folders.write("빈 파일.txt", ""),
        folders.novels.path().join("없음.txt"),
        folders.write("별.이야기.TXT", TEXT),
    ];

    let intake = add_files(&dbs, &paths).unwrap();

    assert_eq!((intake.books.len(), intake.added), (2, 2));
    assert_eq!(
        reasons(&intake),
        ["NotText", "NotText", "EmptyFile", "NotFound"]
    );
    assert_eq!(
        folders.books(),
        ["달: 달.txt*", "별.이야기: 별.이야기.TXT*"]
    );
}

#[test]
fn the_same_path_is_one_book_and_comes_back_when_hidden() {
    let folders = Folders::new();
    let dbs = folders.dbs();
    let moon = folders.write("달.txt", TEXT);
    let star = folders.write("별.txt", "별이 떴다.");
    let first = add_files(&dbs, &[&moon]).unwrap();
    folders.sql("UPDATE book SET removed_at = 1, title = '고친 제목', title_source = 'user'");

    let again = add_files(&dbs, &[&moon, &star, &moon]).unwrap();

    assert_eq!(again.books.len(), 2, "겹친 책은 한 번만 센다");
    assert_eq!(again.books[0], first.books[0]);
    assert_eq!(again.added, 2, "숨김을 푼 책도 넣은 책이다");
    assert_eq!(folders.books(), ["고친 제목: 달.txt*", "별: 별.txt*"]);
    let shown = add_files(&dbs, &[&moon, &star]).unwrap();
    assert_eq!(shown.added, 0, "서재에 보이는 책은 이미 있는 책이다");
}

#[test]
fn choosing_an_alternate_path_opens_that_file() {
    let folders = Folders::new();
    let dbs = folders.dbs();
    let old = folders.write("옛 자리.txt", TEXT);
    let new = folders.write("새 자리.txt", TEXT);
    add_files(&dbs, &[&old, &new]).unwrap();
    folders.sql(
        "UPDATE book_path SET book_id = 1, is_primary = 0 WHERE book_id = 2;
         DELETE FROM book WHERE id = 2;",
    );

    let intake = add_files(&dbs, &[&new]).unwrap();

    assert_eq!((intake.books[0].0, intake.added), (1, 0));
    assert_eq!(
        folders.books(),
        ["옛 자리: 옛 자리.txt", "옛 자리: 새 자리.txt*"]
    );
}

#[cfg(windows)]
#[test]
fn windows_spellings_of_a_path_are_one_book() {
    let folders = Folders::new();
    let dbs = folders.dbs();
    let path = folders.write("Moon.txt", TEXT);
    let path = path.to_str().unwrap();

    let spellings = [
        path.to_owned(),
        path.to_uppercase(),
        path.replace('\\', "/"),
    ];
    let intake = add_files(&dbs, &spellings).unwrap();

    assert_eq!((intake.books.len(), intake.added), (1, 1));
}

/// 권한이 없는 파일은 넣고, 여는 쪽이 까닭을 알린다. 권한을 주면 같은 책이 열린다.
#[test]
fn unreadable_file_goes_in_and_opens_after_the_permission_is_fixed() {
    let folders = Folders::new();
    let reader = Arc::new(Reader::new(folders.dbs()));
    let jobs = JobRunner::new().unwrap();
    let path = folders.write("잠긴 달.txt", TEXT);
    deny_reading(&path, true);

    let intake = add_files(&folders.dbs(), &[&path]).unwrap();
    assert_eq!(reasons(&intake), [""; 0]);
    let denied = reader.open(&jobs, intake.books[0], |_| {}).unwrap_err();
    let OpenError::File(cause) = denied else {
        panic!("파일 오류가 아니다: {denied:?}");
    };
    assert_eq!(cause.kind(), std::io::ErrorKind::PermissionDenied);

    deny_reading(&path, false);
    assert!(reader.open(&jobs, intake.books[0], |_| {}).is_ok());
}

#[cfg(unix)]
fn deny_reading(path: &Path, deny: bool) {
    use std::os::unix::fs::PermissionsExt;
    let mode = if deny { 0o000 } else { 0o644 };
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}

#[cfg(windows)]
fn deny_reading(path: &Path, deny: bool) {
    // S-1-1-0은 모든 사용자, RD는 내용 읽기다.
    let rule: &[&str] = if deny {
        &["/deny", "*S-1-1-0:(RD)"]
    } else {
        &["/remove:d", "*S-1-1-0"]
    };
    let done = std::process::Command::new("icacls")
        .arg(path)
        .args(rule)
        .output()
        .unwrap();
    assert!(done.status.success(), "권한을 바꾸지 못했다");
}

/// 폴더 안의 파일마다 바이트와 수정 시각.
fn snapshot(folder: &Path) -> BTreeMap<PathBuf, (Vec<u8>, SystemTime)> {
    let entries = fs::read_dir(folder).unwrap().map(|entry| {
        let path = entry.unwrap().path();
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        (path.clone(), (fs::read(&path).unwrap(), modified))
    });
    entries.collect()
}

#[test]
fn reading_a_book_leaves_the_original_untouched() {
    let folders = Folders::new();
    let path = folders.write("달.txt", TEXT);
    // 방금 쓴 시각과 구별되게 옛 시각으로 둔다.
    let old = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
    let file = fs::File::options().write(true).open(&path).unwrap();
    file.set_modified(old).unwrap();
    drop(file);
    let before = snapshot(folders.novels.path());

    let reader = Arc::new(Reader::new(folders.dbs()));
    let jobs = JobRunner::new().unwrap();
    let intake = add_files(&folders.dbs(), &[&path]).unwrap();
    let (sender, events) = mpsc::channel();
    let opened = reader.open(&jobs, intake.books[0], move |event| {
        let _ = sender.send(event);
    });
    let Ok(Opened::Ready(ready)) = opened else {
        panic!("책이 열리지 않았다");
    };
    let read = reader.segment(ready.session, ready.segment.range.start, Direction::Next);
    assert_eq!(
        read.unwrap().unwrap().paragraphs[1].text,
        "바람이 불었다.",
        "본문을 읽었다"
    );
    loop {
        match events.recv_timeout(Duration::from_secs(30)).unwrap() {
            Event::IndexReady(_) => break,
            Event::JobFailed(error) => panic!("색인에 실패했다: {error:?}"),
            _ => {}
        }
    }
    reader.close(ready.session);

    assert!(
        snapshot(folders.novels.path()) == before,
        "원본이나 그 폴더가 바뀌었다"
    );
}
