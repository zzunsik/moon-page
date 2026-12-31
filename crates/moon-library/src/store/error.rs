use rusqlite::ErrorCode;

/// 저장소 오류. 문구에 경로, 제목, 본문을 담지 않는다.
///
/// 원인(`source`)에는 경로가 섞일 수 있으므로 그대로 로그에 쓰지 않는다.
#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    /// DB 스키마가 앱보다 새것이다(`db_newer`).
    #[error("더 새 버전의 앱에서 만든 DB다")]
    Newer,
    /// DB가 깨졌거나 내용을 잃었다(`db_corrupt`).
    #[error("DB가 손상되었다")]
    Corrupt,
    /// 마이그레이션에 실패해 이전 상태로 되돌렸다(`db_migration_failed`).
    #[error("마이그레이션에 실패해 이전 상태로 되돌렸다")]
    MigrationFailed(#[source] Box<rusqlite_migration::Error>),
    /// 마이그레이션에 실패했고 되돌리지도 못했다(`db_restore_failed`). 사본은 `backups` 폴더에 남아 있다.
    #[error("마이그레이션에 실패했고 사본으로 되돌리지 못했다")]
    RestoreFailed {
        migration: Box<rusqlite_migration::Error>,
        #[source]
        restore: Box<rusqlite::Error>,
    },
    /// 모르는 설정 키이거나 허용하지 않는 값이다(`invalid_input`).
    #[error("설정 값이 잘못되었다")]
    InvalidSetting,
    /// 화면이 옛 번호나 잘못된 번호를 보냈다(`invalid_input`).
    #[error("서재에 없는 책이다")]
    NoSuchBook,
    /// 화면이 옛 번호나 잘못된 번호를 보냈다(`invalid_input`).
    #[error("서재에 없는 작품이다")]
    NoSuchWork,
    /// 묶을 책이 모자라거나 겹치거나, 순서가 작품의 책과 맞지 않는다(`invalid_input`).
    #[error("작품에 넣을 책이 잘못되었다")]
    InvalidVolumes,
    /// 화면이 옛 번호나 잘못된 번호를 보냈다(`invalid_input`).
    #[error("서재에 없는 묶음이다")]
    NoSuchGroup,
    /// 폴더에서 온 묶음은 이름을 고치거나 책을 넣을 수 없다(`invalid_input`).
    #[error("폴더의 묶음이다")]
    FolderGroup,
    /// 묶음에 넣거나 뺄 책이 없거나 겹친다(`invalid_input`).
    #[error("묶음에 넣거나 뺄 책이 잘못되었다")]
    InvalidMembers,
    /// (`invalid_input`)
    #[error("제목이 비었다")]
    EmptyTitle,
    /// (`input_too_long`)
    #[error("제목이나 작가가 너무 길다")]
    InputTooLong,
    /// 다시 찾기에서 고른 파일을 서재의 다른 책이 쓰고 있다(`file_in_library`).
    #[error("서재에 있는 다른 책의 파일이다")]
    FileInLibrary,
    #[error("DB 작업에 실패했다")]
    Sqlite(#[source] Box<rusqlite::Error>),
    #[error("데이터 폴더 작업에 실패했다")]
    Io(#[from] std::io::Error),
}

impl From<rusqlite::Error> for StoreError {
    fn from(error: rusqlite::Error) -> Self {
        match error.sqlite_error_code() {
            Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => Self::Corrupt,
            _ => Self::Sqlite(Box::new(error)),
        }
    }
}
