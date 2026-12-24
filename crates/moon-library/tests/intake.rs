//! 고른 파일을 서재에 넣고, 여는 동안 원본을 건드리지 않는지 본다.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, SystemTime};

use moon_library::intake::{
    FolderIntake, FolderLimit, FolderProgress, Intake, add_files, add_folder,
};
use moon_library::jobs::JobRunner;
use moon_library::open::{Databases, Direction, Event, OpenError, Opened, Reader};
use moon_library::store::{BookId, Cache, Day, Store, StoreError};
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

/// 막힌 시험이 끝없이 기다리지 않게 하는 시간. 통과할 때는 이만큼 기다리지 않는다.
const STUCK: Duration = Duration::from_secs(30);

impl Folders {
    /// 소설 폴더 아래에 폴더를 만들며 파일을 쓴다.
    fn write_deep(&self, name: &str, bytes: impl AsRef<[u8]>) -> PathBuf {
        fs::create_dir_all(self.novels.path().join(name).parent().unwrap()).unwrap();
        self.write(name, bytes)
    }

    /// 소설 폴더를 끝까지 넣는다.
    fn add_all(&self) -> FolderIntake {
        self.add_watching(|_| {})
    }

    fn add_watching(
        &self,
        on_progress: impl FnMut(FolderProgress) + Send + 'static,
    ) -> FolderIntake {
        let (dbs, novels) = (self.dbs(), self.novels.path().to_owned());
        let jobs = JobRunner::new().unwrap();
        let group = jobs.group();
        let added = group.spawn(move |cancel| add_folder(&dbs, &novels, cancel, on_progress));
        added.join().unwrap().unwrap()
    }

    fn count_books(&self) -> usize {
        let conn = Connection::open(self.data.path().join("library.db")).unwrap();
        conn.query_row("SELECT count(*) FROM book", [], |row| row.get(0))
            .unwrap()
    }
}

/// 책을 열고 전체 해시와 색인이 끝나기를 기다린 뒤 닫는다. 세션의 책을 돌려준다.
fn open_and_identify<D>(reader: &Arc<Reader<D>>, jobs: &JobRunner, book: BookId) -> BookId
where
    D: Databases<Error = StoreError> + Send + Sync + 'static,
{
    let (sender, events) = mpsc::channel();
    let opened = reader.open(jobs, book, move |event| {
        let _ = sender.send(event);
    });
    let Ok(Opened::Ready(ready)) = opened else {
        panic!("책이 열리지 않았다");
    };
    while !matches!(events.recv_timeout(STUCK).unwrap(), Event::IndexReady(_)) {}
    let book = reader.book(ready.session).unwrap();
    reader.close(ready.session);
    book
}

#[test]
fn folder_adds_only_new_txt_files_and_counts_the_rest() {
    let folders = Folders::new();
    let known = folders.write("달.txt", TEXT);
    let hidden = folders.write("별.txt", TEXT);
    add_files(&folders.dbs(), &[&known, &hidden]).unwrap();
    folders.sql("UPDATE book SET removed_at = 1 WHERE title = '별'");
    folders.write_deep("바다/[한여울] 등대.TXT", TEXT);
    folders.write("표지.png", "그림");
    folders.write("이름만.txt.bak", TEXT);
    folders.write("txt", TEXT);

    let first = folders.add_all();

    let expected = FolderIntake {
        added: 2,
        existing: 1,
        ..FolderIntake::default()
    };
    assert_eq!(first, expected, "뺐던 책이 돌아온 것도 넣은 책이다");
    assert_eq!(
        folders.books(),
        ["달: 달.txt*", "별: 별.txt*", "등대: [한여울] 등대.TXT*"]
    );
    let again = FolderIntake {
        existing: 3,
        ..FolderIntake::default()
    };
    assert_eq!(folders.add_all(), again);
}

/// 사용자가 그 파일을 고른 것이 아니라서 여는 파일을 바꾸지 않는다.
#[test]
fn folder_keeps_the_primary_path_and_counts_a_book_once() {
    let folders = Folders::new();
    let new = folders.write("가 새 자리.txt", TEXT);
    let old = folders.write("나 옛 자리.txt", TEXT);
    add_files(&folders.dbs(), &[&new, &old]).unwrap();
    folders.sql(
        "UPDATE book_path SET book_id = 1, is_primary = 0 WHERE book_id = 2;
         DELETE FROM book WHERE id = 2;",
    );
    let books = ["가 새 자리: 가 새 자리.txt*", "가 새 자리: 나 옛 자리.txt"];
    assert_eq!(folders.books(), books);

    assert_eq!(folders.add_all().existing, 1, "경로가 둘이어도 한 권이다");
    assert_eq!(folders.books(), books);

    folders.sql("UPDATE book SET removed_at = 1");
    let back = folders.add_all();
    assert_eq!((back.added, back.existing), (1, 0));
    assert_eq!(folders.books(), books);
}

