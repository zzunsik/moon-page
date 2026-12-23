//! 사용자 글꼴. 데이터 폴더의 `fonts/`에 복사해 쓴다(TYPO-03, `docs/architecture.md` 6.6절, 7.1절).

use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use moon_text::ident::FileHasher;
use ttf_parser::{Face, Language, fonts_in_collection, name_id};

use crate::open::Databases;
use crate::store::{FontId, UserFont};

/// 받는 글꼴 파일의 크기 상한(50MB, `docs/architecture.md` 12.6절).
pub const MAX_LEN: u64 = 50 * 1024 * 1024;

/// 화면에 보일 이름의 상한(글자 수). 이름을 아주 길게 적은 파일이 목록을 덮지 않게 한다.
const MAX_NAME: usize = 100;

/// 글꼴을 불러오거나 읽지 못한 까닭. 문구에 경로와 이름을 담지 않는다.
#[derive(Debug, thiserror::Error)]
pub enum FontError<E> {
    #[error("글꼴 파일이 50MB를 넘는다")]
    TooLarge,
    /// 해석할 수 없거나, 복사본이 처음 넣은 것과 다르거나, 없는 번호다.
    #[error("쓸 수 없는 글꼴이다")]
    Invalid,
    /// 원인의 문구에는 경로가 섞일 수 있다. 로그에는 종류만 적는다.
    #[error("글꼴 파일을 읽지 못했다")]
    Read(#[source] io::Error),
    #[error("글꼴을 데이터 폴더에 복사하지 못했다")]
    Save(#[source] io::Error),
    #[error("저장소 작업에 실패했다")]
    Store(E),
}

/// 고른 글꼴을 검사해 데이터 폴더로 복사하고 목록에 더한다. 원본은 읽기만 한다.
///
/// 같은 글꼴이 이미 있으면 그것을 돌려준다. 복사본이 없어졌거나 망가졌으면 다시 채운다.
///
/// # Errors
///
/// 거절한 까닭은 [`FontError`]에 있다. 거절하면 목록이 바뀌지 않는다.
pub fn import<D: Databases>(
    dbs: &D,
    data_dir: &Path,
    source: &Path,
) -> Result<UserFont, FontError<D::Error>> {
    let bytes = read(source)?;
    let name = display_name(&bytes, source).ok_or(FontError::Invalid)?;
    let file_name = copy_name(&bytes);
    let copy = copy_path(data_dir, &file_name);
    save(&copy, &bytes).map_err(FontError::Save)?;
    dbs.with_store(|store| store.add_font(&name, &file_name))
        .map_err(FontError::Store)
}

/// 복사본의 바이트. 처음 넣은 것과 한 바이트라도 다르면 [`FontError::Invalid`]다.
///
/// # Errors
///
/// 복사본이 없거나 읽지 못하면 [`FontError::Read`], 저장소를 쓸 수 없으면 [`FontError::Store`]다.
pub fn bytes<D: Databases>(
    dbs: &D,
    data_dir: &Path,
    font: FontId,
) -> Result<Vec<u8>, FontError<D::Error>> {
    let font = dbs
        .with_store(|store| store.font(font))
        .map_err(FontError::Store)?
        .ok_or(FontError::Invalid)?;
    let bytes = read(&copy_path(data_dir, &font.file_name))?;
    if copy_name(&bytes) == font.file_name {
        Ok(bytes)
    } else {
        Err(FontError::Invalid)
    }
}

/// 글꼴을 목록에서 빼고 복사본을 지운다. 쓰던 글꼴이면 본문 글꼴 설정도 기본값으로 돌아간다.
///
/// # Errors
///
/// 저장소를 쓸 수 없으면 [`FontError::Store`]다. 목록에서는 뺐지만 복사본을 지우지 못했으면
/// [`FontError::Save`]다.
pub fn remove<D: Databases>(
    dbs: &D,
    data_dir: &Path,
    font: FontId,
) -> Result<(), FontError<D::Error>> {
    let removed = dbs
        .with_store(|store| store.remove_font(font))
        .map_err(FontError::Store)?;
    let Some(font) = removed else { return Ok(()) };
    match fs::remove_file(copy_path(data_dir, &font.file_name)) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(FontError::Save(error)),
        _ => Ok(()),
    }
}

/// 상한을 넘는 파일은 메모리에 올리지 않는다. 읽는 동안 커져도 상한에서 멈춘다.
fn read<E>(path: &Path) -> Result<Vec<u8>, FontError<E>> {
    let file = File::open(path).map_err(FontError::Read)?;
    if file.metadata().map_err(FontError::Read)?.len() > MAX_LEN {
        return Err(FontError::TooLarge);
    }
    let mut bytes = Vec::new();
    file.take(MAX_LEN + 1)
        .read_to_end(&mut bytes)
        .map_err(FontError::Read)?;
    if bytes.len() as u64 > MAX_LEN {
        return Err(FontError::TooLarge);
    }
    Ok(bytes)
}

/// 본문에 쓸 수 있는 글꼴이면 화면에 보일 이름. 굵기가 다른 글꼴을 구별하게 전체 이름을 쓴다.
fn display_name(bytes: &[u8], source: &Path) -> Option<String> {
    // 웹뷰의 FontFace는 여러 글꼴을 묶은 파일에서 하나를 고를 수 없다.
    if fonts_in_collection(bytes).is_some() {
        return None;
    }
    let face = Face::parse(bytes, 0).ok()?;
    // ttf-parser는 파일 끝을 넘는 표를 없는 것으로 보고 넘어간다. 뒤가 잘린 파일을 여기서 거른다.
    let whole = face
        .raw_face()
        .table_records
        .into_iter()
        .all(|table| u64::from(table.offset) + u64::from(table.length) <= bytes.len() as u64);
    let tables = face.tables();
    let outlines = tables.glyf.is_some() || tables.cff.is_some() || tables.cff2.is_some();
    if !whole || !outlines || tables.cmap.is_none() {
        return None;
    }

    let names: Vec<_> = face.names().into_iter().collect();
    let find = |id: u16, korean: bool| {
        names
            .iter()
            .filter(|name| name.name_id == id)
            .filter(|name| !korean || name.language() == Language::Korean_Korea)
            .find_map(|name| clean(&name.to_string()?))
    };
    [name_id::FULL_NAME, name_id::FAMILY]
        .into_iter()
        .find_map(|id| find(id, true).or_else(|| find(id, false)))
        .or_else(|| clean(&source.file_stem()?.to_string_lossy()))
        .or_else(|| Some("?".to_owned()))
}

fn clean(name: &str) -> Option<String> {
    let name: String = name.chars().filter(|c| !c.is_control()).collect();
    let name: String = name.trim().chars().take(MAX_NAME).collect();
    (!name.is_empty()).then_some(name)
}

/// 복사본의 파일 이름. 내용의 해시라 같은 글꼴은 같은 이름이고, 바뀐 복사본을 알아챈다.
fn copy_name(bytes: &[u8]) -> String {
    let mut hasher = FileHasher::default();
    hasher.update(bytes);
    let mut name = String::new();
    for byte in hasher.finish().as_bytes() {
        // String에 쓰는 것은 실패하지 않는다.
        let _ = write!(name, "{byte:02x}");
    }
    name + if bytes.starts_with(b"OTTO") {
        ".otf"
    } else {
        ".ttf"
    }
}

fn copy_path(data_dir: &Path, file_name: &str) -> PathBuf {
    data_dir.join("fonts").join(file_name)
}

/// 쓰다가 꺼져도 반쪽 파일이 그 이름으로 남지 않게, 다 쓴 뒤에 이름을 바꾼다.
fn save(copy: &Path, bytes: &[u8]) -> io::Result<()> {
    if fs::read(copy).is_ok_and(|saved| saved == bytes) {
        return Ok(());
    }
    if let Some(folder) = copy.parent() {
        fs::create_dir_all(folder)?;
    }
    let half = copy.with_extension("tmp");
    let saved = fs::write(&half, bytes).and_then(|()| fs::rename(&half, copy));
    if saved.is_err() {
        // 지우지 못해도 알릴 것은 처음의 오류다.
        let _ = fs::remove_file(&half);
    }
    saved
}
