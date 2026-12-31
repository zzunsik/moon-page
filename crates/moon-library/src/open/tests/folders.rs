//! 추가한 폴더대로 나뉜 묶음(LIB-04, LIB-13). 실제 폴더를 `add_folder`로 넣는다.

mod moved;

use std::cell::Cell;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc;

use super::{World, byte_of, story};
use crate::intake::{FolderIntake, FolderLimit, add_folder};
use crate::jobs::Cancel;
use crate::open::LibraryItem;
use crate::store::{BookId, GroupId, LibrarySort, Store, StoreError, WorkId};

const TEXT: &str = "바람이 불었다.\n";

/// 파일마다 폴더까지 만든다. 글은 파일마다 다르다.
fn write_all(world: &World, files: &[&str]) {
    for file in files {
        fs::create_dir_all(world.path(file).parent().unwrap()).unwrap();
        world.write(file, &format!("{file}에 {TEXT}"));
    }
}

fn add_at(world: &World, folder: &Path) -> FolderIntake {
    add_folder(&world.reader.dbs, folder, &Cancel::default(), |_| {}).unwrap()
}

fn add(world: &World, folder: &str) -> FolderIntake {
    add_at(world, &world.path(folder))
}

fn edit<T>(
    world: &World,
    work: impl FnOnce(&mut Store) -> Result<T, StoreError>,
) -> Result<T, StoreError> {
    work(&mut world.reader.dbs.store.lock().unwrap())
}

fn title_of(item: &LibraryItem) -> String {
    match &item.work {
        Some(work) => format!("{} {}권", work.title.expose(), work.volumes.len()),
        None => item.title.expose().clone(),
    }
}

/// 묶음마다 `위/아래: 칸, 칸`. 자리의 이름 순이고 묶음에 없는 칸은 `-`다.
fn tree(world: &World) -> Vec<String> {
    let view = world.reader.library(LibrarySort::Title).unwrap();
    let cells = |group: Option<GroupId>| {
        let inside = view.items.iter().filter(|item| item.group == group);
        inside.map(title_of).collect::<Vec<_>>().join(", ")
    };
    let place = |group: GroupId| {
        let mut names = Vec::new();
        let mut at = Some(group);
        while let Some(group) = at {
            let row = view.groups.iter().find(|row| row.group == group).unwrap();
            names.insert(0, row.title.expose().clone());
            at = row.parent;
        }
        names
    };
    let mut groups: Vec<_> = view
        .groups
        .iter()
        .map(|row| (place(row.group), cells(Some(row.group))))
        .collect();
    groups.sort();
    let mut lines: Vec<String> = groups
        .into_iter()
        .map(|(place, cells)| format!("{}: {cells}", place.join("/")))
        .collect();
    lines.push(format!("-: {}", cells(None)));
    lines
}

fn item(world: &World, title: &str) -> LibraryItem {
    let view = world.reader.library(LibrarySort::Title).unwrap();
    let mut items = view.items.into_iter();
    items.find(|item| title_of(item) == title).unwrap()
}

fn book(world: &World, title: &str) -> BookId {
    item(world, title).book
}

fn group(world: &World, title: &str) -> GroupId {
    let view = world.reader.library(LibrarySort::Title).unwrap();
    let mut groups = view.groups.into_iter();
    groups
        .find(|row| row.title.expose() == title)
        .unwrap()
        .group
}

fn make_work(world: &World, name: &str, titles: &[&str]) -> WorkId {
    let books: Vec<BookId> = titles.iter().map(|title| book(world, title)).collect();
    edit(world, |store| store.create_work(name, &books)).unwrap()
}

fn grouped_books(world: &World) -> i64 {
    let sql = "SELECT count(*) FROM book WHERE group_id IS NOT NULL";
    world.sql(|conn| conn.query_row(sql, [], |row| row.get(0)).unwrap())
}

#[test]
fn case_3_subfolders_become_groups_inside_their_folder() {
    let world = World::new();
    write_all(
        &world,
        &["소설/판타지/달.txt", "소설/별.txt", "소설/그림/표지.png"],
    );

    add(&world, "소설");

    // 책이 없는 폴더는 등록하지 않는다.
    assert_eq!(tree(&world), ["소설: 별", "소설/판타지: 달", "-: "]);
    let view = world.reader.library(LibrarySort::Title).unwrap();
    assert!(view.groups.iter().all(|group| group.folder));
}

