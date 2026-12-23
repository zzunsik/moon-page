//! 파일 이름에서 제목과 작가의 처음 값을 뽑는다(LIB-06).

use std::path::Path;

use crate::nfc::nfc;

/// 권·회차·부속편·갈래·상태·연재처·시기를 나타내는 말. 하나라도 들어 있으면 작가로 보지 않는다.
///
/// 새 낱말이 나올 때마다 늘리는 목록이 아니다. 대부분은 [`looks_like_a_name`]의 모양에서 걸러지고,
/// 여기에는 성처럼 보이는 글자로 시작하거나(`이세계`, `전자책`) `@` 뒤에 오는 말만 있으면 된다.
const NOT_AUTHORS: [&str; 44] = [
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
    "최종",
    "최신",
    "공개",
    "성인",
    "연령",
    "성향",
    "고수위",
    "이세계",
    "이능력",
    "하이틴",
    "오컬트",
    "시리즈",
    "이야기",
    "정주행",
    "지은이",
    "문피아",
    "조아라",
    "한국어",
    "신소설",
    "공유용",
    "유년기",
    "성년기",
    "성장기",
    "전성기",
    "고대사",
    "현대사",
];

/// 권·회차·부속편·갈래·판을 나타내는 말의 끝 글자(`최종화`, `현대물`, `한글판`).
///
/// 이 글자로 끝나는 이름(`이선화`)도 나누지 않는다. 이름 전체가 제목에 남아 잃는 것이 없다.
const NOT_NAME_ENDINGS: &str = "권화회부편장막판본물작집전책협록";

/// 흔한 성.
const SURNAMES: &str = "김이박최정강조윤장임한오서신권황안송전홍유고문양손배백허남심노하곽성차주우구민류나진지엄채원천방공현함도";

/// 파일 이름에서 뽑은 제목과 작가.
///
/// `[작가] 제목`과 `제목 - 작가`, `제목 @작가`만 나눈다. 작가인지 분명하지 않으면 파일 이름 전체를
/// 제목으로 둔다. 잘못 나누면 제목의 일부가 사라져 보인다. 규칙은 `docs/architecture.md` 6.2절에 있다.
///
/// 견줄 때만 NFC로 맞추고, 돌려주는 글은 파일 이름 그대로다.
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
    let unmarked = bracketed.or_else(|| stem.rsplit_once(" - "));
    // `@`는 작가라는 표시다. 표시가 없으면 사람 이름처럼 생긴 것만 작가로 본다.
    let marked = unmarked.is_none();
    let split = unmarked
        .or_else(|| stem.rsplit_once(" @"))
        .map(|(title, author)| (title.trim(), author.trim()))
        .filter(|(title, author)| {
            let author = nfc(author);
            has_own_name(title) && may_be_author(&author) && (marked || looks_like_a_name(&author))
        });
    match split {
        Some((title, author)) => (title.to_owned(), Some(author.to_owned())),
        None => (stem.to_owned(), None),
    }
}

/// 번호와 단위(`001`, `1-80`, `제2권`)를 빼고도 글자가 남는지. 번호만으로는 무슨 책인지 모른다.
fn has_own_name(title: &str) -> bool {
    nfc(title).contains(|c: char| c.is_alphabetic() && !"제권화회부편".contains(c))
}

fn may_be_author(text: &str) -> bool {
    let is_name = |c: char| c.is_alphabetic() || c == ' ' || c == '.';
    !text.is_empty()
        && text.chars().count() <= 20
        && text.chars().all(is_name)
        && !NOT_AUTHORS.iter().any(|word| text.contains(word))
}