#[test]
fn files_deeper_than_eight_levels_stay_out() {
    let folders = Folders::new();
    let seven = "단계/".repeat(7);
    folders.write_deep(&format!("{seven}여덟.txt"), TEXT);
    assert_eq!(folders.add_all().limit, None, "8단계까지는 상한이 아니다");

    folders.write_deep(&format!("{seven}단계/아홉.txt"), TEXT);
    folders.write("하나.txt", TEXT);
    let expected = FolderIntake {
        added: 1,
        existing: 1,
        limit: Some(FolderLimit::Depth),
        ..FolderIntake::default()
    };
    assert_eq!(folders.add_all(), expected);
    assert_eq!(folders.books(), ["여덟: 여덟.txt*", "하나: 하나.txt*"]);
}

#[test]
fn ten_thousand_new_books_go_in_at_a_time() {
    let folders = Folders::new();
    for number in 1..=10_001 {
        folders.write(&format!("{number:05}.txt"), "달");
    }
    // 개수 상한이 깊이 상한보다 먼저다.
    folders.write_deep(&format!("{}깊음.txt", "단계/".repeat(8)), "달");

    let first = folders.add_all();
    assert_eq!(
        (first.added, first.limit),
        (10_000, Some(FolderLimit::Count))
    );
    assert_eq!(folders.count_books(), 10_000);
    let books = folders.books();
    assert_eq!(
        books.last().unwrap(),
        "10000: 10000.txt*",
        "이름 차례로 넣는다"
    );

    let second = folders.add_all();
    let expected = FolderIntake {
        added: 1,
        existing: 10_000,
        limit: Some(FolderLimit::Depth),
        ..FolderIntake::default()
    };
    assert_eq!(second, expected, "이미 있는 책은 상한에 들지 않는다");
}

/// 상한을 채운 뒤에 본 책이 모두 이미 있는 책이면 빠뜨린 것이 없다.
#[test]
fn exactly_ten_thousand_new_books_are_not_cut() {
    let folders = Folders::new();
    let known = folders.write("하위.txt", "달");
    add_files(&folders.dbs(), &[&known]).unwrap();
    for number in 1..=10_000 {
        folders.write(&format!("{number:05}.txt"), "달");
    }

    let expected = FolderIntake {
        added: 10_000,
        existing: 1,
        ..FolderIntake::default()
    };
    assert_eq!(folders.add_all(), expected);
}

#[test]
fn links_are_not_followed() {
    let folders = Folders::new();
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("바깥.txt"), TEXT).unwrap();
    folders.write_deep("안/달.txt", TEXT);
    link_folder(
        folders.novels.path(),
        &folders.novels.path().join("안/고리"),
    );
    link_folder(outside.path(), &folders.novels.path().join("바깥"));
    #[cfg(unix)]
    std::os::unix::fs::symlink(
        outside.path().join("바깥.txt"),
        folders.novels.path().join("파일 링크.txt"),
    )
    .unwrap();

    let expected = FolderIntake {
        added: 1,
        ..FolderIntake::default()
    };
    assert_eq!(folders.add_all(), expected);
    assert_eq!(folders.books(), ["달: 달.txt*"]);
}

#[cfg(unix)]
fn link_folder(target: &Path, link: &Path) {
    std::os::unix::fs::symlink(target, link).unwrap();
}

/// 정션은 심볼릭 링크와 달리 권한 없이 만든다.
#[cfg(windows)]
fn link_folder(target: &Path, link: &Path) {
    let link = link.to_str().unwrap().replace('/', "\\");
    let done = std::process::Command::new("cmd")
        .args(["/c", "mklink", "/J", &link])
        .arg(target)
        .output()
        .unwrap();
    assert!(done.status.success(), "정션을 만들지 못했다");
    let tag = fs::read_link(&link).unwrap();
    assert!(tag.is_absolute(), "정션이 아니다");
}

