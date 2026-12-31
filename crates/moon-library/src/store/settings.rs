//! 설정. 기본값은 여기 한 곳에만 있고 DB에는 바꾼 값만 키별 JSON으로 둔다.
//! 근거: `docs/architecture.md` 6.3절. 기본값과 범위: `docs/DESIGN.md` 4.2절

use std::collections::BTreeMap;

use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::{FontId, Store, StoreError, app_state};

/// 읽기 방식(READ-05).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReaderMode {
    Page,
    Scroll,
}

/// 단 수(READ-08).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Columns {
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "1")]
    One,
    #[serde(rename = "2")]
    Two,
}

/// 본문 글꼴(TYPO-01~03).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Font {
    MaruBuri,
    MalgunGothic,
    /// 불러온 글꼴. 값은 `font.id`다.
    User(i64),
}

/// 본문 여백.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Margin {
    Narrow,
    Normal,
    Wide,
}

/// 본문 정렬.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Align {
    Left,
    Justify,
}

/// 테마(THEME-01, THEME-02).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Theme {
    Light,
    Dark,
    Sepia,
    Custom,
}

/// 사용자 색(THEME-02). `#rrggbb`만 받는다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CustomTheme {
    pub background: String,
    pub text: String,
}

/// 서재 정렬(LIB-03).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LibrarySort {
    Recent,
    Title,
    Added,
}

/// 서재를 나눠 보는 방법(LIB-13).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LibraryShelves {
    /// 묶음마다 한 칸으로 모은다.
    Groups,
    /// 묶음에 든 책까지 한 격자에 편다.
    All,
}

/// 설정 전체. 필드의 직렬화 이름이 `setting.key`다.
///
/// 필드를 더하거나 빼도 마이그레이션이 필요 없다. 저장한 적 없는 키는 기본값이 된다.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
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
    /// 넓은 창의 서재에서 고른 책의 정보를 오른쪽에 둘지(LIB-01).
    #[serde(rename = "library.details")]
    pub library_details: bool,
    #[serde(rename = "update.enabled")]
    pub update_enabled: bool,
    /// 사용자가 바꾼 단축키(KEY-04). 동작 이름과 그 키다. 바꾼 동작만 있고, 빈 목록은 키를 모두 뺀 것이다.
    ///
    /// 여기서는 모양과 크기만 본다. 어떤 동작과 키가 되는지는 키 지도가 있는 웹뷰가 정한다.
    #[serde(rename = "keys.custom")]
    pub keys_custom: BTreeMap<String, Vec<String>>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            reader_mode: ReaderMode::Page,
            reader_columns: Columns::Auto,
            reader_turn_animation: false,
            typo_font: Font::MaruBuri,
            typo_size: 19,
            typo_line_height: 1.85,
            typo_paragraph_spacing: 0.0,
            typo_margin: Margin::Normal,
            typo_max_line: 38,
            typo_align: Align::Left,
            typo_indent: true,
            theme_name: Theme::Light,
            theme_custom: None,
            theme_follow_os: true,
            theme_light_pair: Theme::Light,
            theme_dark_pair: Theme::Dark,
            library_sort: LibrarySort::Recent,
            library_view: LibraryShelves::Groups,
            library_details: true,
            update_enabled: true,
            keys_custom: BTreeMap::new(),
        }
    }
}

impl Settings {
    fn in_range(&self) -> bool {
        (14..=32).contains(&self.typo_size)
            && (1.4..=2.4).contains(&self.typo_line_height)
            && (0.0..=1.5).contains(&self.typo_paragraph_spacing)
            && (30..=50).contains(&self.typo_max_line)
            && self
                .theme_custom
                .as_ref()
                .is_none_or(|c| is_hex_color(&c.background) && is_hex_color(&c.text))
            && keys_fit(&self.keys_custom)
    }

    fn to_map(&self) -> Map<String, Value> {
        match serde_json::to_value(self) {
            Ok(Value::Object(map)) => map,
            other => unreachable!("Settings는 JSON 객체다: {other:?}"),
        }
    }

    /// 키 하나만 바꾼 설정. 모르는 키이거나 값이 잘못됐으면 `None`이다.
    fn with(&self, key: &str, value: Value) -> Option<Self> {
        let mut map = self.to_map();
        *map.get_mut(key)? = value;
        serde_json::from_value(Value::Object(map))
            .ok()
            .filter(Self::in_range)
    }
}

