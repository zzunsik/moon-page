//! 이름이 바뀌거나 옮겨진 폴더(LIB-13). 실제 폴더를 옮기고 `check_folders`로 알아챈다.
//!
//! 번호는 #228의 검증 케이스다.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use super::super::{Gap, World, byte_of, finish_jobs, shown, story};
use super::{TEXT, add, book, edit, group, item, make_work, title_of, tree, write_all};
use crate::intake::moved_folder::{Joins, Limits, check_within, same_drive, still_moved};
use crate::intake::{FolderCheck, Loose, MovedFolder, PickedFolder, check_folders, find_folder};
use crate::jobs::Cancel;
use crate::open::Direction;
use crate::store::{
    BookId, FolderMove, GroupId, LibrarySort, SameFiles, Stamp, StoreError, folder_key,
};

const CHANGE: bool = false;
const KEEP: bool = true;

fn rename(world: &World, from: &str, to: &str) {
    fs::rename(world.path(from), world.path(to)).unwrap();
}

fn check(world: &World) -> FolderCheck {
    let check = check_folders(&world.reader.dbs, &Cancel::default()).unwrap();
    check.unwrap()
}

/// 알아챈 것마다 `서재의 이름 → 새 이름`. 옮겨졌으면 `위 폴더/새 이름`이다.
fn asked(world: &World) -> Vec<String> {
    let line = |moved: &MovedFolder| {
        let into = moved.into.as_ref();
        let into = into.map_or(String::new(), |into| format!("{}/", into.expose()));
        format!("{} → {into}{}", moved.title.expose(), moved.name.expose())
    };
    check(world).moved.iter().map(line).collect()
}

fn lost(world: &World) -> usize {
    check(world).lost.len()
}

/// 알아챈 것에 모두 같은 답을 하고, 새 자리를 적은 폴더의 수를 돌려준다.
fn answer(world: &World, keep: bool) -> usize {
    let moved = check(world).moved.into_iter();
    apply(world, &moved.map(|each| (each, keep)).collect::<Vec<_>>())
}

fn apply(world: &World, answers: &[(MovedFolder, bool)]) -> usize {
    world.reader.move_folders(answers).unwrap().len()
}

fn pick(world: &World, title: &str, folder: &str) -> PickedFolder {
    find_folder(&world.reader.dbs, group(world, title), &world.path(folder)).unwrap()
}

/// 연 뒤에 `byte`까지 읽고 닫은 것처럼 적는다. 열 때 적힌 처음 자리를 지운다.
fn stop_at(world: &World, book: BookId, byte: u64) {
    world.run("DELETE FROM reading_position");
    world.save_position(book, byte);
}

/// 파일이 없는 책의 제목.
fn missing(world: &World) -> Vec<String> {
    let view = world.reader.library(LibrarySort::Title).unwrap();
    let gone = view.items.iter().filter(|item| item.missing);
    gone.map(|item| item.title.expose().clone()).collect()
}

/// 폴더 아래의 파일마다 바이트와 수정 시각.
fn originals(folder: &Path) -> BTreeMap<PathBuf, (Vec<u8>, SystemTime)> {
    let mut files = BTreeMap::new();
    let mut waiting = vec![folder.to_owned()];
    while let Some(folder) = waiting.pop() {
        for entry in fs::read_dir(folder).unwrap() {
            let entry = entry.unwrap();
            if entry.file_type().unwrap().is_dir() {
                waiting.push(entry.path());
            } else {
                let modified = entry.metadata().unwrap().modified().unwrap();
                files.insert(entry.path(), (fs::read(entry.path()).unwrap(), modified));
            }
        }
    }
    files
}

/// 폴더와 파일을 옮긴다. 수정 시각도 같다.
fn copy_all(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_all(&entry.path(), &target);
        } else {
            fs::copy(entry.path(), &target).unwrap();
            let modified = entry.metadata().unwrap().modified().unwrap();
            let file = fs::File::options().write(true).open(&target).unwrap();
            file.set_modified(modified).unwrap();
        }
    }
}

/// 묶음과 경로 표를 모두 글로 적은 것.
fn rows(world: &World) -> Vec<String> {
    world.sql(|conn| {
        let mut lines = Vec::new();
        for sql in [
            "SELECT id || ' ' || title || ' ' || coalesce(parent_id, '-') || ' '
                 || coalesce(path, '-') || ' ' || coalesce(path_key, '-') || ' ' || kept
             FROM shelf_group ORDER BY id",
            "SELECT id || ' ' || book_id || ' ' || path || ' ' || path_key || ' '
                 || coalesce(size, '-') || ' ' || coalesce(mtime_ns, '-') || ' ' || is_primary
             FROM book_path ORDER BY id",
            "SELECT id || ' ' || coalesce(group_id, '-') || ' ' || group_by_user FROM book ORDER BY id",
        ] {
            let mut statement = conn.prepare(sql).unwrap();
            let found = statement.query_map([], |row| row.get(0)).unwrap();
            lines.extend(found.map(|line| line.unwrap()));
        }
        lines
    })
}

#[test]
fn cases_14_and_15_renamed_folder_is_noticed_and_its_books_open_where_they_were() {
    let world = World::new();
    let text = story("달", "하나");
    write_all(&world, &["소설/판타지/별.txt"]);
    world.write("소설/달.txt", &text);
    add(&world, "소설");
    let moon = book(&world, "달");
    let (_, events) = world.open(moon);
    finish_jobs(&world.jobs);
    drop(events);
    stop_at(&world, moon, byte_of(&text, "달 900번째"));
    assert_eq!(check(&world), FolderCheck::default(), "모두 제자리다");

    rename(&world, "소설", "장편");
    let before = originals(&world.path("장편"));
    assert_eq!(asked(&world), ["소설 → 장편"]);
    assert_eq!(lost(&world), 2, "아래 폴더도 제자리에 없다");
    assert_eq!(answer(&world, CHANGE), 1);

    assert_eq!(tree(&world), ["장편: 달", "장편/판타지: 별", "-: "]);
    assert_eq!(missing(&world), Vec::<String>::new());
    assert_eq!(check(&world), FolderCheck::default());
    let (ready, _events) = world.open(moon);
    assert_eq!(shown(&ready), byte_of(&text, "달 900번째"));
    world.open(book(&world, "별"));
    assert_eq!(originals(&world.path("장편")), before);
    // 다시 추가해도 그대로다.
    let again = add(&world, "장편");
    assert_eq!((again.added, again.existing), (0, 2));
    assert_eq!(tree(&world), ["장편: 달", "장편/판타지: 별", "-: "]);
}

#[test]
fn cases_16_and_17_kept_name_stays_until_the_folder_changes_again() {
    let world = World::new();
    write_all(&world, &["소설/판타지/별.txt", "소설/달.txt"]);
    add(&world, "소설");
    let shelf = tree(&world);

    rename(&world, "소설", "장편");
    assert_eq!(answer(&world, KEEP), 1);

    assert_eq!(tree(&world), shelf);
    assert_eq!(missing(&world), Vec::<String>::new());
    world.open(book(&world, "달"));
    assert_eq!(check(&world), FolderCheck::default(), "다시 묻지 않는다");
    add(&world, "장편");
    assert_eq!(tree(&world), shelf, "다시 추가해도 이름을 지킨다");

    rename(&world, "장편", "옛 소설");
    assert_eq!(asked(&world), ["소설 → 옛 소설"]);
    assert_eq!(answer(&world, CHANGE), 1);
    assert_eq!(tree(&world), ["옛 소설: 달", "옛 소설/판타지: 별", "-: "]);
}