#[test]
fn hidden_entries_are_passed_over_without_counting() {
    let folders = Folders::new();
    folders.write("달.txt", TEXT);
    folders.write_deep("$RECYCLE.BIN/S-1/$RABC123.txt", TEXT);
    folders.write_deep("바다/system volume information/기록.txt", TEXT);
    let chosen = folders.novels.path().file_name().unwrap().to_str().unwrap();
    assert!(chosen.starts_with('.'), "고른 폴더 자신은 숨김이어야 한다");

    let expected = FolderIntake {
        added: 1,
        ..FolderIntake::default()
    };
    assert_eq!(folders.add_all(), expected);
    assert_eq!(folders.books(), ["달: 달.txt*"]);
}

#[cfg(not(windows))]
#[test]
fn dot_names_are_passed_over_without_counting() {
    let folders = Folders::new();
    folders.write("달.txt", TEXT);
    folders.write(".숨김.txt", TEXT);
    folders.write(".빈 파일.txt", "");
    folders.write_deep(".숨은 폴더/속.txt", TEXT);
    folders.write_deep(&format!(".숨은 폴더/{}깊음.txt", "단계/".repeat(8)), TEXT);

    let expected = FolderIntake {
        added: 1,
        ..FolderIntake::default()
    };
    assert_eq!(folders.add_all(), expected);
    assert_eq!(folders.books(), ["달: 달.txt*"]);
}

/// Windows에서 점은 숨김 표시가 아니다. 탐색기에도 보인다.
#[cfg(windows)]
#[test]
fn dot_names_are_ordinary_on_windows() {
    let folders = Folders::new();
    folders.write("달.txt", TEXT);
    folders.write(".별.txt", TEXT);
    folders.write_deep(".모음/등대.txt", TEXT);

    let expected = FolderIntake {
        added: 3,
        ..FolderIntake::default()
    };
    assert_eq!(folders.add_all(), expected);
    assert_eq!(
        folders.books(),
        [".별: .별.txt*", "달: 달.txt*", "등대: 등대.txt*"]
    );
}

/// 시스템 속성만 있는 폴더에는 들어간다. 아이콘을 바꾼 보통 폴더에도 붙는다.
#[cfg(windows)]
#[test]
fn entries_with_the_hidden_attribute_are_passed_over() {
    let folders = Folders::new();
    let hidden_file = folders.write("숨김.txt", TEXT);
    let inside = folders.write_deep("숨은 폴더/속.txt", TEXT);
    let system = folders.write_deep("아이콘/별.txt", TEXT);
    mark(&hidden_file, "+h", 0x2);
    mark(inside.parent().unwrap(), "+h", 0x2);
    mark(system.parent().unwrap(), "+s", 0x4);
    mark(folders.novels.path(), "+h", 0x2);

    let expected = FolderIntake {
        added: 1,
        ..FolderIntake::default()
    };
    assert_eq!(folders.add_all(), expected);
    assert_eq!(folders.books(), ["별: 별.txt*"]);
}

/// `attrib`으로 속성을 붙이고 `bit`이 켜졌는지 본다.
#[cfg(windows)]
fn mark(path: &Path, attribute: &str, bit: u32) {
    use std::os::windows::fs::MetadataExt;
    let path = PathBuf::from(path.to_str().unwrap().replace('/', "\\"));
    let done = std::process::Command::new("attrib")
        .arg(attribute)
        .arg(&path)
        .output()
        .unwrap();
    assert!(done.status.success(), "속성을 붙이지 못했다");
    let attributes = fs::metadata(&path).unwrap().file_attributes();
    assert_ne!(attributes & bit, 0, "속성이 붙지 않았다");
}

#[test]
fn unreadable_and_vanished_entries_are_skipped_and_counted() {
    let folders = Folders::new();
    for number in 1..=100 {
        folders.write(&format!("{number:03}.txt"), TEXT);
    }
    let vanishing = folders.write("101 사라짐.txt", TEXT);
    folders.write("102 빈 파일.txt", "");
    folders.write_deep("닫힌 폴더/달.txt", TEXT);
    folders.write_deep("열린 폴더/별.txt", TEXT);
    let closed = close_folder(&folders.novels.path().join("닫힌 폴더"));

    let mut reported = false;
    let intake = folders.add_watching(move |_| {
        if !std::mem::replace(&mut reported, true) {
            fs::remove_file(&vanishing).unwrap();
        }
    });
    drop(closed);

    let expected = FolderIntake {
        added: 101,
        unreadable: 3,
        ..FolderIntake::default()
    };
    assert_eq!(intake, expected);
    assert_eq!(folders.books().last().unwrap(), "별: 별.txt*");
}

