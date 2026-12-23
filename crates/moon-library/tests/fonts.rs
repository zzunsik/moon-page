//! 사용자 글꼴을 불러오고, 읽고, 뺀다. 글꼴은 앱에 넣은 마루 부리(SIL OFL 1.1)로 만든다.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use moon_library::fonts::{FontError, MAX_LEN, bytes, import, remove};
use moon_library::open::Databases;
use moon_library::store::{Cache, Day, Font, Settings, Store, StoreError, UserFont};
use serde_json::{Map, Value, json};
use tempfile::TempDir;

struct Dbs(Mutex<Store>);

impl Databases for Dbs {
    type Error = StoreError;

    fn with_store<T>(
        &self,
        work: impl FnOnce(&mut Store) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        work(&mut self.0.lock().unwrap())
    }

    fn with_cache<T>(
        &self,
        _: impl FnOnce(&mut Cache) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        unreachable!("글꼴은 cache.db를 쓰지 않는다")
    }
}

/// 데이터 폴더와, 사용자가 글꼴을 고른 폴더.
struct Folders {
    data: TempDir,
    picked: TempDir,
}

impl Folders {
    fn new() -> Self {
        Self {
            data: tempfile::tempdir().unwrap(),
            picked: tempfile::tempdir().unwrap(),
        }
    }

    /// 앱을 새로 켠 것처럼 저장소를 연다.
    fn dbs(&self) -> Dbs {
        let today = Day::parse("2026-12-23").unwrap();
        Dbs(Mutex::new(Store::open(self.data.path(), &today).unwrap()))
    }

    fn file(&self, name: &str, bytes: &[u8]) -> PathBuf {
        let path = self.picked.path().join(name);
        fs::write(&path, bytes).unwrap();
        path
    }

    fn import(&self, dbs: &Dbs, path: &Path) -> Result<UserFont, FontError<StoreError>> {
        import(dbs, self.data.path(), path)
    }

    /// `fonts/`에 있는 파일 이름.
    fn copies(&self) -> Vec<String> {
        let Ok(files) = fs::read_dir(self.data.path().join("fonts")) else {
            return Vec::new();
        };
        files
            .map(|file| file.unwrap().file_name().into_string().unwrap())
            .collect()
    }
}

fn maru_buri(weight: &str) -> Vec<u8> {
    let path = format!("../../public/fonts/maruburi/MaruBuri-{weight}.otf");
    fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join(path)).unwrap()
}

fn list(dbs: &Dbs) -> Vec<UserFont> {
    dbs.with_store(|store| store.fonts()).unwrap()
}

fn settings(dbs: &Dbs) -> Settings {
    dbs.with_store(|store| store.settings()).unwrap().settings
}

fn set(dbs: &Dbs, change: Value) -> Result<Settings, StoreError> {
    let patch: Map<String, Value> = serde_json::from_value(change).unwrap();
    dbs.with_store(|store| store.update_settings(&patch))
}

#[test]
fn imported_font_outlives_the_original() {
    let folders = Folders::new();
    let regular = maru_buri("Regular");
    let source = folders.file("고른 글꼴.otf", &regular);

    let font = folders.import(&folders.dbs(), &source).unwrap();

    assert_eq!(font.family, "마루 부리OTF 중간");
    assert!(fs::read(&source).unwrap() == regular, "원본을 고쳤다");
    fs::remove_file(&source).unwrap();
    let dbs = folders.dbs();
    assert_eq!(list(&dbs), std::slice::from_ref(&font));
    let copy = bytes(&dbs, folders.data.path(), font.id).unwrap();
    assert!(copy == regular, "복사본이 원본과 다르다");
}

#[test]
fn unusable_files_are_refused_and_change_nothing() {
    let folders = Folders::new();
    let dbs = folders.dbs();
    let font = maru_buri("Regular");
    let mut collection = b"ttcf\0\x01\0\0\0\0\0\x01\0\0\0\x10".to_vec();
    collection.extend(&font);
    let mut scrambled = font.clone();
    scrambled[4..200].fill(0xff);

    for (name, content) in [
        ("빈 파일", &[][..]),
        ("텍스트", "글꼴이 아니다. ".repeat(100).as_bytes()),
        ("머리만 남은 글꼴", &font[..300]),
        ("절반이 잘린 글꼴", &font[..font.len() / 2]),
        ("끝이 조금 잘린 글꼴", &font[..font.len() - 100]),
        ("표 목록이 망가진 글꼴", &scrambled),
        ("글꼴 모음", &collection),
    ] {
        let result = folders.import(&dbs, &folders.file("글꼴.otf", content));
        assert!(
            matches!(result, Err(FontError::Invalid)),
            "{name}: {result:?}"
        );
    }

    assert_eq!(list(&dbs), []);
    assert_eq!(folders.copies(), [""; 0]);
    let good = folders.import(&dbs, &folders.file("글꼴.otf", &font));
    assert!(good.is_ok(), "거절한 뒤에도 불러올 수 있다: {good:?}");
}

