//! 사용자가 고른 파일과 폴더를 서재에 넣는다(`docs/architecture.md` 7.4절).

mod folder;
pub(crate) mod moved_folder;

use std::io;
use std::path::Path;

use crate::open::{Databases, OpenError, Start};
use crate::store::{BookId, Stamp};

pub use folder::{FolderIntake, FolderLimit, FolderProgress, add_folder};
pub use moved_folder::{FolderCheck, Loose, MovedFolder, PickedFolder, check_folders, find_folder};

/// 서재에 넣은 결과.
#[derive(Debug)]
pub struct Intake<E> {
    /// 넣었거나 이미 있던 책. 파일의 차례대로고 겹치지 않는다.
    pub books: Vec<BookId>,
    /// `books` 가운데 새로 넣은 책의 수. 서재에서 뺐다가 다시 넣은 책도 센다.
    pub added: usize,
    /// 넣지 않은 파일마다 그 까닭.
    pub failed: Vec<OpenError<E>>,
}

/// 파일을 서재에 넣는다. 원본은 앞부분만 읽는다.
///
/// 없거나, 비었거나, 텍스트가 아닌 것은 넣지 않는다. 잠겼거나 권한이 없는 파일은 넣는다.
/// 책으로 열 때 까닭을 알리고 다시 시도할 수 있다.
///
/// # Errors
///
/// 저장소를 쓸 수 없으면 오류다. 그 앞의 파일은 이미 넣었을 수 있다.
pub fn add_files<D: Databases, P: AsRef<Path>>(
    dbs: &D,
    paths: &[P],
) -> Result<Intake<D::Error>, D::Error> {
    let mut intake = Intake {
        books: Vec::new(),
        added: 0,
        failed: Vec::new(),
    };
    for path in paths {
        // 파일을 읽는 동안에는 저장소를 잠그지 않는다. 네트워크 드라이브는 오래 걸릴 수 있다.
        let (path, stamp) = match check(path.as_ref()) {
            Ok(checked) => checked,
            Err(error) => {
                intake.failed.push(error);
                continue;
            }
        };
        let (book, added) = dbs.with_store(|store| store.add_file(path, stamp))?;
        intake.added += usize::from(added);
        if !intake.books.contains(&book) {
            intake.books.push(book);
        }
    }
    Ok(intake)
}

fn check<E>(path: &Path) -> Result<(&str, Stamp), OpenError<E>> {
    let text = path_text(path)?;
    let stamp = match Start::read::<E>(path) {
        Ok(start) => start.stamp,
        Err(OpenError::File(error)) if error.kind() != io::ErrorKind::NotFound => {
            Stamp::read(path)?
        }
        Err(error) => return Err(error),
    };
    Ok((text, stamp))
}

/// 저장소는 경로를 글로 적는다. 유니코드가 아닌 이름은 다시 열 수 없다.
fn path_text(path: &Path) -> io::Result<&str> {
    path.to_str()
        .ok_or_else(|| io::ErrorKind::InvalidFilename.into())
}