#[test]
fn case_18_moved_folder_goes_into_the_other_folder_or_stays() {
    for (keep, shelf) in [
        (CHANGE, ["서고: 해", "서고/소설: 달", "-: "]),
        (KEEP, ["서고: 해", "소설: 달", "-: "]),
    ] {
        let world = World::new();
        write_all(&world, &["소설/달.txt", "서고/해.txt"]);
        add(&world, "소설");
        add(&world, "서고");

        rename(&world, "소설", "서고/소설");
        assert_eq!(asked(&world), ["소설 → 서고/소설"]);
        assert_eq!(answer(&world, keep), 1);

        assert_eq!(tree(&world), shelf);
        assert_eq!(missing(&world), Vec::<String>::new());
        assert_eq!(asked(&world), Vec::<String>::new());
    }
}

/// 등록한 폴더 안의 깊은 곳으로 옮기면 사이의 폴더도 생긴다. 밖으로 옮기면 맨 위에 놓인다.
#[test]
fn moved_folder_follows_its_new_place_in_and_out() {
    let world = World::new();
    write_all(&world, &["소설/달.txt", "서고/해.txt"]);
    fs::create_dir(world.path("서고/옛날")).unwrap();
    add(&world, "소설");
    add(&world, "서고");

    rename(&world, "소설", "서고/옛날/소설");
    assert_eq!(answer(&world, CHANGE), 1);
    assert_eq!(
        tree(&world),
        ["서고: 해", "서고/옛날: ", "서고/옛날/소설: 달", "-: "]
    );

    rename(&world, "서고/옛날/소설", "소설");
    assert_eq!(
        asked(&world),
        Vec::<String>::new(),
        "가까운 위 폴더의 아래가 아니다"
    );
    let PickedFolder::Found(moved) = pick(&world, "소설", "소설") else {
        panic!("고른 폴더를 알아보지 못했다");
    };
    assert_eq!(apply(&world, &[(moved, CHANGE)]), 1);
    assert_eq!(tree(&world), ["서고: 해", "서고/옛날: ", "소설: 달", "-: "]);
}

/// 케이스 19, 20. 맨 위가 없는 경로는 드라이브가 빠진 것과 같다.
#[test]
fn folder_on_a_missing_drive_is_left_alone() {
    let world = World::new();
    write_all(&world, &["소설/달.txt"]);
    add(&world, "소설");
    let root = if cfg!(windows) {
        r"Q:\"
    } else {
        "빠진 드라이브/"
    };
    if Path::new(root).exists() {
        return;
    }
    let shelf = tree(&world);
    let place = world.path("");
    let place = place.to_str().unwrap();
    world.sql(|conn| {
        for table in ["shelf_group", "book_path"] {
            let sql = format!(
                "UPDATE {table} SET path = replace(path, ?1, ?2),
                                    path_key = replace(path, ?1, ?2)"
            );
            conn.execute(&sql, [place, root]).unwrap();
        }
    });

    assert_eq!(check(&world), FolderCheck::default());
    assert_eq!(missing(&world), ["달"]);
    assert_eq!(tree(&world), shelf);
    assert_eq!(pick(&world, "소설", "소설"), PickedFolder::InPlace);
}

/// 케이스 19. 없는 공유 폴더도 드라이브가 빠진 것과 같다.
#[cfg(windows)]
#[test]
fn folder_on_a_missing_share_is_left_alone() {
    let world = World::new();
    write_all(&world, &["소설/달.txt"]);
    add(&world, "소설");
    world.run(
        r"UPDATE shelf_group SET path = '\\localhost\moon-page-no-share\소설',
                                 path_key = '\\localhost\moon-page-no-share\소설';
          UPDATE book_path SET path = '\\localhost\moon-page-no-share\소설\달.txt',
                               path_key = '\\localhost\moon-page-no-share\소설\달.txt';",
    );

    assert_eq!(check(&world), FolderCheck::default());
    assert_eq!(missing(&world), ["달"]);
}

/// 권한이 없어 볼 수 없는 폴더는 옮긴 것이 아니다.
#[cfg(unix)]
#[test]
fn folder_that_cannot_be_looked_at_is_left_alone() {
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    write_all(&world, &["서고/소설/달.txt"]);
    add(&world, "서고/소설");
    copy_all(&world.path("서고/소설"), &world.path("소설"));
    let closed = |mode| {
        fs::set_permissions(world.path("서고"), fs::Permissions::from_mode(mode)).unwrap();
    };

    closed(0o000);
    let found = check(&world);
    closed(0o755);

    assert_eq!(found, FolderCheck::default());
}

#[test]
fn cases_21_to_23_nothing_is_asked_when_it_is_not_certain() {
    let world = World::new();
    write_all(&world, &["소설/달.txt", "소설/별.txt", "소설/해.txt"]);
    add(&world, "소설");

    // 23: 이름은 같고 내용이 다른 폴더.
    write_all(
        &world,
        &["옆/소설/달.txt", "옆/소설/별.txt", "옆/소설/해.txt"],
    );
    copy_all(&world.path("소설"), &world.path("사본 1"));
    copy_all(&world.path("소설"), &world.path("사본 2"));
    fs::remove_dir_all(world.path("소설")).unwrap();
    assert_eq!(asked(&world), Vec::<String>::new(), "22: 후보가 둘이다");
    assert_eq!(check(&world).lost, [group(&world, "소설")]);

    fs::remove_dir_all(world.path("사본 1")).unwrap();
    assert_eq!(asked(&world), ["소설 → 사본 2"]);
    fs::remove_dir_all(world.path("사본 2")).unwrap();
    assert_eq!(asked(&world), Vec::<String>::new(), "21, 23");
    assert_eq!(check(&world).lost, [group(&world, "소설")]);
}

#[test]
fn case_24_several_folders_are_answered_one_by_one() {
    let world = World::new();
    write_all(&world, &["가/달.txt", "가나/별.txt", "다/해.txt"]);
    for folder in ["가", "가나", "다"] {
        add(&world, folder);
    }
    for (from, to) in [("가", "라"), ("가나", "라마"), ("다", "바")] {
        rename(&world, from, to);
    }

    assert_eq!(asked(&world), ["가 → 라", "가나 → 라마", "다 → 바"]);
    let answers: Vec<_> = check(&world)
        .moved
        .into_iter()
        .zip([CHANGE, KEEP, CHANGE])
        .collect();
    assert_eq!(apply(&world, &answers), 3);

    assert_eq!(tree(&world), ["가나: 별", "라: 달", "바: 해", "-: "]);
    assert_eq!(check(&world), FolderCheck::default());
}

/// [유지]로 다른 곳에 보이는 아래 폴더도 실제로 아래에 있으면 따로 묻지 않는다.
#[test]
fn case_25_only_the_topmost_folder_is_asked() {
    let world = World::new();
    write_all(
        &world,
        &[
            "소설/1/가.txt",
            "소설/2/나.txt",
            "소설/3/다.txt",
            "소설/4/라.txt",
            "소설/5/마.txt",
            "밖/바.txt",
        ],
    );
    add(&world, "소설");
    add(&world, "밖");
    rename(&world, "밖", "소설/밖");
    assert_eq!(answer(&world, KEEP), 1);

    rename(&world, "소설", "장편");
    assert_eq!(asked(&world), ["소설 → 장편"]);
    assert_eq!(answer(&world, CHANGE), 1);

    let mut shelf = vec!["밖: 바".to_owned(), "장편: ".to_owned()];
    shelf.extend(["1: 가", "2: 나", "3: 다", "4: 라", "5: 마"].map(|line| format!("장편/{line}")));
    shelf.push("-: ".to_owned());
    assert_eq!(tree(&world), shelf);
    assert_eq!(missing(&world), Vec::<String>::new());
    assert_eq!(check(&world), FolderCheck::default());
}

