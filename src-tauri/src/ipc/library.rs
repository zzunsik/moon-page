use moon_library::{intake, open};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// 서재 화면이 보이는 것.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct LibraryView {
    /// 이어 읽기 카드. 읽은 책이 없으면 `null`이다.
    #[serde(rename = "continue")]
    pub last_read: Option<ContinueCard>,
    /// 부탁한 순서다. 작품은 한 칸이다. 묶음에 든 것도 모두 있다.
    pub items: Vec<LibraryItem>,
    /// 묶음. 이름 순이고 빈 것도 있다. 하나도 없으면 없다.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<ShelfGroup>>", optional)]
    pub groups: Vec<ShelfGroup>,
}

/// 서재에서 책을 나눠 보는 묶음. 든 것은 `LibraryItem`의 `group`이 가리킨다.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct ShelfGroup {
    #[ts(type = "number")]
    pub group: i64,
    pub title: String,
    /// 바로 위 폴더의 묶음. 폴더의 묶음에만 있을 수 있다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub parent: Option<i64>,
    /// 폴더를 추가해 생긴 묶음이면 `true`다. 직접 만든 묶음이면 없다.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub folder: bool,
}

/// 마지막으로 읽은 책.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct ContinueCard {
    pub item: LibraryItem,
    /// 읽던 장의 제목. 장 색인이 없으면 `null`이다.
    pub chapter: Option<String>,
}

/// 서재의 한 칸. 책 하나이거나, 작품에서 이어 읽을 책이다.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct LibraryItem {
    #[ts(type = "number")]
    pub book: i64,
    pub title: String,
    pub author: Option<String>,
    /// 다 읽은 적이 있으면 1이다. 아니면 파일 크기에 견준 읽던 위치고 1보다 작다. 읽은 적이 없거나 크기를
    /// 모르면 `null`이다.
    pub progress: Option<f64>,
    /// 유닉스 밀리초. 읽은 적이 없으면 `null`이다.
    #[ts(type = "number | null")]
    pub last_opened_at: Option<i64>,
    /// 파일이 하나도 없다. "파일 다시 찾기"를 보인다.
    pub missing: bool,
    /// 작품일 때만 있다. 다른 값은 이어 읽을 책의 것이다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub work: Option<WorkItem>,
    /// 다른 책을 모두 빼서 이 책만 보이는 작품. 보통 책으로 보이고 `work`가 없다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub hidden_work: Option<HiddenWork>,
    /// 든 묶음의 번호. 묶음에 들었을 때만 있다. 작품이면 작품이 든 묶음이고, 작품의 파일에는 없다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub group: Option<i64>,
    /// 파일이 있는 폴더의 묶음. 그 묶음에 들어 있지 않을 때만 있다. 묶음에서 뺀 책을 되돌릴 곳이다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub folder_group: Option<i64>,
}

/// 보이는 책이 한 권뿐이라 칸으로 보이지 않는 작품.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct HiddenWork {
    pub title: String,
    /// 서재에서 뺐지만 자리를 지키는 책의 수.
    pub removed: usize,
}

/// 서재에 한 칸으로 보이는 작품.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct WorkItem {
    #[ts(type = "number")]
    pub work: i64,
    pub title: String,
    /// 이어 읽을 책이 몇 번째인지. 1부터 센다.
    pub position: usize,
    /// 마지막 책을 다 읽은 적이 있으면 1이다. 아니면 작품 전체에서 읽던 위치고 1보다 작다. 읽은 적이 없거나
    /// 책의 크기를 하나라도 모르면 `null`이다.
    pub progress: Option<f64>,
    /// 서재에 보이는 책. 차례대로고 두 권 이상이다.
    pub volumes: Vec<Volume>,
    /// 서재에서 뺐지만 자리를 지키는 책의 수.
    pub removed: usize,
}

/// 작품에 든 책 하나.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct Volume {
    /// `work`가 없다.
    pub item: LibraryItem,
    /// 확장자를 뺀 파일 이름.
    pub file_name: String,
    /// 파일 크기(바이트). 모르면 `null`이다.
    #[ts(type = "number | null")]
    pub size: Option<u64>,
}

/// 폴더를 어디까지 훑었는지. 파일 100개마다 온다.
#[derive(Debug, Clone, Copy, Default, Serialize, TS)]
#[ts(export)]
pub struct FolderProgress {
    /// 본 파일의 수. TXT가 아닌 것도 센다.
    pub scanned: usize,
    /// 새로 넣은 책의 수.
    pub added: usize,
    /// 이미 있거나 읽을 수 없어 넣지 않은 수.
    pub skipped: usize,
}

/// 폴더를 추가한 결과.
#[derive(Debug, Clone, Copy, Serialize, TS)]
#[ts(export)]
pub struct FolderResult {
    /// 새로 넣은 책의 수. 서재에서 뺐다가 다시 넣은 책도 센다.
    pub added: usize,
    /// 이미 서재에 있던 책의 수.
    pub skipped_existing: usize,
    /// 비었거나 읽을 수 없어 건너뛴 파일과 폴더의 수.
    pub skipped_unreadable: usize,
    /// 다 넣지 못하게 한 상한. 둘 다면 `count`다.
    pub limit_reached: Option<FolderLimit>,
    /// 도중에 취소했다. 그때까지 넣은 책은 서재에 남는다.
    pub cancelled: bool,
}

