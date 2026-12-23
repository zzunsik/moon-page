use moon_library::store::UserFont;
use serde::Serialize;
use ts_rs::TS;

/// 불러온 글꼴 하나.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct FontInfo {
    #[ts(type = "number")]
    pub id: i64,
    /// 화면에 보일 이름. 글꼴 파일에 적힌 것이다.
    pub family: String,
    /// 데이터 폴더에 있는 복사본의 이름. 내용의 해시다.
    pub file_name: String,
}

impl From<UserFont> for FontInfo {
    fn from(font: UserFont) -> Self {
        Self {
            id: font.id.0,
            family: font.family,
            file_name: font.file_name,
        }
    }
}