#[test]
fn case_26_folder_added_again_under_its_new_name_becomes_one() {
    for keep in [CHANGE, KEEP] {
        let world = World::new();
        let text = story("달", "하나");
        write_all(&world, &["소설/판타지/별.txt"]);
        world.write("소설/달.txt", &text);
        add(&world, "소설");
        let moon = book(&world, "달");
        world.open(moon);
        finish_jobs(&world.jobs);
        stop_at(&world, moon, byte_of(&text, "달 900번째"));
        world.mark(moon, 7);
        rename(&world, "소설", "장편");
        assert_eq!(add(&world, "장편").added, 2);
        assert_eq!(world.books().len(), 4);

        assert_eq!(asked(&world), ["소설 → 장편"]);
        assert_eq!(answer(&world, keep), 1);

        let name = if keep { "소설" } else { "장편" };
        let shelf = [
            format!("{name}: 달"),
            format!("{name}/판타지: 별"),
            "-: ".to_owned(),
        ];
        assert_eq!(tree(&world), shelf);
        assert_eq!(world.books().len(), 2);
        assert_eq!(book(&world, "달"), moon);
        assert_eq!(world.marks(moon), [7]);
        let (ready, _events) = world.open(moon);
        assert_eq!(shown(&ready), byte_of(&text, "달 900번째"));
    }
}

/// 다시 추가한 뒤 새 자리의 책을 읽었으면 그 책이 남는다. 둘 다 읽었으면 둘 다 남는다.
#[test]
fn case_26_read_books_are_never_dropped() {
    let world = World::new();
    write_all(&world, &["소설/달.txt", "소설/별.txt", "소설/해.txt"]);
    add(&world, "소설");
    let old = ["달", "별", "해"].map(|title| book(&world, title));
    world.save_position(old[0], 3);
    rename(&world, "소설", "장편");
    add(&world, "장편");
    let new = [BookId(4), BookId(5), BookId(6)];
    world.save_position(new[0], 6);
    world.save_position(new[1], 9);

    assert_eq!(answer(&world, CHANGE), 1);

    let read = world.sql(|conn| {
        let mut statement = conn
            .prepare(
                "SELECT book.id, byte FROM book
                 LEFT JOIN reading_position ON book_id = book.id ORDER BY book.id",
            )
            .unwrap();
        let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)));
        rows.unwrap()
            .map(Result::unwrap)
            .collect::<Vec<(i64, Option<i64>)>>()
    });
    assert_eq!(
        read,
        [
            (old[0].0, Some(3)),
            (old[2].0, None),
            (new[0].0, Some(6)),
            (new[1].0, Some(9)),
        ]
    );
    assert_eq!(missing(&world), ["달"], "둘 다 읽은 책은 건드리지 않는다");
    assert_eq!(tree(&world), ["장편: 달, 달, 별, 해", "-: "]);
}

#[test]
fn case_27_cancelled_or_cut_search_finds_nothing() {
    let world = World::new();
    write_all(&world, &["소설/달.txt", "하나/표지.png", "둘/표지.png"]);
    add(&world, "소설");
    rename(&world, "소설", "장편");
    let within = |folders, time_is_up: &dyn Fn() -> bool, cancel: &Cancel| {
        let limits = Limits {
            folders,
            time_is_up,
            same_drive,
        };
        let check = check_within(&world.reader.dbs, cancel, &limits).unwrap();
        check.map(|check| (check.moved.len(), check.lost.len()))
    };

    let cancel = Cancel::default();
    assert_eq!(within(3, &|| false, &cancel), Some((1, 1)));
    assert_eq!(
        within(2, &|| false, &cancel),
        Some((0, 1)),
        "다 보지 못했다"
    );
    // 어디에서 시간이 다 되어도 다 보지 못했으면 알리지 않는다.
    let enough = (1..100)
        .find(|turns| {
            let asked = std::cell::Cell::new(0);
            let up = || {
                asked.set(asked.get() + 1);
                asked.get() > *turns
            };
            within(3, &up, &cancel).unwrap().0 == 1
        })
        .unwrap();
    assert!(enough > 5, "{enough}번 보고 정했다");

    // 책을 열거나 앱을 닫으면 묶음을 버려 취소한다.
    let jobs = world.jobs.group();
    let reader = std::sync::Arc::clone(&world.reader);
    let checking = jobs.spawn(move |cancel| {
        while !cancel.is_cancelled() {
            std::thread::yield_now();
        }
        check_folders(&reader.dbs, cancel).unwrap()
    });
    drop(jobs);
    assert_eq!(checking.join().unwrap(), None);
}

#[test]
fn case_28_one_moved_file_is_not_a_moved_folder() {
    let world = World::new();
    write_all(&world, &["소설/달.txt", "소설/별.txt", "옆/해.txt"]);
    add(&world, "소설");
    rename(&world, "소설/달.txt", "옆/달.txt");

    assert_eq!(check(&world), FolderCheck::default());
    assert_eq!(missing(&world), ["달"]);
    rename(&world, "소설/별.txt", "옆/별.txt");
    assert_eq!(check(&world), FolderCheck::default(), "폴더는 남아 있다");
}

/// 80% 넘게 맞아야 한다. 스무 권이면 세 권까지 달라도 된다.
#[test]
fn a_few_changed_files_do_not_hide_the_folder() {
    for (count, changed, found) in [(20, 3, true), (20, 4, false), (5, 1, false), (2, 1, false)] {
        let world = World::new();
        let files: Vec<String> = (1..=count)
            .map(|number| format!("소설/{number:02}.txt"))
            .collect();
        write_all(
            &world,
            &files.iter().map(String::as_str).collect::<Vec<_>>(),
        );
        add(&world, "소설");
        for file in &files[..changed] {
            world.write(file, "고쳤다.");
        }
        rename(&world, "소설", "장편");
        assert_eq!(
            check(&world).moved.len(),
            usize::from(found),
            "{count}권 중 {changed}권"
        );
    }
}

#[test]
fn hidden_and_deep_folders_are_not_searched() {
    let world = World::new();
    write_all(&world, &["소설/달.txt"]);
    add(&world, "소설");
    fs::create_dir_all(world.path("하나/둘/셋")).unwrap();
    rename(&world, "소설", "하나/둘/셋/소설");
    assert_eq!(asked(&world), Vec::<String>::new());
    rename(&world, "하나/둘/셋/소설", "하나/소설");
    assert_eq!(asked(&world), ["소설 → 하나/소설"]);
    rename(&world, "하나/소설", "$Recycle.Bin");
    assert_eq!(asked(&world), Vec::<String>::new());
}

/// 새 자리가 이미 등록한 다른 폴더인데 그 묶음의 책이 거기 없으면 이름을 돌려 쓴 것이다.
#[test]
fn folder_that_took_over_another_name_is_not_asked() {
    let world = World::new();
    write_all(&world, &["가/달.txt", "나/별.txt"]);
    add(&world, "가");
    add(&world, "나");
    rename(&world, "가", "옛 가");
    rename(&world, "나", "가");

    assert_eq!(asked(&world), Vec::<String>::new());
    assert_eq!(tree(&world), ["가: 달", "나: 별", "-: "]);
}