/// 폴더 추가의 상한(docs/architecture.md 12.6절).
#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum FolderLimit {
    /// 8단계보다 깊은 폴더를 건너뛰었다.
    Depth,
    /// 새 책 10,000권에서 멈췄다.
    Count,
}

/// 등록한 폴더를 살펴본 결과.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct FolderCheck {
    /// 새 자리를 알아낸 폴더. 위 폴더와 아래 폴더가 함께 바뀌었으면 맨 위의 것만 있다.
    pub moved: Vec<MovedFolder>,
    /// 제자리에 없는 폴더의 묶음. `moved`의 것도 있다. 드라이브가 빠졌거나 연결이 끊긴 것은 없다.
    #[ts(type = "number[]")]
    pub lost: Vec<i64>,
}

/// 이름이 바뀌거나 옮겨진 폴더.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct MovedFolder {
    /// 이 변경의 번호. 답할 때 돌려준다. 폴더가 또 바뀌면 다른 번호다.
    pub change: usize,
    #[ts(type = "number")]
    pub group: i64,
    /// 서재에 보이는 이름.
    pub title: String,
    /// 새 폴더의 이름.
    pub name: String,
    /// 옮겨진 곳의 위 폴더의 이름. 이름만 바뀌었으면 없다.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub into: Option<String>,
    /// 고른 폴더의 크기나 수정 시각이 전과 달라 파일 이름으로만 이은 책의 수.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub loose: Option<LooseBooks>,
    /// 새 폴더가 이미 서재에 있어 두 묶음이 하나가 되면 `true`다. 아니면 없다.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub joined: bool,
}

/// 파일 이름으로만 이은 책의 수.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct LooseBooks {
    pub linked: usize,
    pub total: usize,
}

/// 바뀐 폴더 하나에 고른 답.
#[derive(Debug, Deserialize, TS)]
#[ts(export)]
pub struct FolderAnswer {
    pub change: usize,
    /// `true`면 서재의 이름과 자리를 그대로 두고, `false`면 새 폴더를 따른다.
    pub keep: bool,
}

impl MovedFolder {
    pub fn new(change: usize, moved: &intake::MovedFolder) -> Self {
        Self {
            change,
            group: moved.group.0,
            title: moved.title.expose().clone(),
            name: moved.name.expose().clone(),
            into: moved.into.as_ref().map(|into| into.expose().clone()),
            joined: moved.joined,
            loose: moved.loose.map(|loose| LooseBooks {
                linked: loose.linked,
                total: loose.total,
            }),
        }
    }
}

impl From<intake::FolderProgress> for FolderProgress {
    fn from(progress: intake::FolderProgress) -> Self {
        Self {
            scanned: progress.scanned,
            added: progress.added,
            skipped: progress.skipped,
        }
    }
}

impl From<intake::FolderIntake> for FolderResult {
    fn from(intake: intake::FolderIntake) -> Self {
        Self {
            added: intake.added,
            skipped_existing: intake.existing,
            skipped_unreadable: intake.unreadable,
            limit_reached: intake.limit.map(|limit| match limit {
                intake::FolderLimit::Depth => FolderLimit::Depth,
                intake::FolderLimit::Count => FolderLimit::Count,
            }),
            cancelled: intake.cancelled,
        }
    }
}

impl From<open::LibraryView> for LibraryView {
    fn from(view: open::LibraryView) -> Self {
        Self {
            last_read: view.last_read.map(|card| ContinueCard {
                item: card.item.into(),
                chapter: card.chapter.map(|chapter| chapter.expose().clone()),
            }),
            items: view.items.into_iter().map(Into::into).collect(),
            groups: view.groups.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<open::ShelfGroup> for ShelfGroup {
    fn from(group: open::ShelfGroup) -> Self {
        Self {
            group: group.group.0,
            title: group.title.expose().clone(),
            parent: group.parent.map(|parent| parent.0),
            folder: group.folder,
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
            work: item.work.map(Into::into),
            hidden_work: item.hidden_work.map(Into::into),
            group: item.group.map(|group| group.0),
            folder_group: item.folder_group.map(|group| group.0),
        }
    }
}

impl From<open::HiddenWork> for HiddenWork {
    fn from(work: open::HiddenWork) -> Self {
        Self {
            title: work.title.expose().clone(),
            removed: work.removed,
        }
    }
}

impl From<open::WorkItem> for WorkItem {
    fn from(work: open::WorkItem) -> Self {
        Self {
            work: work.work.0,
            title: work.title.expose().clone(),
            position: work.position,
            progress: work.progress,
            volumes: work.volumes.into_iter().map(Into::into).collect(),
            removed: work.removed,
        }
    }
}

impl From<open::Volume> for Volume {
    fn from(volume: open::Volume) -> Self {
        Self {
            item: volume.item.into(),
            file_name: volume.file_name.expose().clone(),
            size: volume.size,
        }
    }
}