#[test]
fn case_2_books_already_in_the_library_join_when_the_folder_is_added_again() {
    let world = World::new();
    write_all(&world, &["소설/별.txt"]);
    let text = story("달", "하나");
    fs::create_dir(world.path("소설/판타지")).unwrap();
    world.write("소설/판타지/달.txt", &text);
    add(&world, "소설");
    let moon = book(&world, "달");
    world.save_position(moon, byte_of(&text, "달 900번째"));
    world.mark(moon, 7);
    // v0.1.x가 만든 서재에는 묶음이 없다.
    world.run("DELETE FROM shelf_group");
    assert_eq!(tree(&world), ["-: 달, 별"]);
    let before = (world.books(), world.marks(moon));

    let again = add(&world, "소설");

    assert_eq!((again.added, again.existing), (0, 2));
    assert_eq!(tree(&world), ["소설: 별", "소설/판타지: 달", "-: "]);
    assert_eq!((world.books(), world.marks(moon)), before);
    let (ready, _events) = world.open(moon);
    assert_eq!(super::shown(&ready), byte_of(&text, "달 900번째"));
}

#[test]
fn cases_8_and_9_books_placed_by_the_user_stay_where_they_are() {
    let world = World::new();
    write_all(&world, &["소설/달.txt", "소설/별.txt", "소설/해.txt"]);
    add(&world, "소설");
    let [moon, star] = ["달", "별"].map(|title| book(&world, title));
    edit(&world, |store| store.create_group("밤", &[moon])).unwrap();
    edit(&world, |store| store.take_out_of_group(&[star])).unwrap();
    let placed = ["밤: 달", "소설: 해", "-: 별"];
    assert_eq!(tree(&world), placed);

    add(&world, "소설");
    assert_eq!(tree(&world), placed);

    // 폴더의 묶음을 풀었다가 다시 추가해도 같다.
    let novels = group(&world, "소설");
    edit(&world, |store| store.dissolve_group(novels)).unwrap();
    assert_eq!(tree(&world), ["밤: 달", "-: 별, 해"]);
    add(&world, "소설");
    assert_eq!(tree(&world), placed);
}

/// 묶음에서 뺀 책과 다른 묶음에 넣은 책은 원래 폴더로 되돌릴 수 있고, 그 뒤로는 폴더를 따른다.
#[test]
fn book_goes_back_to_the_folder_it_came_from() {
    let world = World::new();
    write_all(&world, &["소설/판타지/달.txt", "소설/별.txt"]);
    let outside = world.add("밖.txt", TEXT);
    add(&world, "소설");
    assert_eq!(item(&world, "달").folder_group, None, "제자리에 있다");
    let [moon, star] = ["달", "별"].map(|title| book(&world, title));
    let night = edit(&world, |store| store.create_group("밤", &[star])).unwrap();
    edit(&world, |store| store.take_out_of_group(&[moon])).unwrap();
    assert_eq!(
        ["달", "별", "밖"].map(|title| item(&world, title).folder_group),
        [
            Some(group(&world, "판타지")),
            Some(group(&world, "소설")),
            None
        ]
    );

    edit(&world, |store| store.put_in_folder_group(&[moon, star])).unwrap();

    let back = ["밤: ", "소설: 별", "소설/판타지: 달", "-: 밖"];
    assert_eq!(tree(&world), back);
    assert_eq!(item(&world, "달").folder_group, None);
    // 사용자가 정한 표시를 지워 폴더를 다시 추가해도 그대로다.
    add(&world, "소설");
    assert_eq!(tree(&world), back);

    // 갈 폴더가 없으면 고른 책을 하나도 옮기지 않는다.
    edit(&world, |store| store.put_in_group(night, &[star])).unwrap();
    let error = edit(&world, |store| store.put_in_folder_group(&[star, outside]));
    assert!(matches!(error, Err(StoreError::NoSuchGroup)));
    assert_eq!(tree(&world)[0], "밤: 별");
}

#[test]
fn upper_and_lower_folders_make_the_same_tree_in_any_order() {
    let files = ["가/나/다/달.txt", "가/나/별.txt", "가/라/해.txt"];
    let whole = ["가: ", "가/나: 별", "가/나/다: 달", "가/라: 해", "-: "];
    for order in [
        &["가"][..],
        &["가/나/다", "가"],
        &["가", "가/나/다"],
        &["가/나/다", "가/나", "가"],
        &["가/나/다", "가/라", "가"],
    ] {
        let world = World::new();
        write_all(&world, &files);
        for folder in order {
            add(&world, folder);
        }
        assert_eq!(tree(&world), whole, "{order:?}");
        assert_eq!(world.books().len(), 3, "{order:?}");
    }

    let world = World::new();
    write_all(&world, &files);
    add(&world, "가/나/다");
    add(&world, "가/라");
    assert_eq!(
        tree(&world),
        ["다: 달", "라: 해", "-: "],
        "모르는 위 폴더는 없다"
    );
}