#[test]
fn swapped_folders_and_books_with_the_same_names_change_places_together() {
    let world = World::new();
    write_all(&world, &["가/1.txt", "나/1.txt"]);
    add(&world, "가");
    add(&world, "나");
    let [a, b] = ["가", "나"].map(|title| group(&world, title));
    let [from_a, from_b] = ["가", "나"].map(|name| world.path(name));
    let one = |group, from, to| FolderMove {
        group,
        from,
        to,
        keep: false,
    };
    rename(&world, "가", "잠깐");
    rename(&world, "나", "가");
    rename(&world, "잠깐", "나");

    let moves = [one(a, &from_a, &from_b), one(b, &from_b, &from_a)];
    edit(&world, |store| {
        store.move_folders(&moves, &SameFiles::new())
    })
    .unwrap();

    let view = world.reader.library(LibrarySort::Added).unwrap();
    let names: Vec<_> = view
        .groups
        .iter()
        .map(|row| (row.group, row.title.expose().as_str()))
        .collect();
    assert_eq!(names, [(b, "가"), (a, "나")]);
    // 책은 바꾼 자리의 파일을 가리키고 크기와 수정 시각이 맞는다.
    let files = edit(&world, |store| store.shelf_files()).unwrap();
    assert_eq!(files.len(), 2);
    for file in files {
        assert_eq!(Stamp::read(&file.path).ok(), file.stamp);
    }
}

/// 사용자가 넣거나 뺀 책의 자리는 그대로고 경로만 바뀐다. 작품과 서재에서 뺀 책도 새 자리를 따른다.
#[test]
fn books_stay_where_the_user_put_them() {
    let world = World::new();
    write_all(
        &world,
        &[
            "소설/달.txt",
            "소설/별.txt",
            "소설/해.txt",
            "소설/강 1.txt",
            "소설/강 2.txt",
        ],
    );
    add(&world, "소설");
    let [moon, star, sun] = ["달", "별", "해"].map(|title| book(&world, title));
    make_work(&world, "강", &["강 1", "강 2"]);
    edit(&world, |store| store.create_group("밤", &[moon])).unwrap();
    edit(&world, |store| store.take_out_of_group(&[star])).unwrap();
    edit(&world, |store| store.remove(sun, false)).unwrap();

    rename(&world, "소설", "장편");
    assert_eq!(answer(&world, CHANGE), 1);

    let shelf = ["밤: 달", "장편: 강 2권", "-: 별"];
    assert_eq!(tree(&world), shelf);
    assert_eq!(item(&world, "별").folder_group, Some(group(&world, "장편")));
    assert_eq!(missing(&world), Vec::<String>::new());
    let again = add(&world, "장편");
    assert_eq!((again.added, again.existing), (1, 4), "뺀 책은 뺀 채였다");
    assert_eq!(book(&world, "해"), sun);
}

/// 저장하다 실패하면 하나도 바뀌지 않는다.
#[test]
fn failed_change_leaves_every_row() {
    let world = World::new();
    write_all(&world, &["소설/판타지/별.txt", "소설/달.txt"]);
    add(&world, "소설");
    rename(&world, "소설", "장편");
    add(&world, "장편");
    let moved = check(&world).moved.remove(0);
    let before = rows(&world);
    for broken in [
        "BEFORE DELETE ON shelf_group",
        "BEFORE DELETE ON book",
        "BEFORE UPDATE OF path ON book_path WHEN new.path LIKE '%별.txt'",
    ] {
        world.run(&format!(
            "CREATE TRIGGER broken {broken} BEGIN SELECT RAISE(ABORT, '실패'); END"
        ));
        assert!(
            world
                .reader
                .move_folders(&[(moved.clone(), CHANGE)])
                .is_err(),
            "{broken}"
        );
        world.run("DROP TRIGGER broken");
        assert_eq!(rows(&world), before, "{broken}");
    }
    assert_eq!(apply(&world, &[(moved, CHANGE)]), 1);
}

/// 묻는 동안 폴더가 또 바뀌거나 돌아왔거나 묶음을 풀었으면 아무것도 바꾸지 않는다.
#[test]
fn answer_that_came_too_late_changes_nothing() {
    let world = World::new();
    write_all(&world, &["소설/달.txt", "여행/별.txt"]);
    add(&world, "소설");
    add(&world, "여행");
    rename(&world, "소설", "장편");
    let moved = check(&world).moved.remove(0);
    let before = rows(&world);

    rename(&world, "장편", "단편");
    assert_eq!(apply(&world, &[(moved.clone(), CHANGE)]), 0);
    assert_eq!(asked(&world), ["소설 → 단편"]);
    rename(&world, "단편", "소설");
    assert_eq!(apply(&world, &[(moved.clone(), CHANGE)]), 0);
    assert_eq!(check(&world), FolderCheck::default());
    assert_eq!(rows(&world), before);

    rename(&world, "소설", "장편");
    rename(&world, "여행", "길");
    let moved = check(&world).moved;
    let novels = group(&world, "소설");
    edit(&world, |store| store.dissolve_group(novels)).unwrap();
    let answers: Vec<_> = moved.into_iter().map(|each| (each, CHANGE)).collect();
    assert_eq!(apply(&world, &answers), 1, "나머지는 바꾼다");
    assert_eq!(tree(&world), ["길: 별", "-: 달"]);
}

/// 견준 뒤 저장소에 쓰기 직전에 묶음이 풀려도 그 책의 경로를 건드리지 않는다.
#[test]
fn group_dissolved_just_before_the_write_is_skipped() {
    let world = World::new();
    write_all(&world, &["소설/달.txt"]);
    add(&world, "소설");
    rename(&world, "소설", "장편");
    let moved = check(&world).moved.remove(0);
    let reader = std::sync::Arc::clone(&world.reader);
    let novels = moved.group;
    *world.reader.dbs.gap.lock().unwrap() = Some(Gap {
        thread: std::thread::current().id(),
        skip: 0,
        work: Box::new(move || {
            reader
                .dbs
                .store
                .lock()
                .unwrap()
                .dissolve_group(novels)
                .unwrap();
        }),
    });

    assert_eq!(apply(&world, &[(moved, CHANGE)]), 0);
    assert_eq!(missing(&world), ["달"]);
    assert_eq!(tree(&world), ["-: 달"]);
}

/// 읽고 있는 책도 새 자리에서 이어 읽고, 읽던 곳을 저장한다.
#[test]
fn book_being_read_goes_on_from_the_new_place() {
    let world = World::new();
    fs::create_dir(world.path("소설")).unwrap();
    world.write("소설/달.txt", &story("달", "하나"));
    add(&world, "소설");
    let (ready, _events) = world.open(book(&world, "달"));
    finish_jobs(&world.jobs);
    let first = || world.reader.segment(ready.session, 0, Direction::Next);
    rename(&world, "소설", "장편");
    assert!(first().is_err(), "옛 자리에는 파일이 없다");

    assert_eq!(answer(&world, CHANGE), 1);

    assert_eq!(first().unwrap().unwrap().range, ready.segment.range);
}

/// 다시 추가한 폴더의 책을 읽는 중에 합쳐도 남은 책으로 이어 읽는다.
#[test]
fn absorbed_book_being_read_becomes_the_one_that_is_left() {
    let world = World::new();
    fs::create_dir(world.path("소설")).unwrap();
    world.write("소설/달.txt", &story("달", "하나"));
    add(&world, "소설");
    let old = book(&world, "달");
    rename(&world, "소설", "장편");
    add(&world, "장편");
    // 확인이 끝나기 전이라 새 책에는 아직 기록이 없다.
    let held = world.hold_jobs();
    let (ready, _events) = world.open(BookId(2));
    // 연 것만으로 적힌 기록을 지워 넣어 두기만 한 책으로 만든다.
    world.run("DELETE FROM reading_position; UPDATE book SET file_id = NULL, aux_hash = NULL");

    assert_eq!(answer(&world, CHANGE), 1);
    assert_eq!(world.reader.book(ready.session), Some(old));
    drop(held);
    finish_jobs(&world.jobs);

    let first = world.reader.segment(ready.session, 0, Direction::Next);
    assert_eq!(first.unwrap().unwrap().range, ready.segment.range);
    assert_eq!(world.books().len(), 1);
    assert_eq!(world.reader.book(ready.session), Some(old));
}

