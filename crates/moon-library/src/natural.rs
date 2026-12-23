//! 파일 이름의 자연 정렬(LIB-11). 숫자는 값으로 견줘 `2`가 `10`보다 앞에 온다.

use std::path::Path;

use crate::nfc::nfc;

/// 견주는 값. 숫자 묶음 하나나 글자 하나가 조각이다.
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct NaturalKey(Vec<Part>);

#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Part {
    /// 앞의 0을 뗀 숫자. 자릿수가 많으면 큰 수라, 얼마나 길어도 넘치지 않는다.
    Number(usize, String),
    Letter(char),
}

impl NaturalKey {
    /// 확장자를 뺀 파일 이름으로 만든다. `등대.txt`가 `등대 2.txt`보다 앞에 온다.
    pub(crate) fn of_file(path: &Path) -> Self {
        Self::new(&path.file_stem().unwrap_or_default().to_string_lossy())
    }

    fn new(name: &str) -> Self {
        let name = nfc(name).to_lowercase();
        let mut parts = Vec::new();
        let mut rest = name.as_str();
        while let Some(letter) = rest.chars().next() {
            let end = rest
                .find(|letter: char| !letter.is_ascii_digit())
                .unwrap_or(rest.len());
            if end == 0 {
                parts.push(Part::Letter(letter));
                rest = &rest[letter.len_utf8()..];
            } else {
                let digits = rest[..end].trim_start_matches('0');
                parts.push(Part::Number(digits.len(), digits.to_owned()));
                rest = &rest[end..];
            }
        }
        Self(parts)
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use icu_normalizer::DecomposingNormalizerBorrowed;

    use super::NaturalKey;

    fn sorted<'a>(names: &[&'a str]) -> Vec<&'a str> {
        let mut names = names.to_vec();
        names.sort_by_cached_key(|name| NaturalKey::of_file(Path::new(name)));
        names
    }

    #[test]
    fn names_are_ordered_the_way_people_count() {
        let long = format!("달 {}.txt", "9".repeat(30));
        let longer = format!("달 1{}.txt", "0".repeat(30));
        for expected in [
            vec!["1.txt", "2.txt", "10.txt"],
            vec!["1-100화.txt", "101-200화.txt", "1001-1100화.txt"],
            vec!["등대 상.txt", "등대 중.txt", "등대 하.txt"],
            vec!["1부 2권.txt", "1부 10권.txt", "2부 1권.txt"],
            vec!["등대.txt", "등대 2.txt", "등대 10.txt"],
            vec!["Moon 2.txt", "moon 3.TXT", "MOON 10.txt"],
            vec!["달 2.txt", &long, &longer],
        ] {
            let mut shuffled = expected.clone();
            shuffled.reverse();
            assert_eq!(sorted(&shuffled), expected);
        }
    }

    #[test]
    fn leading_zeros_do_not_change_the_number() {
        let key = |name: &str| NaturalKey::of_file(Path::new(name));
        assert_eq!(key("달 002.txt"), key("달 2.txt"));
        assert_eq!(key("달 0.txt"), key("달 000.txt"));
        assert_eq!(
            sorted(&["010.txt", "9.txt", "0008.txt"]),
            ["0008.txt", "9.txt", "010.txt"]
        );
    }

    #[test]
    fn decomposed_names_sort_with_composed_ones() {
        let split = DecomposingNormalizerBorrowed::new_nfd()
            .normalize("등대 2권.txt")
            .into_owned();
        assert_ne!(split, "등대 2권.txt");
        assert_eq!(
            sorted(&["등대 10권.txt", &split, "등대 1권.txt"]),
            ["등대 1권.txt", &split, "등대 10권.txt"]
        );
    }
}
