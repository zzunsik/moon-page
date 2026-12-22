use moon_library::open;
use serde::Serialize;
use ts_rs::TS;

/// 서재 화면이 보이는 것.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct LibraryView {
    /// 이어 읽기 카드. 읽은 책이 없으면 `null`이다.
    #[serde(rename = "continue")]
    pub last_read: Option<ContinueCard>,
    /// 부탁한 순서의 책.
    pub items: Vec<LibraryItem>,
}

/// 마지막으로 읽은 책.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct ContinueCard {
    pub item: LibraryItem,
    /// 읽던 장의 제목. 장 색인이 없으면 `null`이다.
    pub chapter: Option<String>,
}

/// 서재의 책 하나.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct LibraryItem {
    #[ts(type = "number")]
    pub book: i64,
    pub title: String,
    pub author: Option<String>,
    /// 파일 크기에 견준 읽던 위치. 0~1이다. 읽은 적이 없거나 크기를 모르면 `null`이다.
    pub progress: Option<f64>,
    /// 유닉스 밀리초. 읽은 적이 없으면 `null`이다.
    #[ts(type = "number | null")]
    pub last_opened_at: Option<i64>,
    /// 파일이 하나도 없다. "파일 다시 찾기"를 보인다.
    pub missing: bool,
}

impl From<open::LibraryView> for LibraryView {
    fn from(view: open::LibraryView) -> Self {
        Self {
            last_read: view.last_read.map(|card| ContinueCard {
                item: card.item.into(),
                chapter: card.chapter.map(|chapter| chapter.expose().clone()),
            }),
            items: view.items.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<open::LibraryItem> for LibraryItem {
    fn from(item: open::LibraryItem) -> Self {
        Self {
            book: item.book.0,
            title: item.title.expose().clone(),
            author: item.author.map(|author| author.expose().clone()),
            progress: item.progress,
            last_opened_at: item.last_opened_at,
            missing: item.missing,
        }
    }
}