#[test]
fn picked_folder_is_compared_before_it_is_used() {
    let world = World::new();
    write_all(
        &world,
        &["소설/달.txt", "소설/별.txt", "소설/해.txt", "옆/강.txt"],
    );
    add(&world, "소설");
    assert_eq!(pick(&world, "소설", "옆"), PickedFolder::InPlace);
    fs::create_dir_all(world.path("먼/곳/아주")).unwrap();
    rename(&world, "소설", "먼/곳/아주/소설");

    assert_eq!(pick(&world, "소설", "옆"), PickedFolder::NoBooks);
    assert_eq!(pick(&world, "소설", "없는 폴더"), PickedFolder::NoBooks);
    let PickedFolder::Found(same) = pick(&world, "소설", "먼/곳/아주/소설/") else {
        panic!("같은 폴더를 알아보지 못했다");
    };
    assert_eq!(
        (same.loose, same.into.unwrap().expose().as_str()),
        (None, "아주")
    );

    // 수정 시각이 바뀌는 방법으로 옮겼다.
    for name in ["달", "별"] {
        world.write(&format!("먼/곳/아주/소설/{name}.txt"), "다시 저장했다.");
    }
    fs::remove_file(world.path("먼/곳/아주/소설/해.txt")).unwrap();
    let PickedFolder::Found(loose) = pick(&world, "소설", "먼/곳/아주/소설") else {
        panic!("이름이 같은 책을 찾지 못했다");
    };
    assert_eq!(
        loose.loose,
        Some(Loose {
            linked: 2,
            total: 3
        })
    );
    // 물어본 뒤에 이을 책이 줄었으면 바꾸지 않는다.
    let file = world.path("먼/곳/아주/소설/별.txt");
    fs::rename(&file, world.path("별.txt")).unwrap();
    assert_eq!(apply(&world, &[(loose.clone(), CHANGE)]), 0);
    fs::rename(world.path("별.txt"), &file).unwrap();
    assert_eq!(apply(&world, &[(loose, CHANGE)]), 1);
    assert_eq!(missing(&world), ["해"]);
    assert_eq!(tree(&world), ["소설: 달, 별, 해", "-: "]);
}

/// 케이스 29. 오류를 적거나 값을 찍어도 경로와 폴더 이름이 나오지 않는다.
#[test]
fn case_29_debug_output_has_no_names() {
    let world = World::new();
    write_all(&world, &["소설/달.txt"]);
    add(&world, "소설");
    rename(&world, "소설", "장편");
    let printed = format!("{:?} {:?}", check(&world), pick(&world, "소설", "장편"));
    for name in ["소설", "장편", "novels"] {
        assert!(!printed.contains(name), "{printed}");
    }
}

/// [유지]로 밖에 보이는 폴더의 아래로 원래 위 폴더를 옮겨도 서재에서 사라지지 않는다.
#[test]
fn folders_never_end_up_inside_each_other() {
    let world = World::new();
    write_all(&world, &["가/나/달.txt", "가/별.txt"]);
    add(&world, "가");
    rename(&world, "가/나", "나");
    let PickedFolder::Found(moved) = pick(&world, "나", "나") else {
        panic!("고른 폴더를 알아보지 못했다");
    };
    assert_eq!(apply(&world, &[(moved, KEEP)]), 1);
    assert_eq!(tree(&world), ["가: 별", "가/나: 달", "-: "]);
    rename(&world, "가", "나/가");

    assert_eq!(answer(&world, CHANGE), 1);

    assert_eq!(tree(&world), ["나: 달", "나/가: 별", "-: "]);
}

/// `World::add`는 경로를 그대로 키로 적는다. 폴더 추가가 같은 파일로 알아보게 앱이 적는 키로 바꾼다.
fn write_keys(world: &World) {
    world.sql(|conn| {
        let mut select = conn.prepare("SELECT path FROM book_path").unwrap();
        let paths = select.query_map([], |row| row.get(0)).unwrap();
        for path in paths.collect::<Result<Vec<String>, _>>().unwrap() {
            let key = folder_key(Path::new(&path)).unwrap();
            let sql = "UPDATE book_path SET path_key = ?1 WHERE path = ?2";
            conn.execute(sql, [&key, &path]).unwrap();
        }
    });
}

/// 폴더를 훑는 도중에 상한에 걸려도 넣은 책은 폴더의 묶음에 든다. 100개마다 넣으므로 10,100번째에 걸린다.
#[test]
fn books_added_before_the_limit_are_grouped() {
    let world = World::new();
    fs::create_dir(world.path("소설")).unwrap();
    for number in 1..=10_100 {
        fs::write(world.path(&format!("소설/{number:05}.txt")), TEXT).unwrap();
    }

    let intake = add(&world, "소설");

    assert_eq!(intake.limit, Some(super::FolderLimit::Count));
    assert_eq!(super::grouped_books(&world), 10_000);
}

#[test]
fn book_with_several_paths_goes_to_the_folder_of_its_primary_path() {
    let world = World::new();
    write_all(&world, &["가/달.txt", "나/별.txt"]);
    let moon = world.add("나/달.txt", TEXT);
    fs::remove_file(world.path("가/달.txt")).unwrap();
    world.write("가/달.txt", TEXT);
    world.add_path(moon, "가/달.txt", false);
    write_all(&world, &["가/해.txt"]);
    write_keys(&world);

    add(&world, "가");
    assert_eq!(
        tree(&world),
        ["가: 달, 해", "-: "],
        "나는 아직 묶음이 아니다"
    );
    add(&world, "나");
    assert_eq!(tree(&world), ["가: 해", "나: 달, 별", "-: "]);
}

#[test]
fn removed_files_do_not_decide_the_folder_of_a_work() {
    let world = World::new();
    write_all(&world, &["가/강 1.txt", "가/강 2.txt", "나/강 3.txt"]);
    for file in ["가/강 1.txt", "가/강 2.txt", "나/강 3.txt"] {
        world.add(file, TEXT);
    }
    write_keys(&world);
    make_work(&world, "강", &["강 1", "강 2", "강 3"]);
    let third = world.sql(|conn| {
        let sql = "SELECT id FROM book WHERE title = '강 3'";
        BookId(conn.query_row(sql, [], |row| row.get(0)).unwrap())
    });
    edit(&world, |store| store.remove(third, false)).unwrap();

    add(&world, "가");

    assert_eq!(tree(&world), ["가: 강 2권", "-: "]);
}

/// 아무것도 바뀌지 않은 폴더는 저장소를 한 번만 읽고 책을 보지 않는다.
#[test]
fn unchanged_folders_cost_one_look_each() {
    let world = World::new();
    write_all(&world, &["소설/달.txt"]);
    add(&world, "소설");
    world.run("ALTER TABLE book_path RENAME TO hidden_path");

    let check = check_folders(&world.reader.dbs, &Cancel::default());

    assert_eq!(check.unwrap(), Some(FolderCheck::default()));
    world.run("ALTER TABLE hidden_path RENAME TO book_path");
    let unknown: Result<_, StoreError> =
        find_folder(&world.reader.dbs, GroupId(99), &world.path("소설"));
    assert_eq!(unknown.unwrap(), PickedFolder::InPlace);
}

fn picked(world: &World, title: &str, folder: &str) -> MovedFolder {
    match pick(world, title, folder) {
        PickedFolder::Found(moved) => moved,
        other => panic!("고른 폴더를 알아보지 못했다: {other:?}"),
    }
}