/// 흔한 성으로 시작하는 한글 세 글자인지. 다른 모양의 필명은 갈래나 부속편과 구별할 수 없다.
fn looks_like_a_name(text: &str) -> bool {
    let letters: Vec<char> = text.chars().collect();
    let [surname, _, last] = letters[..] else {
        return false;
    };
    letters.iter().all(|c| ('가'..='힣').contains(c))
        && SURNAMES.contains(surname)
        && !NOT_NAME_ENDINGS.contains(last)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use icu_normalizer::DecomposingNormalizerBorrowed;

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

    #[test]
    fn names_that_may_not_be_authors_stay_in_the_title() {
        for name in [
            // 권과 회차
            "달빛 정류장 - 상",
            "달빛 정류장 - 하",
            "달빛 정류장 - 상권",
            "달빛 정류장 - 하권",
            "달빛 정류장 - 최종화",
            "달빛 정류장 - 마지막 권",
            // 부속편
            "달빛 정류장 - 에필로그",
            "달빛 정류장 - 후기",
            "달빛 정류장 - 특별편",
            "달빛 정류장 - 작가의 말",
            "달빛 정류장 - 이야기",
            "달빛 정류장 - Side Story",
            // 갈래와 상태
            "[로판] 달빛 정류장",
            "[소설] 달빛 정류장",
            "[SF] 달빛 정류장",
            "[현대물] 달빛 정류장",
            "[신무협] 달빛 정류장",
            "[남성향] 달빛 정류장",
            "[이세계] 달빛 정류장",
            "[연재중] 달빛 정류장",
            "[전자책] 달빛 정류장",
            "[한글판] 달빛 정류장",
            "[스포츠] 달빛 정류장",
            // 이름인지 낱말인지 글자만으로는 모른다.
            "[별밤] 달빛 정류장",
            "달빛 정류장 - 남은 이들",
            // 제목 자리에 번호만 남는다.
            "001 - 달빛 정류장",
            "001 - 한여울",
            "1-80 - 한여울",
            "[한여울] 001",
            "[한여울] 제2권",
        ] {
            let (title, author) = title_and_author(Path::new(&format!("{name}.txt")));
            assert_eq!((title.as_str(), author), (name, None));
        }
    }

    #[test]
    fn publishers_languages_and_periods_stay_in_the_title() {
        for name in [
            // 연재처
            "[문피아] 달빛 정류장",
            "[조아라] 달빛 정류장",
            // 언어와 나누는 까닭
            "[한국어] 달빛 정류장",
            "[신소설] 달빛 정류장",
            "[공유용] 달빛 정류장",
            // 시기로 나눈 부제. 나누면 두 권의 제목이 같아진다.
            "달빛 정류장 - 유년기",
            "달빛 정류장 - 소년기",
            "달빛 정류장 - 성년기",
            "달빛 정류장 - 성장기",
            "달빛 정류장 - 전성기",
            "달빛 정류장 - 고대사",
            "달빛 정류장 - 현대사",
        ] {
            let (title, author) = title_and_author(Path::new(&format!("{name}.txt")));
            assert_eq!((title.as_str(), author), (name, None));
        }
        // 같은 글자로 끝나는 이름은 작가로 본다.
        for author in ["한준기", "김현사", "이무용", "전성호"] {
            let name = format!("달빛 정류장 - {author}.txt");
            let (title, found) = title_and_author(Path::new(&name));
            assert_eq!(
                (title.as_str(), found.as_deref()),
                ("달빛 정류장", Some(author))
            );
        }
    }

    /// macOS에서 만든 파일 이름은 자모가 나뉘어 있을 수 있다.
    #[test]
    fn decomposed_names_follow_the_same_rules_and_are_shown_as_they_are() {
        let nfd = |text: &str| {
            DecomposingNormalizerBorrowed::new_nfd()
                .normalize(text)
                .into_owned()
        };
        for name in [
            "[완결] 달빛 정류장",
            "달빛 정류장 - 외전",
            "[판타지] 달빛 정류장",
            "달빛 정류장 @완결",
        ] {
            let name = nfd(name);
            let (title, author) = title_and_author(Path::new(&format!("{name}.txt")));
            assert_eq!((title, author), (name, None));
        }
        let (title, author) = title_and_author(Path::new(&nfd("[한여울] 달빛 정류장.txt")));
        assert_eq!((title, author), (nfd("달빛 정류장"), Some(nfd("한여울"))));
    }

    #[test]
    fn name_after_an_at_sign_is_an_author_up_to_20_letters() {
        for (author, found) in [
            ("별밤".to_owned(), true),
            ("J. Moon".to_owned(), true),
            ("별".repeat(20), true),
            ("별".repeat(21), false),
        ] {
            let name = format!("달빛 정류장 @{author}");
            let expected = if found {
                ("달빛 정류장".to_owned(), Some(author))
            } else {
                (name.clone(), None)
            };
            assert_eq!(
                title_and_author(Path::new(&format!("{name}.txt"))),
                expected
            );
        }
    }
}