#[test]
fn font_over_50_mb_is_refused_and_exactly_50_mb_is_taken() {
    let folders = Folders::new();
    let dbs = folders.dbs();
    let limit = usize::try_from(MAX_LEN).unwrap();
    assert_eq!(limit, 52_428_800);
    // 뒤에 붙은 0은 어느 표에도 들지 않아 해석에 지장이 없다.
    let mut font = maru_buri("Regular");
    font.resize(limit + 1, 0);

    let result = folders.import(&dbs, &folders.file("큰 글꼴.otf", &font));
    assert!(matches!(result, Err(FontError::TooLarge)), "{result:?}");
    assert_eq!(folders.copies(), [""; 0]);

    font.truncate(limit);
    let result = folders.import(&dbs, &folders.file("큰 글꼴.otf", &font));
    assert!(result.is_ok(), "{result:?}");
}

#[test]
fn same_font_is_listed_once_and_a_broken_copy_is_repaired() {
    let folders = Folders::new();
    let dbs = folders.dbs();
    let regular = maru_buri("Regular");
    let source = folders.file("하나.otf", &regular);
    let font = folders.import(&dbs, &source).unwrap();
    let other = folders.file("이름만 다른 것.otf", &regular);
    assert_eq!(folders.import(&dbs, &other).unwrap(), font);
    assert_eq!(list(&dbs).len(), 1);

    let read = || bytes(&dbs, folders.data.path(), font.id);
    let copy = folders.data.path().join("fonts").join(&font.file_name);
    let mut changed = regular.clone();
    changed[300_000] ^= 1;
    fs::write(&copy, changed).unwrap();
    assert!(matches!(read(), Err(FontError::Invalid)), "바뀐 복사본");
    fs::remove_file(&copy).unwrap();
    assert!(matches!(read(), Err(FontError::Read(_))), "없어진 복사본");

    assert_eq!(folders.import(&dbs, &source).unwrap(), font);
    assert!(
        read().unwrap() == regular,
        "다시 불러오면 복사본이 돌아온다"
    );
}

#[test]
fn removed_font_leaves_the_settings_and_never_comes_back_as_another() {
    let folders = Folders::new();
    let dbs = folders.dbs();
    let regular = folders.file("보통.otf", &maru_buri("Regular"));
    let bold = folders.file("굵게.otf", &maru_buri("SemiBold"));
    let font = folders.import(&dbs, &regular).unwrap();
    let chosen = json!({ "typo.font": { "user": font.id.0 }, "typo.size": 22 });
    assert_eq!(set(&dbs, chosen).unwrap().typo_font, Font::User(font.id.0));

    remove(&dbs, folders.data.path(), font.id).unwrap();

    assert_eq!(list(&dbs), []);
    assert_eq!(folders.copies(), [""; 0], "복사본이 남았다");
    assert!(regular.exists(), "원본을 지웠다");
    let gone = bytes(&dbs, folders.data.path(), font.id);
    assert!(matches!(gone, Err(FontError::Invalid)), "{gone:?}");
    remove(&dbs, folders.data.path(), font.id).expect("이미 뺀 글꼴이다");

    folders.import(&dbs, &bold).unwrap();
    let now = settings(&dbs);
    assert_eq!((now.typo_font, now.typo_size), (Font::MaruBuri, 22));
}

#[test]
fn removing_an_unused_font_keeps_the_chosen_one() {
    let folders = Folders::new();
    let dbs = folders.dbs();
    let used = folders.file("보통.otf", &maru_buri("Regular"));
    let used = folders.import(&dbs, &used).unwrap();
    let other = folders.file("굵게.otf", &maru_buri("SemiBold"));
    let other = folders.import(&dbs, &other).unwrap();
    set(&dbs, json!({ "typo.font": { "user": used.id.0 } })).unwrap();

    remove(&dbs, folders.data.path(), other.id).unwrap();

    assert_eq!(settings(&dbs).typo_font, Font::User(used.id.0));
    assert!(bytes(&dbs, folders.data.path(), used.id).is_ok());
}

#[test]
fn only_a_listed_font_can_be_chosen() {
    let folders = Folders::new();
    let dbs = folders.dbs();
    let result = set(&dbs, json!({ "typo.font": { "user": 1 }, "typo.size": 22 }));
    assert!(
        matches!(result, Err(StoreError::InvalidSetting)),
        "{result:?}"
    );
    assert_eq!(settings(&dbs), Settings::default());

    // 목록을 잃은 데이터 폴더에 설정만 남았다.
    let conn = rusqlite::Connection::open(folders.data.path().join("library.db")).unwrap();
    conn.execute_batch(
        r#"INSERT INTO setting VALUES ('typo.font', '{"user":7}'), ('typo.size', '22')"#,
    )
    .unwrap();
    let loaded = dbs.with_store(|store| store.settings()).unwrap();
    assert_eq!(loaded.settings.typo_font, Font::MaruBuri);
    assert_eq!(loaded.settings.typo_size, 22);
    assert_eq!(loaded.invalid_keys, ["typo.font"]);
}

#[test]
fn failed_copy_leaves_no_unfinished_file() {
    let folders = Folders::new();
    let dbs = folders.dbs();
    let source = folders.file("고른 글꼴.otf", &maru_buri("Regular"));
    let font = folders.import(&dbs, &source).unwrap();
    // 복사본이 있을 자리를 폴더로 막으면 이름을 바꾸지 못한다.
    let copy = folders.data.path().join("fonts").join(&font.file_name);
    fs::remove_file(&copy).unwrap();
    fs::create_dir_all(copy.join("막음")).unwrap();

    let result = folders.import(&dbs, &source);

    assert!(matches!(result, Err(FontError::Save(_))), "{result:?}");
    assert_eq!(folders.copies(), [font.file_name], "쓰던 파일이 남았다");
}