/// 책마다 번호와 저장한 위치.
fn positions(world: &World) -> Vec<(BookId, Option<i64>)> {
    world.sql(|conn| {
        let sql = "SELECT book.id, byte FROM book
                   LEFT JOIN reading_position ON book_id = book.id ORDER BY book.id";
        let mut statement = conn.prepare(sql).unwrap();
        let rows = statement.query_map([], |row| Ok((BookId(row.get(0)?), row.get(1)?)));
        rows.unwrap().map(Result::unwrap).collect()
    })
}

/// 책의 경로마다 폴더와 파일 이름, 주 경로인지.
fn paths(world: &World, book: BookId) -> Vec<(PathBuf, bool)> {
    world.sql(|conn| {
        let sql = "SELECT path, is_primary FROM book_path WHERE book_id = ?1 ORDER BY path";
        let mut statement = conn.prepare(sql).unwrap();
        let rows = statement.query_map([book.0], |row| {
            Ok((PathBuf::from(row.get::<_, String>(0)?), row.get(1)?))
        });
        rows.unwrap().map(Result::unwrap).collect()
    })
}

/// 다른 드라이브로 옮기고 거기서 이미 추가한 폴더도 사용자가 고르면 잇는다. 스스로 찾을 때는 묻지 않는다.
#[test]
fn folder_added_on_another_drive_is_followed_only_when_it_is_picked() {
    let world = World::new();
    write_all(&world, &["소설/달.txt", "소설/별.txt", "소설/해.txt"]);
    add(&world, "소설");
    let old = ["달", "별", "해"].map(|title| book(&world, title));
    world.save_position(old[0], 3);
    world.mark(old[0], 5);
    edit(&world, |store| store.create_group("밤", &[old[1]])).unwrap();
    rename(&world, "소설", "장편");
    add(&world, "장편");
    let (new_moon, new_sun) = (BookId(4), BookId(6));
    world.save_position(new_moon, 6);
    world.save_position(new_sun, 9);
    // 시험하는 PC에 드라이브가 하나뿐이어도 된다.
    let another_drive = |_: &Path, _: &Path| false;
    let limits = Limits {
        folders: 100,
        time_is_up: &|| false,
        same_drive: another_drive,
    };
    let check = check_within(&world.reader.dbs, &Cancel::default(), &limits);
    let check = check.unwrap().unwrap();
    assert_eq!((check.moved, check.lost.len()), (vec![], 1));

    let moved = picked(&world, "소설", "장편");
    let (folders, files) =
        edit(&world, |store| Ok((store.folders()?, store.shelf_files()?))).unwrap();
    assert!(still_moved(
        &moved,
        &folders,
        &files,
        &Joins::default(),
        another_drive
    ));
    assert_eq!(apply(&world, &[(moved, CHANGE)]), 1);

    assert_eq!(tree(&world), ["밤: 별", "장편: 달, 달, 해", "-: "]);
    assert_eq!(
        positions(&world),
        [
            (old[0], Some(3)),
            (old[1], None),
            (new_moon, Some(6)),
            (new_sun, Some(9)),
        ],
        "읽은 책은 모두 남는다"
    );
    assert_eq!(world.marks(old[0]), [5]);
    assert_eq!(missing(&world), ["달"]);
}

/// 다른 폴더가 쓰던 이름으로 바꾼 폴더도 사용자가 고르면 잇는다. 그 이름을 쓰던 묶음의 책은 함께 남는다.
#[test]
fn folder_that_took_over_another_name_is_followed_when_it_is_picked() {
    for keep in [CHANGE, KEEP] {
        let world = World::new();
        write_all(&world, &["가/달.txt", "가/1.txt", "나/별.txt", "나/1.txt"]);
        add(&world, "가");
        let moon = book(&world, "달");
        add(&world, "나");
        let star = book(&world, "별");
        world.save_position(moon, 3);
        world.save_position(star, 6);
        world.mark(moon, 4);
        rename(&world, "가", "옛 가");
        rename(&world, "나", "가");
        let before = positions(&world);

        assert_eq!(asked(&world), Vec::<String>::new());
        assert_eq!(apply(&world, &[(picked(&world, "나", "가"), keep)]), 1);

        let name = if keep { "나" } else { "가" };
        assert_eq!(
            tree(&world),
            [format!("{name}: 1, 1, 달, 별"), "-: ".into()]
        );
        assert_eq!(positions(&world), before);
        assert_eq!(world.marks(moon), [4]);
        assert_eq!(paths(&world, star), [(world.path("가/별.txt"), true)]);
        assert_eq!(paths(&world, moon), [(world.path("가/달.txt"), true)]);
    }
}

/// 고른 폴더가 묶음의 하위였거나 상위여도 두 묶음의 책이 모두 보인다.
#[test]
fn picked_folder_can_be_the_one_above_or_below() {
    for keep in [CHANGE, KEEP] {
        let world = World::new();
        write_all(&world, &["가/나/달.txt", "가/별.txt"]);
        add(&world, "가");
        rename(&world, "가/나", "나");
        assert_eq!(apply(&world, &[(picked(&world, "나", "나"), KEEP)]), 1);
        assert_eq!(tree(&world), ["가: 별", "가/나: 달", "-: "]);
        rename(&world, "가/별.txt", "나/별.txt");
        fs::remove_dir(world.path("가")).unwrap();
        assert_eq!(apply(&world, &[(picked(&world, "가", "나"), keep)]), 1);
        let name = if keep { "가" } else { "나" };
        assert_eq!(tree(&world), [format!("{name}: 달, 별"), "-: ".into()]);
        assert_eq!(missing(&world), Vec::<String>::new());

        let world = World::new();
        write_all(&world, &["가/나/달.txt", "가/다/해.txt", "가/별.txt"]);
        add(&world, "가");
        rename(&world, "가/나/달.txt", "가/달.txt");
        fs::remove_dir(world.path("가/나")).unwrap();
        assert_eq!(apply(&world, &[(picked(&world, "나", "가"), keep)]), 1);
        let name = if keep { "나" } else { "가" };
        let shelf = [
            format!("{name}: 달, 별"),
            format!("{name}/다: 해"),
            "-: ".into(),
        ];
        assert_eq!(tree(&world), shelf);
        assert_eq!(missing(&world), Vec::<String>::new());
    }
}

/// 수정 시각이 바뀌는 방법으로 옮기고 거기서 이미 추가했으면, 글이 같은 책만 합치고 그 수만 알린다.
#[test]
fn only_books_with_the_same_text_join_the_ones_added_there() {
    let world = World::new();
    let names = ["달", "별", "해", "강"];
    let files = names.map(|name| format!("소설/{name}.txt"));
    write_all(&world, &files.each_ref().map(String::as_str));
    add(&world, "소설");
    let [moon, star, sun, river] = names.map(|title| book(&world, title));
    for each in [moon, star, sun] {
        read(&world, each, 3);
    }
    let texts = names.map(|name| fs::read(world.path(&format!("소설/{name}.txt"))).unwrap());
    fs::remove_dir_all(world.path("소설")).unwrap();
    fs::create_dir(world.path("장편")).unwrap();
    for (name, text) in names.iter().zip(texts) {
        world.write(
            &format!("장편/{name}.txt"),
            std::str::from_utf8(&text).unwrap(),
        );
    }
    world.write("장편/별.txt", "다른 글이다.");
    add(&world, "장편");
    // 추가한 뒤에 바뀐 파일은 무엇인지 모른다.
    let sun_text = fs::read_to_string(world.path("장편/해.txt")).unwrap();
    world.write("장편/해.txt", &sun_text);

    let moved = picked(&world, "소설", "장편");
    let one = Loose {
        linked: 1,
        total: 4,
    };
    assert_eq!((moved.loose, moved.joined), (Some(one), true));
    assert_eq!(apply(&world, &[(moved, CHANGE)]), 1);

    // 연 적 없는 강은 견줄 것이 없어 둘 다 남는다.
    assert_eq!(missing(&world), ["강", "별", "해"]);
    let shelf = ["장편: 강, 강, 달, 별, 별, 해, 해", "-: "];
    assert_eq!(tree(&world), shelf);
    assert_eq!(paths(&world, moon), [(world.path("장편/달.txt"), true)]);
    assert_eq!(world.marks(moon), [3]);
    assert_eq!(paths(&world, river), [(world.path("소설/강.txt"), true)]);
}