/// 위 폴더를 추가한 뒤 새로 생긴 깊은 폴더만 따로 추가하면 사이의 폴더도 생긴다.
#[test]
fn folder_added_below_a_known_one_brings_the_folders_between() {
    let world = World::new();
    write_all(&world, &["가/별.txt"]);
    add(&world, "가");
    write_all(&world, &["가/나/다/달.txt"]);

    add(&world, "가/나/다");

    assert_eq!(tree(&world), ["가: 별", "가/나: ", "가/나/다: 달", "-: "]);
}

#[test]
fn folder_with_a_trailing_separator_or_another_case_is_the_same() {
    let world = World::new();
    write_all(&world, &["Novels/Moon/달.txt"]);
    add(&world, "Novels");
    let expected = ["Novels: ", "Novels/Moon: 달", "-: "];
    let text = world.path("Novels").to_str().unwrap().to_owned();
    for spelling in [format!("{text}/"), format!("{text}//"), format!("{text}/.")] {
        let again = add_at(&world, Path::new(&spelling));
        assert_eq!(
            (again.added, tree(&world)),
            (0, expected.map(str::to_owned).to_vec())
        );
    }
    if cfg!(windows) {
        for spelling in [
            text.to_uppercase(),
            text.to_lowercase() + r"\",
            format!(r"\\?\{text}"),
        ] {
            let again = add_at(&world, Path::new(&spelling));
            assert_eq!(again.added, 0, "{spelling}");
            assert_eq!(tree(&world).len(), 3, "{spelling}: {:?}", tree(&world));
        }
    }
}

/// 멈추면 등록하지 않는다. 넣은 책은 남고 다시 추가하면 나뉜다.
#[test]
fn stopped_folder_registers_nothing_until_it_is_added_again() {
    let world = World::new();
    let names: Vec<String> = (0..250).map(|at| format!("소설/{at:03}.txt")).collect();
    write_all(
        &world,
        &names.iter().map(String::as_str).collect::<Vec<_>>(),
    );
    let (reader, folder) = (world.reader.clone(), world.path("소설"));
    let (sender, received) = mpsc::channel();
    let running = world.jobs.group();
    let adding = running.spawn(move |cancel| {
        // 받은 묶음을 버리면 취소된다.
        add_folder(&reader.dbs, &folder, cancel, |_| {
            drop(received.recv().unwrap());
        })
    });
    sender.send(running).unwrap();
    let stopped = adding.join().unwrap().unwrap();
    assert!(stopped.cancelled);
    assert_eq!(stopped.added, 100);
    assert_eq!(tree(&world).len(), 1, "묶음이 없다");

    let again = add(&world, "소설");

    assert_eq!((again.added, again.existing), (150, 100));
    assert_eq!(grouped_books(&world), 250);
}

/// 상한과 읽지 못한 파일은 멈춘 것이 아니다. 넣은 책은 나뉜다.
#[test]
fn partly_read_folder_groups_the_books_that_went_in() {
    let world = World::new();
    write_all(
        &world,
        &["소설/판타지/달.txt", "소설/1/2/3/4/5/6/7/8/깊다.txt"],
    );
    world.write("소설/빈 파일.txt", "");

    let intake = add(&world, "소설");

    assert_eq!((intake.added, intake.unreadable), (1, 1));
    assert_eq!(intake.limit, Some(FolderLimit::Depth));
    assert_eq!(tree(&world), ["소설: ", "소설/판타지: 달", "-: "]);
}

