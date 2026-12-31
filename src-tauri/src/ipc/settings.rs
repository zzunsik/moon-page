use std::collections::BTreeMap;

use moon_library::store;
use serde::Serialize;
use ts_rs::TS;

/// `moon_library::store`의 값 목록을 그대로 옮긴 IPC 타입을 만든다.
/// 저쪽에 값이 늘면 `match`가 모자라 컴파일되지 않는다.
macro_rules! mirror_enum {
    ($(#[$doc:meta])* $name:ident { $($(#[$rename:meta])? $variant:ident),+ $(,)? }) => {
        $(#[$doc])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
        #[serde(rename_all = "snake_case")]
        #[ts(export)]
        pub enum $name {
            $($(#[$rename])? $variant,)+
        }

        impl From<store::$name> for $name {
            fn from(value: store::$name) -> Self {
                match value {
                    $(store::$name::$variant => Self::$variant,)+
                }
            }
        }
    };
}

mirror_enum! {
    /// 읽기 방식.
    ReaderMode { Page, Scroll }
}
mirror_enum! {
    /// 단 수.
    Columns {
        Auto,
        #[serde(rename = "1")]
        One,
        #[serde(rename = "2")]
        Two,
    }
}
mirror_enum! {
    /// 본문 여백.
    Margin { Narrow, Normal, Wide }
}
mirror_enum! {
    /// 본문 정렬.
    Align { Left, Justify }
}
mirror_enum! {
    /// 테마.
    Theme { Light, Dark, Sepia, Custom }
}
mirror_enum! {
    /// 서재 정렬.
    LibrarySort { Recent, Title, Added }
}

mirror_enum! {
    /// 서재를 나눠 보는 방법. `groups`는 묶음마다 한 칸, `all`은 모든 책이다.
    LibraryShelves { Groups, All }
}

/// 본문 글꼴.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Font {
    MaruBuri,
    MalgunGothic,
    /// 불러온 글꼴의 번호.
    User(#[ts(type = "number")] i64),
}

impl From<store::Font> for Font {
    fn from(font: store::Font) -> Self {
        match font {
            store::Font::MaruBuri => Self::MaruBuri,
            store::Font::MalgunGothic => Self::MalgunGothic,
            store::Font::User(id) => Self::User(id),
        }
    }
}

/// 사용자 색. `#rrggbb`다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct CustomTheme {
    pub background: String,
    pub text: String,
}

impl From<store::CustomTheme> for CustomTheme {
    fn from(store::CustomTheme { background, text }: store::CustomTheme) -> Self {
        Self { background, text }
    }
}

/// 기본값을 채운 설정 전체. 이름은 `setting.key`와 같다(docs/architecture.md 6.3절).
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct Settings {
    #[serde(rename = "reader.mode")]
    pub reader_mode: ReaderMode,
    #[serde(rename = "reader.columns")]
    pub reader_columns: Columns,
    /// 넘김 애니메이션. OS가 애니메이션을 끄면 켜 두었어도 움직이지 않는다.
    #[serde(rename = "reader.turn_animation")]
    pub reader_turn_animation: bool,
    #[serde(rename = "typo.font")]
    pub typo_font: Font,
    /// px
    #[serde(rename = "typo.size")]
    pub typo_size: u32,
    #[serde(rename = "typo.line_height")]
    pub typo_line_height: f64,
    /// em
    #[serde(rename = "typo.paragraph_spacing")]
    pub typo_paragraph_spacing: f64,
    #[serde(rename = "typo.margin")]
    pub typo_margin: Margin,
    /// 글자 수(em)
    #[serde(rename = "typo.max_line")]
    pub typo_max_line: u32,
    #[serde(rename = "typo.align")]
    pub typo_align: Align,
    #[serde(rename = "typo.indent")]
    pub typo_indent: bool,
    #[serde(rename = "theme.name")]
    pub theme_name: Theme,
    #[serde(rename = "theme.custom")]
    pub theme_custom: Option<CustomTheme>,
    #[serde(rename = "theme.follow_os")]
    pub theme_follow_os: bool,
    #[serde(rename = "theme.light_pair")]
    pub theme_light_pair: Theme,
    #[serde(rename = "theme.dark_pair")]
    pub theme_dark_pair: Theme,
    #[serde(rename = "library.sort")]
    pub library_sort: LibrarySort,
    #[serde(rename = "library.view")]
    pub library_view: LibraryShelves,
    /// 넓은 창의 서재에서 고른 책의 정보를 오른쪽에 둘지.
    #[serde(rename = "library.details")]
    pub library_details: bool,
    #[serde(rename = "update.enabled")]
    pub update_enabled: bool,
    /// 바꾼 단축키. 동작 이름과 그 키이고, 바꾼 동작만 있다.
    #[serde(rename = "keys.custom")]
    pub keys_custom: BTreeMap<String, Vec<String>>,
}

impl From<store::Settings> for Settings {
    fn from(from: store::Settings) -> Self {
        // 저장소에 필드가 늘면 여기서 컴파일되지 않는다.
        let store::Settings {
            reader_mode,
            reader_columns,
            reader_turn_animation,
            typo_font,
            typo_size,
            typo_line_height,
            typo_paragraph_spacing,
            typo_margin,
            typo_max_line,
            typo_align,
            typo_indent,
            theme_name,
            theme_custom,
            theme_follow_os,
            theme_light_pair,
            theme_dark_pair,
            library_sort,
            library_view,
            library_details,
            update_enabled,
            keys_custom,
        } = from;
        Self {
            reader_mode: reader_mode.into(),
            reader_columns: reader_columns.into(),
            reader_turn_animation,
            typo_font: typo_font.into(),
            typo_size,
            typo_line_height,
            typo_paragraph_spacing,
            typo_margin: typo_margin.into(),
            typo_max_line,
            typo_align: typo_align.into(),
            typo_indent,
            theme_name: theme_name.into(),
            theme_custom: theme_custom.map(Into::into),
            theme_follow_os,
            theme_light_pair: theme_light_pair.into(),
            theme_dark_pair: theme_dark_pair.into(),
            library_sort: library_sort.into(),
            library_view: library_view.into(),
            library_details,
            update_enabled,
            keys_custom,
        }
    }
}

#[cfg(test)]
mod tests {
    use moon_library::store;
    use serde_json::to_value;

    use super::Settings;

    /// 웹뷰가 받은 값을 그대로 돌려보내므로 저장소가 읽는 모양과 같아야 한다.
    #[test]
    fn json_is_the_same_as_the_stored_settings() {
        let changed = store::Settings {
            reader_mode: store::ReaderMode::Scroll,
            reader_columns: store::Columns::Two,
            typo_font: store::Font::User(7),
            typo_margin: store::Margin::Wide,
            typo_align: store::Align::Justify,
            theme_name: store::Theme::Custom,
            theme_custom: Some(store::CustomTheme {
                background: "#102030".to_owned(),
                text: "#fafafa".to_owned(),
            }),
            library_sort: store::LibrarySort::Added,
            ..store::Settings::default()
        };
        for settings in [store::Settings::default(), changed] {
            assert_eq!(
                to_value(Settings::from(settings.clone())).unwrap(),
                to_value(settings).unwrap(),
                "왼쪽은 웹뷰가 받는 값, 오른쪽은 저장소의 값이다"
            );
        }
    }
}