/// 앞부분만 같은 글도 다른 글이다.
#[test]
fn texts_that_differ_only_near_the_end_stay_apart() {
    let world = World::new();
    let long = "긴 이야기가 이어진다. ".repeat(5_000);
    for (folder, end) in [("가", "끝 하나."), ("나", "끝 둘은.")] {
        fs::create_dir(world.path(folder)).unwrap();
        world.write(&format!("{folder}/1.txt"), &format!("{long}{end}"));
    }
    same_time(&world, "가/1.txt", "나/1.txt");
    add(&world, "가");
    let first = book(&world, "1");
    read(&world, first, 3);
    add(&world, "나");
    fs::create_dir_all(world.path("먼/곳/아주")).unwrap();
    rename(&world, "가", "먼/곳/아주/가");

    let moved = picked(&world, "가", "나");
    assert_eq!(apply(&world, &[(moved, CHANGE)]), 1);

    assert_eq!(tree(&world), ["나: 1, 1", "-: "]);
    assert_eq!(paths(&world, first), [(world.path("가/1.txt"), true)]);
}

/// 겹친 책을 합쳐도 사용자가 넣거나 뺀 자리가 남는다. 둘 다 정했으면 남는 책의 것이다.
#[test]
fn place_the_user_chose_outlives_the_merge() {
    for read_new in [false, true] {
        let world = World::new();
        write_all(
            &world,
            &["소설/달.txt", "소설/별.txt", "소설/해.txt", "소설/강.txt"],
        );
        add(&world, "소설");
        let old = ["강", "달", "별", "해"].map(|title| book(&world, title));
        if !read_new {
            for each in old {
                read(&world, each, 3);
            }
        }
        rename(&world, "소설", "장편");
        add(&world, "장편");
        let new = [BookId(5), BookId(6), BookId(7), BookId(8)];
        let (gone, left) = if read_new { (old, new) } else { (new, old) };
        if read_new {
            for each in new {
                read(&world, each, 3);
            }
        }
        edit(&world, |store| store.create_group("밤", &[gone[1]])).unwrap();
        edit(&world, |store| store.take_out_of_group(&[gone[2]])).unwrap();
        edit(&world, |store| store.create_group("낮", &[left[3]])).unwrap();
        edit(&world, |store| store.take_out_of_group(&[gone[3]])).unwrap();

        assert_eq!(answer(&world, CHANGE), 1);

        assert_eq!(tree(&world), ["낮: 해", "밤: 달", "장편: 강", "-: 별"]);
        assert_eq!(
            ["강", "달", "별", "해"].map(|title| book(&world, title)),
            left
        );
        add(&world, "장편");
        assert_eq!(tree(&world), ["낮: 해", "밤: 달", "장편: 강", "-: 별"]);
    }
}

#[test]
fn folder_that_is_already_on_the_shelf_is_told() {
    let world = World::new();
    write_all(&world, &["소설/달.txt"]);
    add(&world, "소설");
    rename(&world, "소설", "장편");
    assert!(!check(&world).moved[0].joined);
    assert!(!picked(&world, "소설", "장편").joined);
    add(&world, "장편");
    assert!(check(&world).moved[0].joined);
    assert!(picked(&world, "소설", "장편").joined);
}

/// 글이 같아도, 그 자리의 이름을 쓰던 다른 폴더의 책은 지우지 않는다. 그 책의 파일은 다른 곳에 있다.
#[test]
fn books_of_the_folder_that_had_the_name_stay() {
    let world = World::new();
    write_all(&world, &["가/1.txt", "나/1.txt"]);
    add(&world, "가");
    let first = book(&world, "1");
    add(&world, "나");
    let second = BookId(2);
    read(&world, second, 3);
    rename(&world, "가", "옛 가");
    rename(&world, "나", "가");

    assert_eq!(apply(&world, &[(picked(&world, "나", "가"), CHANGE)]), 1);

    assert_eq!(tree(&world), ["가: 1, 1", "-: "]);
    assert_eq!(paths(&world, first), [(world.path("가/1.txt"), true)]);
    assert_eq!(world.marks(second), [3]);
}

/// 두 폴더의 책이 모두 한 곳에 있으면 어느 것이 옮겨졌는지 모른다.
#[test]
fn two_folders_that_lead_to_one_place_are_not_asked() {
    let world = World::new();
    write_all(&world, &["가/달.txt"]);
    copy_all(&world.path("가"), &world.path("나"));
    add(&world, "가");
    add(&world, "나");
    rename(&world, "가", "다");
    fs::remove_dir_all(world.path("나")).unwrap();

    assert_eq!(asked(&world), Vec::<String>::new());
    assert_eq!(lost(&world), 2);
}

/// 옮긴 뒤 새 자리에서 다시 추가한 책을 읽었으면, 작품의 자리도 그 책이 이어받는다.
#[test]
fn work_keeps_its_volume_when_the_book_becomes_the_new_one() {
    let world = World::new();
    write_all(&world, &["소설/강 1.txt", "소설/강 2.txt"]);
    add(&world, "소설");
    make_work(&world, "강", &["강 1", "강 2"]);
    rename(&world, "소설", "장편");
    add(&world, "장편");
    let new = book(&world, "강 1");
    world.save_position(new, 6);

    assert_eq!(answer(&world, CHANGE), 1);

    assert_eq!(tree(&world), ["장편: 강 2권", "-: "]);
    let view = world.reader.library(LibrarySort::Title).unwrap();
    let work = view.items[0].work.as_ref().unwrap();
    assert_eq!(work.volumes[0].item.book, new);
}

/// 새 자리의 파일이 전과 다르면 같은 책으로 보지 않는다.
#[test]
fn changed_file_is_not_merged_into_the_old_book() {
    let world = World::new();
    let names = ["강", "달", "별", "산", "해", "숲"];
    write_all(
        &world,
        &names
            .map(|name| format!("소설/{name}.txt"))
            .each_ref()
            .map(String::as_str),
    );
    add(&world, "소설");
    let moon = book(&world, "달");
    world.save_position(moon, 3);
    rename(&world, "소설", "장편");
    world.write("장편/달.txt", "다시 저장했다.");
    add(&world, "장편");

    assert_eq!(answer(&world, CHANGE), 1);

    assert_eq!(tree(&world), ["장편: 강, 달, 달, 별, 산, 숲, 해", "-: "]);
    assert_eq!(missing(&world), ["달"]);
    assert_eq!(paths(&world, moon), [(world.path("소설/달.txt"), true)]);
}

