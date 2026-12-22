//! 저장소 의존성이 함께 도는지 본다: 번들 SQLite, 마이그레이션, 백업(docs/architecture.md 6장).
//! 시험용 표만 쓴다. 앱 스키마는 저장소 이슈(#26)가 만든다.

use rusqlite::{Connection, backup::Progress};
use rusqlite_migration::{M, Migrations};

#[test]
fn migrated_database_survives_backup() {
    let dir = tempfile::tempdir().expect("임시 폴더를 만들지 못했다");
    let backup_path = dir.path().join("backup.db");

    let mut source = Connection::open(dir.path().join("source.db")).expect("DB를 열지 못했다");
    Migrations::new(vec![
        M::up("CREATE TABLE sample (word TEXT NOT NULL);"),
        M::up("INSERT INTO sample (word) VALUES ('달빛');"),
    ])
    .to_latest(&mut source)
    .expect("마이그레이션이 실패했다");
    source
        .backup("main", &backup_path, None::<fn(Progress)>)
        .expect("백업이 실패했다");

    let copy = Connection::open(&backup_path).expect("백업 DB를 열지 못했다");
    let word: String = copy
        .query_row("SELECT word FROM sample", [], |row| row.get(0))
        .expect("백업 DB에서 읽지 못했다");
    let version: i64 = copy
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .expect("스키마 버전을 읽지 못했다");
    assert_eq!(word, "달빛", "백업에 원본 데이터가 없다");
    assert_eq!(version, 2, "백업의 스키마 버전이 원본과 다르다");
}
