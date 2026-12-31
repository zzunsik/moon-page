use std::io;

use moon_library::fonts::FontError;
use moon_library::open::OpenError;
use moon_library::store::StoreError;
use moon_text::search::QueryError;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// 오류 코드. 문구는 웹뷰의 `strings/ko.ts`가 고른다(docs/architecture.md 3.5절).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ErrorCode {
    /// 원본이 없다.
    FileNotFound,
    /// 읽기 권한이 없다.
    FilePermission,
    /// 다른 프로그램이 잠갔다.
    FileLocked,
    /// 0바이트다.
    EmptyFile,
    /// 텍스트가 아니다.
    NotText,
    /// 다시 찾기에서 고른 파일을 서재의 다른 책이 쓰고 있다.
    FileInLibrary,
    /// 폴더 다시 찾기에서 고른 폴더에 묶음의 책이 하나도 없다.
    FolderWithoutBooks,
    /// 읽는 중 원본이 바뀌었다.
    FileChanged,
    /// 그 밖의 읽기 오류.
    Io,
    /// 글꼴을 해석하지 못했다.
    FontInvalid,
    /// 글꼴 파일이 50MB를 넘는다.
    FontTooLarge,
    /// 제목이나 검색어가 상한을 넘었다.
    InputTooLong,
    /// DB 스키마가 앱보다 새것이다.
    DbNewer,
    /// 마이그레이션에 실패해 사본으로 되돌렸다.
    DbMigrationFailed,
    /// 마이그레이션에 실패했고 사본으로 되돌리지도 못했다.
    DbRestoreFailed,
    /// DB가 깨졌거나 내용을 잃었다.
    DbCorrupt,
    /// 색인이 필요한 일을 색인 전에 했다. 화면에 문구를 보이지 않는다.
    IndexPending,
    /// 업데이트를 확인하지 못했다.
    NetworkUnavailable,
    /// 앱 데이터 폴더가 없다.
    DataFolderMissing,
    /// 앱 데이터 폴더를 파일 탐색기로 열지 못했다.
    DataFolderFailed,
    /// 사용자가 취소했다. 화면에 문구를 보이지 않는다.
    Cancelled,
    /// 웹뷰가 잘못된 값을 보냈다(버그).
    InvalidInput,
    /// 예상하지 못한 오류나 작업 패닉.
    Internal,
}

/// 명령이 실패했을 때 웹뷰가 받는 값. 경로, 제목, 본문, 운영체제 오류 문구를 담지 않는다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct AppError {
    pub code: ErrorCode,
    /// 같은 일을 그대로 다시 하면 될 수도 있는지. 웹뷰는 이 값으로 "다시 시도"를 보인다.
    pub retry: bool,
}

impl From<ErrorCode> for AppError {
    fn from(code: ErrorCode) -> Self {
        let retry = matches!(
            code,
            ErrorCode::FilePermission
                | ErrorCode::FileLocked
                | ErrorCode::Io
                | ErrorCode::NetworkUnavailable
                | ErrorCode::DataFolderFailed
        );
        Self { code, retry }
    }
}

impl From<&StoreError> for AppError {
    fn from(error: &StoreError) -> Self {
        let code = match error {
            StoreError::Newer => ErrorCode::DbNewer,
            StoreError::Corrupt => ErrorCode::DbCorrupt,
            StoreError::MigrationFailed(_) => ErrorCode::DbMigrationFailed,
            StoreError::RestoreFailed { .. } => ErrorCode::DbRestoreFailed,
            StoreError::InvalidSetting
            | StoreError::NoSuchBook
            | StoreError::NoSuchWork
            | StoreError::InvalidVolumes
            | StoreError::NoSuchGroup
            | StoreError::FolderGroup
            | StoreError::InvalidMembers
            | StoreError::EmptyTitle => ErrorCode::InvalidInput,
            StoreError::InputTooLong => ErrorCode::InputTooLong,
            StoreError::FileInLibrary => ErrorCode::FileInLibrary,
            // `io`와 `file_*`의 문구는 소설 파일 이야기라 데이터 폴더 오류에는 맞지 않는다.
            StoreError::Sqlite(_) | StoreError::Io(_) => ErrorCode::Internal,
        };
        code.into()
    }
}