/// 버릴 때까지 폴더의 목록을 읽지 못하게 한다.
#[cfg(unix)]
fn close_folder(folder: &Path) -> impl Drop + use<> {
    use std::os::unix::fs::PermissionsExt;
    struct Closed(PathBuf);
    impl Drop for Closed {
        fn drop(&mut self) {
            fs::set_permissions(&self.0, fs::Permissions::from_mode(0o755)).unwrap();
        }
    }
    fs::set_permissions(folder, fs::Permissions::from_mode(0o000)).unwrap();
    Closed(folder.to_owned())
}

/// 권한으로 막으면 백업 권한이 켜진 CI의 셸에서는 목록이 읽힌다. 혼자 쓰도록 열어 막는다.
#[cfg(windows)]
fn close_folder(folder: &Path) -> fs::File {
    use std::os::windows::fs::OpenOptionsExt;
    // 폴더를 열려면 있어야 한다.
    // https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-createfilew
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    fs::File::options()
        .read(true)
        .share_mode(0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(folder)
        .unwrap()
}

#[test]
fn missing_folder_is_counted_as_unreadable() {
    let folders = Folders::new();
    fs::remove_dir(folders.novels.path()).unwrap();

    let expected = FolderIntake {
        unreadable: 1,
        ..FolderIntake::default()
    };
    assert_eq!(folders.add_all(), expected);
}

#[test]
fn progress_comes_every_hundred_files() {
    let folders = Folders::new();
    let known = folders.write("001.txt", TEXT);
    add_files(&folders.dbs(), &[&known]).unwrap();
    folders.write("002.txt", "");
    for number in 3..=250 {
        let extension = if number % 2 == 0 { "txt" } else { "png" };
        folders.write(&format!("{number:03}.{extension}"), TEXT);
    }
    let (sender, reported) = mpsc::channel();

    folders.add_watching(move |progress| sender.send(progress).unwrap());

    let progress = |scanned, added| FolderProgress {
        scanned,
        added,
        skipped: 2,
    };
    assert_eq!(
        reported.iter().collect::<Vec<_>>(),
        [progress(100, 49), progress(200, 99)]
    );
}

#[test]
fn cancelled_folder_keeps_what_was_added() {
    let folders = Folders::new();
    for number in 1..=300 {
        folders.write(&format!("{number:03}.txt"), TEXT);
    }
    let (dbs, novels) = (folders.dbs(), folders.novels.path().to_owned());
    let jobs = JobRunner::new().unwrap();
    let (sender, group) = mpsc::channel();
    let running = jobs.group();
    let added = running.spawn(move |cancel| {
        add_folder(&dbs, &novels, cancel, |_| {
            // 묶음을 버리면 취소된다.
            drop(group.recv_timeout(STUCK).unwrap());
        })
    });
    sender.send(running).unwrap();

    let expected = FolderIntake {
        added: 100,
        cancelled: true,
        ..FolderIntake::default()
    };
    assert_eq!(added.join().unwrap().unwrap(), expected);
    assert_eq!(folders.count_books(), 100);
}

/// 12.2 A. 처음 열 때 앞부분이 같은 책을 찾고, 전체 해시로 같은 파일인지 확인한다.
#[test]
fn copy_from_a_folder_joins_the_known_book_when_opened() {
    let folders = Folders::new();
    let reader = Arc::new(Reader::new(folders.dbs()));
    let jobs = JobRunner::new().unwrap();
    let original = folders.write("달.txt", TEXT);
    let book = add_files(&folders.dbs(), &[&original]).unwrap().books[0];
    assert_eq!(open_and_identify(&reader, &jobs, book), book);
    folders.sql("UPDATE book SET title = '고친 제목', title_source = 'user'");
    folders.write_deep("사본/별.txt", TEXT);

    assert_eq!(folders.add_all().added, 1, "넣을 때는 해시하지 않는다");
    assert_eq!(folders.books(), ["고친 제목: 달.txt*", "별: 별.txt*"]);

    assert_eq!(open_and_identify(&reader, &jobs, BookId(2)), book);
    assert_eq!(folders.books(), ["고친 제목: 달.txt", "고친 제목: 별.txt*"]);
    let again = folders.add_all();
    assert_eq!((again.added, again.existing), (0, 1));
}

/// 앱처럼 여는 흐름과 폴더 추가가 연결 하나를 나눠 쓴다.
#[derive(Clone)]
struct Shared(Arc<Dbs>);

impl Databases for Shared {
    type Error = StoreError;

    fn with_store<T>(
        &self,
        work: impl FnOnce(&mut Store) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        self.0.with_store(work)
    }

    fn with_cache<T>(
        &self,
        work: impl FnOnce(&mut Cache) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        self.0.with_cache(work)
    }
}

/// 폴더를 훑는 일이 저장소나 작업 스레드를 모두 붙잡고 있으면 읽기가 먼저 끝나지 못한다(NF-PERF-14).
/// 앱처럼 실행기 하나를 함께 쓴다.
#[test]
fn reading_goes_on_while_a_folder_is_added() {
    let folders = Folders::new();
    let dbs = Shared(Arc::new(folders.dbs()));
    let reader = Arc::new(Reader::new(dbs.clone()));
    let jobs = Arc::new(JobRunner::new().unwrap());
    // 내용이 달라야 열 때마다 색인을 새로 만든다.
    let paths = [1, 2, 3, 4].map(|number| {
        let text = format!("{TEXT}{number}");
        folders.write(&format!("{number:03}.txt"), text)
    });
    let books = add_files(&folders.dbs(), &paths).unwrap().books;
    let Ok(Opened::Ready(ready)) = reader.open(&jobs, books[0], |_| {}) else {
        panic!("책이 열리지 않았다");
    };
    for number in 5..=300 {
        folders.write(&format!("{number:03}.txt"), "별");
    }

    // 100개마다 멈춰 세우고, 읽기가 끝나야 보내 준다.
    let (stopped, stops) = mpsc::channel();
    let (go, wait) = mpsc::channel::<()>();
    let novels = folders.novels.path().to_owned();
    let group = jobs.group();
    let adding = group.spawn(move |cancel| {
        add_folder(&dbs, &novels, cancel, |progress| {
            stopped.send(progress.scanned).unwrap();
            // 시험이 실패하면 `go`가 버려져 풀린다.
            wait.recv().expect("읽기가 끝나지 않았다");
        })
    });
    for (scanned, &book) in [100, 200, 300].into_iter().zip(&books[1..]) {
        assert_eq!(stops.recv_timeout(STUCK), Ok(scanned));
        let (reader, jobs) = (Arc::clone(&reader), Arc::clone(&jobs));
        let (done, read) = mpsc::channel();
        let (session, start) = (ready.session, ready.segment.range.start);
        std::thread::spawn(move || {
            let segment = reader.segment(session, start, Direction::Next).unwrap();
            let opened = open_and_identify(&reader, &jobs, book);
            let _ = done.send((segment.unwrap().paragraphs[1].text.clone(), opened));
        });
        assert_eq!(
            read.recv_timeout(STUCK),
            Ok(("바람이 불었다.".to_owned(), book)),
            "폴더를 훑는 동안 읽기가 기다렸다"
        );
        go.send(()).unwrap();
    }
    assert_eq!(adding.join().unwrap().unwrap().added, 296);
}

/// 폴더와 파일마다 내용과 수정 시각. 하위 폴더까지 본다.
fn tree(folder: &Path) -> BTreeMap<PathBuf, (Option<Vec<u8>>, SystemTime)> {
    let mut found = BTreeMap::new();
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        let metadata = fs::metadata(&path).unwrap();
        let bytes = metadata.is_file().then(|| fs::read(&path).unwrap());
        if bytes.is_none() {
            found.extend(tree(&path));
        }
        found.insert(path, (bytes, metadata.modified().unwrap()));
    }
    found
}

#[test]
fn adding_a_folder_leaves_it_untouched() {
    let folders = Folders::new();
    folders.write("달.txt", TEXT);
    folders.write("빈 파일.txt", "");
    folders.write_deep("바다/등대.txt", TEXT);
    let before = tree(folders.novels.path());
    assert_eq!(before.len(), 4);

    assert_eq!(folders.add_all().added, 2);

    assert!(
        tree(folders.novels.path()) == before,
        "원본이나 그 폴더가 바뀌었다"
    );
}