/// 바꾼 단축키가 지나치게 크지 않은지. 지금 쓰는 것보다 넉넉한 상한이다.
fn keys_fit(custom: &BTreeMap<String, Vec<String>>) -> bool {
    let short = |text: &String| text.chars().count() <= 40;
    custom.len() <= 100
        && custom
            .iter()
            .all(|(action, keys)| short(action) && keys.len() <= 8 && keys.iter().all(short))
}

fn is_hex_color(text: &str) -> bool {
    text.strip_prefix('#')
        .is_some_and(|hex| hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// DB에서 읽은 설정.
#[derive(Debug, Clone, PartialEq)]
pub struct LoadedSettings {
    pub settings: Settings,
    /// 값이 잘못돼 기본값을 쓴 키. 부르는 쪽이 로그에 남긴다.
    pub invalid_keys: Vec<String>,
}

impl Store {
    /// 기본값을 채운 설정 전체. 모르는 키는 무시하고 잘못된 값은 기본값으로 둔다.
    ///
    /// # Errors
    ///
    /// DB를 읽지 못하면 오류다.
    pub fn settings(&self) -> Result<LoadedSettings, StoreError> {
        let mut settings = Settings::default();
        let known = settings.to_map();
        let mut invalid_keys = Vec::new();

        let mut statement = self
            .conn
            .prepare("SELECT key, value FROM setting ORDER BY key")?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (key, text) = row?;
            if !known.contains_key(&key) {
                continue;
            }
            let changed = serde_json::from_str(&text)
                .ok()
                .and_then(|value| settings.with(&key, value));
            match changed {
                Some(changed) => settings = changed,
                None => invalid_keys.push(key),
            }
        }
        if !self.has_font(settings.typo_font)? {
            settings.typo_font = Settings::default().typo_font;
            invalid_keys.push("typo.font".to_owned());
        }
        Ok(LoadedSettings {
            settings,
            invalid_keys,
        })
    }

    /// 고를 수 있는 글꼴인지. 불러온 글꼴은 목록에 있어야 한다.
    fn has_font(&self, font: Font) -> Result<bool, StoreError> {
        match font {
            Font::MaruBuri | Font::MalgunGothic => Ok(true),
            Font::User(id) => Ok(self.font(FontId(id))?.is_some()),
        }
    }

    /// `patch`에 있는 키만 바꾸고 설정 전체를 돌려준다. 값이 `null`이면 기본값으로 되돌린다.
    ///
    /// 기본값과 같은 값은 저장하지 않고 키를 지운다. 그래서 `update.enabled`를 고른 것은 `app_state`에
    /// 따로 적는다. 기본값으로 되돌리는 것(`null`)은 업데이트 확인에 답한 것이 아니다.
    ///
    /// # Errors
    ///
    /// 모르는 키나 잘못된 값이 하나라도 있으면 [`StoreError::InvalidSetting`]이고 아무것도 바꾸지 않는다.
    pub fn update_settings(&mut self, patch: &Map<String, Value>) -> Result<Settings, StoreError> {
        let defaults = Settings::default().to_map();
        let mut settings = self.settings()?.settings;
        for (key, value) in patch {
            let default = defaults.get(key).ok_or(StoreError::InvalidSetting)?;
            let value = if value.is_null() { default } else { value };
            settings = settings
                .with(key, value.clone())
                .ok_or(StoreError::InvalidSetting)?;
        }
        if !self.has_font(settings.typo_font)? {
            return Err(StoreError::InvalidSetting);
        }

        let values = settings.to_map();
        let tx = self.conn.transaction()?;
        for key in patch.keys() {
            if values[key] == defaults[key] {
                tx.execute("DELETE FROM setting WHERE key = ?1", [key])?;
            } else {
                tx.execute(
                    "INSERT INTO setting (key, value) VALUES (?1, ?2)
                     ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                    params![key, values[key].to_string()],
                )?;
            }
        }
        if patch
            .get("update.enabled")
            .is_some_and(|value| !value.is_null())
        {
            app_state::write(&tx, app_state::UPDATE_ANSWERED, "true")?;
        }
        tx.commit()?;
        Ok(settings)
    }
}