impl From<OpenError<AppError>> for AppError {
    fn from(error: OpenError<AppError>) -> Self {
        let code = match error {
            // 화면이 옛 번호나 잘못된 번호를 보냈다.
            OpenError::NoSuchBook
            | OpenError::NoSuchSession
            | OpenError::NotCandidate
            | OpenError::NoSuchPlace
            | OpenError::NoSuchEncoding
            | OpenError::Query(QueryError::Empty) => ErrorCode::InvalidInput,
            OpenError::Query(QueryError::TooLong) => ErrorCode::InputTooLong,
            OpenError::IndexPending => ErrorCode::IndexPending,
            OpenError::EmptyFile => ErrorCode::EmptyFile,
            OpenError::NotText => ErrorCode::NotText,
            OpenError::FileChanged => ErrorCode::FileChanged,
            OpenError::File(cause) => file_error_code(&cause),
            OpenError::Store(error) => return error,
        };
        code.into()
    }
}

impl From<FontError<AppError>> for AppError {
    fn from(error: FontError<AppError>) -> Self {
        let code = match error {
            FontError::TooLarge => ErrorCode::FontTooLarge,
            // `io`와 `file_*`의 문구는 소설 파일 이야기라 글꼴에는 맞지 않는다.
            FontError::Invalid | FontError::Read(_) => ErrorCode::FontInvalid,
            FontError::Save(_) => ErrorCode::Internal,
            FontError::Store(error) => return error,
        };
        code.into()
    }
}

/// 원본을 읽지 못한 까닭.
fn file_error_code(error: &io::Error) -> ErrorCode {
    // ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION
    // https://learn.microsoft.com/en-us/windows/win32/debug/system-error-codes--0-499-
    if cfg!(windows) && matches!(error.raw_os_error(), Some(32 | 33)) {
        return ErrorCode::FileLocked;
    }
    match error.kind() {
        io::ErrorKind::NotFound => ErrorCode::FileNotFound,
        io::ErrorKind::PermissionDenied => ErrorCode::FilePermission,
        _ => ErrorCode::Io,
    }
}

/// 웹뷰에서 난 오류의 종류. 예외 문구에는 본문이 섞일 수 있어 받지 않는다.
#[derive(Debug, Clone, Copy, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum UiErrorCode {
    /// 잡지 못한 예외.
    UnhandledError,
    /// 처리하지 않은 Promise 거절.
    UnhandledRejection,
}

#[cfg(test)]
mod tests {
    use std::io;

    use moon_library::store::StoreError;

    use super::{AppError, ErrorCode};

    #[test]
    fn store_errors_reach_the_webview_as_their_own_codes() {
        let migration = || Box::new(rusqlite_migration::Error::Hook("시험".to_owned()));
        let sqlite = || Box::new(rusqlite::Error::QueryReturnedNoRows);
        for (error, code) in [
            (StoreError::Newer, "db_newer"),
            (StoreError::Corrupt, "db_corrupt"),
            (
                StoreError::MigrationFailed(migration()),
                "db_migration_failed",
            ),
            (
                StoreError::RestoreFailed {
                    migration: migration(),
                    restore: sqlite(),
                },
                "db_restore_failed",
            ),
            (StoreError::InvalidSetting, "invalid_input"),
            (StoreError::NoSuchBook, "invalid_input"),
            (StoreError::NoSuchWork, "invalid_input"),
            (StoreError::InvalidVolumes, "invalid_input"),
            (StoreError::NoSuchGroup, "invalid_input"),
            (StoreError::FolderGroup, "invalid_input"),
            (StoreError::InvalidMembers, "invalid_input"),
            (StoreError::EmptyTitle, "invalid_input"),
            (StoreError::InputTooLong, "input_too_long"),
            (StoreError::FileInLibrary, "file_in_library"),
            (StoreError::Sqlite(sqlite()), "internal"),
            (
                StoreError::Io(io::ErrorKind::PermissionDenied.into()),
                "internal",
            ),
        ] {
            let json = serde_json::to_value(AppError::from(&error)).unwrap();
            let expected = serde_json::json!({ "code": code, "retry": false });
            assert_eq!(json, expected, "{error:?}");
        }
    }

    #[test]
    fn error_is_only_a_code_and_a_retry_flag() {
        for (code, expected) in [
            (
                ErrorCode::FileLocked,
                r#"{"code":"file_locked","retry":true}"#,
            ),
            (
                ErrorCode::FileNotFound,
                r#"{"code":"file_not_found","retry":false}"#,
            ),
            (ErrorCode::Internal, r#"{"code":"internal","retry":false}"#),
        ] {
            let json = serde_json::to_string(&AppError::from(code)).unwrap();
            assert_eq!(json, expected, "웹뷰가 받는 JSON");
        }
    }
}