/// 등록하다 실패하면 폴더도 책의 칸도 하나도 바뀌지 않는다.
#[test]
fn failed_registration_leaves_no_half_made_groups() {
    // 셋 다 앞의 줄을 쓴 뒤에 실패한다.
    for broken in [
        "INSERT ON shelf_group WHEN NEW.title = '라'",
        "UPDATE ON shelf_group WHEN NEW.parent_id IS NOT NULL AND NEW.title = '나'",
        "UPDATE ON work WHEN NEW.group_id IS NOT NULL",
    ] {
        let world = World::new();
        write_all(
            &world,
            &["가/나/달.txt", "가/다/1.txt", "가/다/2.txt", "가/라/별.txt"],
        );
        add(&world, "가/나");
        add(&world, "가/다");
        make_work(&world, "연작", &["1", "2"]);
        let folder = group(&world, "다");
        edit(&world, |store| store.dissolve_group(folder)).unwrap();
        assert_eq!(tree(&world), ["나: 달", "-: 연작 2권"]);
        world.run(&format!(
            "CREATE TRIGGER broken BEFORE {broken} BEGIN SELECT RAISE(ABORT, '지어낸 오류'); END"
        ));

        let folder = world.path("가");
        let result = add_folder(&world.reader.dbs, &folder, &Cancel::default(), |_| {});

        assert!(result.is_err(), "{broken}");
        assert_eq!(tree(&world), ["나: 달", "-: 별, 연작 2권"], "{broken}");
        world.run("DROP TRIGGER broken");
        add(&world, "가");
        assert_eq!(
            tree(&world),
            ["가: ", "가/나: 달", "가/다: 연작 2권", "가/라: 별", "-: "],
            "{broken}"
        );
    }
}

#[test]
fn work_joins_the_folder_that_holds_all_of_its_files() {
    let world = World::new();
    write_all(
        &world,
        &[
            "소설/한곳/1.txt",
            "소설/한곳/2.txt",
            "소설/연재/1부/3.txt",
            "소설/연재/2부/4.txt",
            "밖/5.txt",
            "소설/6.txt",
        ],
    );
    add(&world, "소설");
    add(&world, "밖");
    make_work(&world, "한 폴더", &["1", "2"]);
    make_work(&world, "두 폴더", &["3", "4"]);
    make_work(&world, "먼 폴더", &["5", "6"]);
    world.run("DELETE FROM shelf_group; UPDATE work SET group_by_user = 0");
    add(&world, "소설");
    // 한 파일의 폴더를 모르면 들어갈 곳도 모른다.
    assert_eq!(
        tree(&world),
        [
            "소설: ",
            "소설/연재: 두 폴더 2권",
            "소설/연재/1부: ",
            "소설/연재/2부: ",
            "소설/한곳: 한 폴더 2권",
            "-: 먼 폴더 2권"
        ]
    );
    add(&world, "밖");
    assert_eq!(
        tree(&world).last().unwrap(),
        "-: 먼 폴더 2권",
        "모두를 담은 폴더가 없다"
    );

    // 여러 폴더 가운데 하나에 있던 작품은 그대로 둔다. 빼면 작품이 통째로 남는다.
    let first = group(&world, "1부");
    world.run(&format!(
        "UPDATE work SET group_id = {} WHERE title = '두 폴더'",
        first.0
    ));
    add(&world, "소설");
    assert_eq!(item(&world, "두 폴더 2권").group, Some(first));
    let inside = book(&world, "두 폴더 2권");
    edit(&world, |store| store.take_out_of_group(&[inside])).unwrap();
    add(&world, "소설");
    assert_eq!(item(&world, "두 폴더 2권").group, None);
    assert_eq!(
        item(&world, "두 폴더 2권").folder_group,
        Some(group(&world, "연재"))
    );
    edit(&world, |store| store.put_in_folder_group(&[inside])).unwrap();
    assert_eq!(
        item(&world, "두 폴더 2권").group,
        Some(group(&world, "연재"))
    );
}

#[test]
fn new_file_in_a_known_folder_joins_when_the_folder_is_added_again() {
    let world = World::new();
    write_all(&world, &["소설/달.txt"]);
    add(&world, "소설");
    write_all(&world, &["소설/별.txt"]);
    let path = world.path("소설/별.txt");
    crate::intake::add_files(&world.reader.dbs, &[path]).unwrap();
    assert_eq!(tree(&world), ["소설: 달", "-: 별"]);
    assert_eq!(item(&world, "별").folder_group, Some(group(&world, "소설")));

    assert_eq!(add(&world, "소설").added, 0);
    assert_eq!(tree(&world), ["소설: 달, 별", "-: "]);
}

/// 서재에서 뺀 책은 폴더를 다시 추가하면 돌아온다. 그 폴더의 묶음에 있다.
#[test]
fn removed_book_comes_back_into_its_folder() {
    let world = World::new();
    write_all(&world, &["소설/달.txt", "소설/별.txt"]);
    add(&world, "소설");
    let [moon, star] = ["달", "별"].map(|title| book(&world, title));
    edit(&world, |store| store.remove(moon, false)).unwrap();
    edit(&world, |store| store.remove(star, true)).unwrap();
    assert_eq!(tree(&world), ["소설: ", "-: "]);
    assert_eq!(add(&world, "소설").added, 2);
    assert_eq!(tree(&world), ["소설: 달, 별", "-: "]);
}

