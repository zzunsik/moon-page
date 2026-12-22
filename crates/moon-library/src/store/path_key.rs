//! 같은 경로인지 볼 때 쓰는 값(`docs/architecture.md` 6.2절 `path_key`).

/// `path`를 견줄 수 있는 모양으로 바꾼다. 파일을 여는 데에는 쓰지 않는다.
///
/// Windows가 아니면 대소문자와 `\`가 뜻이 있을 수 있어 그대로 둔다.
pub(super) fn path_key(path: &str) -> String {
    if cfg!(windows) {
        windows_key(path)
    } else {
        path.to_owned()
    }
}

fn windows_key(path: &str) -> String {
    let path = path.replace('/', "\\").to_lowercase();
    let (unc, rest) = if let Some(rest) = path.strip_prefix(r"\\?\unc\") {
        (true, rest)
    } else if let Some(rest) = path.strip_prefix(r"\\?\") {
        (false, rest)
    } else if let Some(rest) = path.strip_prefix(r"\\") {
        (true, rest)
    } else {
        (false, path.as_str())
    };
    // 앞의 `\` 하나는 현재 드라이브의 루트다.
    let start = match (unc, rest.starts_with('\\')) {
        (true, _) => r"\\",
        (false, true) => r"\",
        (false, false) => "",
    };
    let parts: Vec<&str> = rest.split('\\').filter(|part| !part.is_empty()).collect();
    format!("{start}{}", parts.join("\\"))
}

#[cfg(test)]
mod tests {
    use super::{path_key, windows_key};

    #[test]
    fn spellings_of_one_windows_path_share_a_key() {
        for (path, key) in [
            (r"C:\Novels\Moon.TXT", r"c:\novels\moon.txt"),
            (r"c:/novels//moon.txt", r"c:\novels\moon.txt"),
            (r"\\?\C:\Novels\moon.txt", r"c:\novels\moon.txt"),
            (r"C:\Novels\", r"c:\novels"),
            (r"C:\달\ÀÉ.txt", r"c:\달\àé.txt"),
            (r"\\Server\Share\moon.txt", r"\\server\share\moon.txt"),
            (r"//server/share/moon.txt", r"\\server\share\moon.txt"),
            (r"\\?\UNC\server\share\moon.txt", r"\\server\share\moon.txt"),
            (r"\server\share\moon.txt", r"\server\share\moon.txt"),
        ] {
            assert_eq!(windows_key(path), key, "{path}");
        }
    }

    #[test]
    fn case_is_folded_only_on_windows() {
        let same = path_key("/Moon.txt") == path_key("/moon.txt");
        assert_eq!(same, cfg!(windows));
    }
}
