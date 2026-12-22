//! 파일 이름에서 제목과 작가의 처음 값을 뽑는다(LIB-06).

use std::path::Path;

/// 작가 자리에 흔히 오지만 작가가 아닌 말. 하나라도 들어 있으면 작가로 보지 않는다.
const NOT_AUTHORS: [&str; 18] = [
    "완",
    "연재",
    "외전",
    "번외",
    "합본",
    "단편",
    "장편",
    "텍본",
    "번역",
    "개정",
    "수정",
    "TXT",
    "로맨스",
    "판타지",
    "무협",
    "현판",
    "BL",
    "GL",
];

/// 파일 이름에서 뽑은 제목과 작가.
///
/// `[작가] 제목`과 `제목 - 작가`, `제목 @작가`만 나눈다. 작가인지 분명하지 않으면 파일 이름 전체를
/// 제목으로 둔다. 잘못 나누면 제목의 일부가 사라져 보인다.
///
/// ```
/// use std::path::Path;
/// use moon_library::file_name::title_and_author;
///
/// let (title, author) = title_and_author(Path::new("달빛 정류장 1-80 - 한여울.txt"));
/// assert_eq!(title, "달빛 정류장 1-80");
/// assert_eq!(author.as_deref(), Some("한여울"));
/// ```
#[must_use]
pub fn title_and_author(path: &Path) -> (String, Option<String>) {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let stem = stem.trim();
    let bracketed = stem
        .strip_prefix('[')
        .and_then(|rest| rest.split_once(']'))
        .map(|(author, title)| (title, author));
    let split = bracketed
        .or_else(|| stem.rsplit_once(" - "))
        .or_else(|| stem.rsplit_once(" @"))
        .map(|(title, author)| (title.trim(), author.trim()))
        .filter(|(title, author)| !title.is_empty() && is_author(author));
    match split {
        Some((title, author)) => (title.to_owned(), Some(author.to_owned())),
        None => (stem.to_owned(), None),
    }
}

fn is_author(text: &str) -> bool {
    let is_name = |c: char| c.is_alphabetic() || c == ' ' || c == '.';
    !text.is_empty()
        && text.chars().count() <= 20
        && text.chars().all(is_name)
        && !NOT_AUTHORS.iter().any(|word| text.contains(word))
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::title_and_author;

    #[test]
    fn only_clear_authors_are_split_off() {
        for (name, title, author) in [
            ("달빛 정류장.txt", "달빛 정류장", None),
            ("[한여울] 달빛 정류장.txt", "달빛 정류장", Some("한여울")),
            ("달빛 정류장 - 한여울.txt", "달빛 정류장", Some("한여울")),
            ("달빛 정류장 @한여울.txt", "달빛 정류장", Some("한여울")),
            ("별 - 2부 - 한여울.txt", "별 - 2부", Some("한여울")),
            // 작가가 아닌 말은 제목에 둔다.
            ("[완결] 달빛 정류장.txt", "[완결] 달빛 정류장", None),
            ("[판타지] 달빛 정류장.txt", "[판타지] 달빛 정류장", None),
            ("달빛 정류장 - 외전.txt", "달빛 정류장 - 외전", None),
            ("달빛 정류장 - 2권.txt", "달빛 정류장 - 2권", None),
            ("달빛 정류장 1-80.txt", "달빛 정류장 1-80", None),
            ("달빛-정류장.txt", "달빛-정류장", None),
            ("[한여울].txt", "[한여울]", None),
            ("[한여울 달빛 정류장.txt", "[한여울 달빛 정류장", None),
            (".txt", ".txt", None),
        ] {
            let (found_title, found_author) = title_and_author(Path::new(name));
            assert_eq!(
                (found_title.as_str(), found_author.as_deref()),
                (title, author),
                "{name}"
            );
        }
    }
}