/// [유지]를 고른 폴더(#228의 다음 PR)는 이름과 자리를 고치지 않는다. 책은 넣는다.
#[test]
fn kept_folder_keeps_its_name_and_place() {
    let world = World::new();
    write_all(&world, &["가/나/달.txt"]);
    add(&world, "가");
    world.run(
        "UPDATE shelf_group SET title = '옛 이름', parent_id = NULL, kept = 1 WHERE title = '나'",
    );
    write_all(&world, &["가/나/별.txt"]);

    add(&world, "가");
    add(&world, "가/나");

    assert_eq!(tree(&world), ["가: ", "옛 이름: 달, 별", "-: "]);
}

/// 파일이 옮겨 간 책은 열어 확인한 자리의 폴더로 들어간다.
#[test]
fn copy_merged_while_reading_leaves_one_book_in_one_group() {
    let world = World::new();
    let text = story("달", "하나");
    let moon = world.known("달.txt", &text, 5);
    fs::create_dir(world.path("소설")).unwrap();
    world.write("소설/사본.txt", &text);
    add(&world, "소설");
    assert_eq!(tree(&world), ["소설: 사본", "-: 달"]);

    let (ready, events) = world.open(book(&world, "사본"));
    events.finish();

    assert_eq!(ready.book, moon);
    assert_eq!(tree(&world), ["소설: 달", "-: "]);
}

/// 드라이브와 공유 폴더의 맨 위는 이름이 없다. 경로의 마지막 부분이 이름이다.
#[test]
fn root_of_a_drive_or_share_can_be_registered() {
    let roots: &[(&str, &str)] = if cfg!(windows) {
        &[
            (r"C:\", "C:"),
            (r"\\server\share\", "share"),
            (r"\\?\D:\", "D:"),
        ]
    } else {
        &[("/", "/")]
    };
    for (root, name) in roots {
        let world = World::new();
        let moon = world.add("달.txt", TEXT);
        let root = Path::new(root);
        let path: PathBuf = root.join("소설").join("달.txt");
        let files = [(path.to_str().unwrap().to_owned(), moon)];
        world.sql(|conn| {
            conn.execute(
                "UPDATE book_path SET path = ?1, path_key = ?1",
                [&files[0].0],
            )
            .unwrap()
        });

        edit(&world, |store| store.register_folder(root, &files)).unwrap();
        // 아래 폴더를 따로 추가해도, 맨 위를 다시 추가해도 하나씩이다.
        edit(&world, |store| {
            store.register_folder(&root.join("소설"), &files)
        })
        .unwrap();
        edit(&world, |store| store.register_folder(root, &files)).unwrap();

        assert_eq!(
            tree(&world),
            [
                format!("{name}: "),
                format!("{name}/소설: 달"),
                "-: ".into()
            ]
        );
    }
}

/// 폴더를 추가하는 동안 책을 묶고 옮기고 빼도 책을 잃지 않고 사용자가 정한 것이 남는다.
#[test]
fn edits_made_while_adding_are_kept() {
    let world = World::new();
    let names: Vec<String> = (0..200).map(|at| format!("소설/{at:03}.txt")).collect();
    write_all(
        &world,
        &names.iter().map(String::as_str).collect::<Vec<_>>(),
    );
    let edited = Cell::new(false);
    add_folder(
        &world.reader.dbs,
        &world.path("소설"),
        &Cancel::default(),
        |_| {
            if edited.replace(true) {
                return;
            }
            let [one, two, three, four] =
                ["000", "001", "002", "003"].map(|title| book(&world, title));
            edit(&world, |store| store.create_group("밤", &[one])).unwrap();
            edit(&world, |store| store.remove(two, true)).unwrap();
            edit(&world, |store| store.create_work("연작", &[three, four])).unwrap();
        },
    )
    .unwrap();

    let lines = tree(&world);
    assert_eq!(lines[0], "밤: 000");
    assert!(lines[1].starts_with("소설: 004, "), "{}", lines[1]);
    assert!(lines[1].ends_with(", 연작 2권"), "{}", lines[1]);
    assert_eq!(world.books().len(), 199);
}