/// 서재에서 뺀 책의 파일을 새 자리에서 다시 넣었으면, 합친 책은 서재에 보인다.
#[test]
fn removed_book_comes_back_when_its_file_was_added_again() {
    let world = World::new();
    write_all(&world, &["소설/달.txt", "소설/별.txt"]);
    add(&world, "소설");
    let moon = book(&world, "달");
    read(&world, moon, 3);
    edit(&world, |store| store.remove(moon, false)).unwrap();
    rename(&world, "소설", "장편");
    assert_eq!(add(&world, "장편").added, 2);

    assert_eq!(answer(&world, CHANGE), 1);

    assert_eq!(tree(&world), ["장편: 달, 별", "-: "]);
    assert_eq!(book(&world, "달"), moon);
}

/// 책 하나만 먼저 새 자리로 이었으면 두 경로가 하나가 되고, 주 경로가 남는다.
#[test]
fn book_that_was_found_first_keeps_one_primary_path() {
    let world = World::new();
    write_all(&world, &["소설/달.txt", "소설/별.txt"]);
    add(&world, "소설");
    let moon = book(&world, "달");
    world.save_position(moon, 3);
    rename(&world, "소설", "장편");
    let file = world.path("장편/달.txt");
    world.reader.relocate(moon, &file).unwrap();
    assert_eq!(paths(&world, moon).len(), 2);

    assert_eq!(answer(&world, CHANGE), 1);

    assert_eq!(paths(&world, moon), [(file, true)]);
}

/// 새 자리에서 다시 추가할 때 처음 생긴 하위 폴더도 남는다.
#[test]
fn subfolder_that_is_only_in_the_new_place_stays() {
    let world = World::new();
    write_all(&world, &["소설/달.txt"]);
    add(&world, "소설");
    rename(&world, "소설", "장편");
    write_all(&world, &["장편/새 폴더/별.txt"]);
    add(&world, "장편");

    assert_eq!(answer(&world, CHANGE), 1);

    assert_eq!(tree(&world), ["장편: 달", "장편/새 폴더: 별", "-: "]);
}

/// 둘 다 읽어 합치지 못한 책은 옛 자리의 파일이 돌아오면 다시 이어진다.
#[test]
fn book_that_could_not_be_merged_is_known_again_in_its_old_place() {
    let world = World::new();
    write_all(&world, &["소설/달.txt", "소설/별.txt"]);
    add(&world, "소설");
    let moon = book(&world, "달");
    world.save_position(moon, 3);
    rename(&world, "소설", "장편");
    add(&world, "장편");
    world.save_position(BookId(3), 6);
    assert_eq!(answer(&world, CHANGE), 1);
    assert_eq!(missing(&world), ["달"]);

    copy_all(&world.path("장편"), &world.path("소설"));
    let again = add(&world, "소설");

    assert_eq!((again.added, again.existing), (1, 1));
    assert_eq!(missing(&world), Vec::<String>::new());
    assert_eq!(world.books().len(), 4);
}

/// [유지]를 고른 뒤 이름을 되돌리면 서재의 이름과 새 이름이 같다. 경로가 다르므로 다시 묻는다.
#[test]
fn kept_folder_that_got_its_old_name_back_is_asked_with_equal_names() {
    let world = World::new();
    write_all(&world, &["소설/달.txt"]);
    add(&world, "소설");
    rename(&world, "소설", "장편");
    assert_eq!(answer(&world, KEEP), 1);
    rename(&world, "장편", "소설");

    assert_eq!(asked(&world), ["소설 → 소설"]);
    assert_eq!(answer(&world, CHANGE), 1);
    assert_eq!(tree(&world), ["소설: 달", "-: "]);
    assert_eq!(missing(&world), Vec::<String>::new());
}

/// 책을 열고 끝까지 확인한 뒤 `byte`까지 읽고 북마크를 남긴다.
fn read(world: &World, book: BookId, byte: u64) {
    world.open(book);
    finish_jobs(&world.jobs);
    world.save_position(book, byte);
    world.mark(book, i64::try_from(byte).unwrap());
}

/// 두 파일의 수정 시각을 같게 한다.
fn same_time(world: &World, one: &str, other: &str) {
    let time = fs::metadata(world.path(one)).unwrap().modified().unwrap();
    let file = fs::File::options().write(true).open(world.path(other));
    file.unwrap().set_modified(time).unwrap();
}

/// 이름만 같은 다른 폴더를 잘못 골라도, 거기 있던 책이 서재에서 사라지지 않는다.
#[test]
fn wrong_folder_never_hides_the_books_that_were_there() {
    let mut hidden = Vec::new();
    for (keep, same_size, equal_time) in [
        (CHANGE, true, false),
        (CHANGE, false, false),
        (KEEP, true, false),
        (KEEP, false, false),
        // 크기와 수정 시각까지 같은 다른 글.
        (CHANGE, true, true),
        (KEEP, true, true),
    ] {
        let world = World::new();
        for name in ["가", "나"] {
            fs::create_dir(world.path(name)).unwrap();
            for number in 1..=2 {
                let tail = if same_size { "" } else { name };
                let line = if same_size || name == "가" {
                    ""
                } else {
                    "더 긴 글이다. "
                };
                let text = format!("{name} {number}: {line}{TEXT}{tail}");
                world.write(&format!("{name}/{number}.txt"), &text);
            }
        }
        if equal_time {
            for number in 1..=2 {
                let [one, other] = ["가", "나"].map(|name| format!("{name}/{number}.txt"));
                same_time(&world, &one, &other);
            }
        } else {
            world.write("나/3.txt", TEXT);
        }
        add(&world, "가");
        let first = book(&world, "1");
        read(&world, first, 3);
        add(&world, "나");
        fs::create_dir_all(world.path("먼/곳/아주")).unwrap();
        rename(&world, "가", "먼/곳/아주/가");
        // 알리는 것이 없으면 적을 것도 없다.
        if let PickedFolder::Found(moved) = pick(&world, "가", "나") {
            apply(&world, &[(moved, keep)]);
        }

        add(&world, "먼/곳/아주/가");
        let titled = |title: &str| -> Vec<BookId> {
            let view = world.reader.library(LibrarySort::Added).unwrap();
            let items = view.items.iter().filter(|item| title_of(item) == title);
            items.map(|item| item.book).collect()
        };
        for each in titled("1") {
            world.open(each);
            finish_jobs(&world.jobs);
        }
        add(&world, "나");
        let shown: Vec<PathBuf> = edit(&world, |store| store.shelf_files())
            .unwrap()
            .into_iter()
            .filter(|file| paths(&world, file.book).contains(&(file.path.clone(), true)))
            .map(|file| file.path)
            .collect();
        for file in [
            "나/1.txt",
            "나/2.txt",
            "먼/곳/아주/가/1.txt",
            "먼/곳/아주/가/2.txt",
        ] {
            if !shown.contains(&world.path(file)) {
                hidden.push((file, keep, same_size, equal_time));
            }
        }
        assert_eq!(world.marks(first), [3]);
        assert_eq!(
            paths(&world, first)[..]
                .iter()
                .filter(|(_, primary)| *primary)
                .count(),
            1
        );
    }
    assert_eq!(hidden, [], "여는 책이 없는 파일");
}

/// 글이 같아도 둘 다 읽던 책이면 어느 쪽 기록도 지우지 않는다. 새 자리의 책은 확인이 끝나기 전에 닫았다.
#[test]
fn two_read_books_with_the_same_text_both_keep_their_records() {
    let world = World::new();
    write_all(&world, &["소설/달.txt"]);
    add(&world, "소설");
    let old = book(&world, "달");
    read(&world, old, 3);
    rename(&world, "소설", "장편");
    add(&world, "장편");
    let new = BookId(2);
    world.save_position(new, 6);

    assert_eq!(answer(&world, CHANGE), 1);

    assert_eq!(positions(&world), [(old, Some(3)), (new, Some(6))]);
    assert_eq!(world.marks(old), [3]);
}
