//! 서재의 묶음(LIB-13). 넣고, 빼고, 푸는 동안 책과 읽기 기록이 그대로인지와, 작품과 함께 움직이는지를 본다.

use std::fs;

use super::{Identity, Pick, World, byte_of, dump, fresh_with_two_candidates, story};
use crate::store::path_key::path_key;
use crate::store::{BookId, GroupId, LibrarySort, Store, StoreError, WorkId};

/// 저장소에 한 일.
fn edit<T>(
    world: &World,
    work: impl FnOnce(&mut Store) -> Result<T, StoreError>,
) -> Result<T, StoreError> {
    work(&mut world.reader.dbs.store.lock().unwrap())
}

fn create(world: &World, title: &str, books: &[BookId]) -> GroupId {
    edit(world, |store| store.create_group(title, books)).unwrap()
}

fn put(world: &World, group: GroupId, books: &[BookId]) {
    edit(world, |store| store.put_in_group(group, books)).unwrap();
}

fn make_work(world: &World, books: &[BookId]) -> WorkId {
    edit(world, |store| store.create_work("연작", books)).unwrap()
}

fn books<const N: usize>(world: &World) -> [BookId; N] {
    std::array::from_fn(|at| {
        let name = format!("{}.txt", at + 1);
        world.add(&name, &format!("{}권에 바람이 불었다.", at + 1))
    })
}

/// 경로의 키를 앱이 넣은 것과 같게 한다. `World::add`는 경로를 그대로 적어 Windows에서 다르다.
fn use_real_keys(world: &World) {
    world.sql(|conn| {
        let mut statement = conn.prepare("SELECT id, path FROM book_path").unwrap();
        let rows = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap();
        for row in rows.collect::<Result<Vec<(i64, String)>, _>>().unwrap() {
            conn.execute(
                "UPDATE book_path SET path_key = ?2 WHERE id = ?1",
                rusqlite::params![row.0, path_key(&row.1)],
            )
            .unwrap();
        }
    });
}

/// 폴더를 추가해 생긴 묶음(#228의 다음 PR). 지금은 줄을 직접 넣는다.
fn folder(world: &World, title: &str, parent: Option<GroupId>, books: &[BookId]) -> GroupId {
    world.sql(|conn| {
        conn.execute(
            "INSERT INTO shelf_group (title, parent_id, path, path_key, created_at)
             VALUES (?1, ?2, ?1, ?1, 1)",
            rusqlite::params![title, parent.map(|parent| parent.0)],
        )
        .unwrap();
        let group = GroupId(conn.last_insert_rowid());
        for book in books {
            conn.execute(
                "UPDATE book SET group_id = ?2 WHERE id = ?1",
                [book.0, group.0],
            )
            .unwrap();
        }
        group
    })
}

/// 서재에 보이는 칸과 그 묶음. `묶음: 칸, 칸` 모양이고 묶음에 없으면 `-`다. 이름 순이다.
fn shelf(world: &World) -> Vec<String> {
    let view = world.reader.library(LibrarySort::Title).unwrap();
    let cells = |group: Option<GroupId>| {
        let inside = view.items.iter().filter(|item| item.group == group);
        let titles: Vec<String> = inside
            .map(|item| match &item.work {
                Some(work) => format!("{} {}권", work.title.expose(), work.volumes.len()),
                None => item.title.expose().clone(),
            })
            .collect();
        titles.join(", ")
    };
    let groups = view.groups.iter();
    let mut lines: Vec<String> = groups
        .map(|group| format!("{}: {}", group.title.expose(), cells(Some(group.group))))
        .collect();
    lines.push(format!("-: {}", cells(None)));
    lines
}

/// 사용자가 넣거나 뺐다고 적힌 책.
fn placed_by_user(world: &World) -> Vec<i64> {
    world.sql(|conn| {
        let sql = "SELECT id FROM book WHERE group_by_user = 1 ORDER BY id";
        let mut statement = conn.prepare(sql).unwrap();
        let rows = statement.query_map([], |row| row.get(0)).unwrap();
        rows.collect::<Result<_, _>>().unwrap()
    })
}

/// 묶음 칸만 뺀 모든 책, 경로, 위치, 북마크.
fn records(world: &World) -> Vec<String> {
    let mut lines = world.books();
    lines.extend(world.sql(|conn| {
        let sql = "SELECT book_id || ' ' || byte FROM bookmark ORDER BY id";
        let mut statement = conn.prepare(sql).unwrap();
        let rows = statement.query_map([], |row| row.get::<_, String>(0));
        rows.unwrap().collect::<Result<Vec<_>, _>>().unwrap()
    }));
    lines
}

#[test]
fn groups_hold_books_in_one_place_and_keep_every_record() {
    let world = World::new();
    let text = story("달", "하나");
    let moon = world.known("달.txt", &text, byte_of(&text, "달 900번째"));
    let star = world.add("별.txt", "별이 졌다.");
    let sun = world.add("해.txt", "해가 떴다.");
    world.mark(moon, 7);
    let before = records(&world);
    let file = fs::read(world.path("달.txt")).unwrap();

    let night = create(&world, "  밤에 읽을 책 ", &[moon, star]);
    assert_eq!(shelf(&world), ["밤에 읽을 책: 달, 별", "-: 해"]);
    let sea = create(&world, "바다", &[sun, moon]);
    assert_eq!(
        shelf(&world),
        ["바다: 달, 해", "밤에 읽을 책: 별", "-: "],
        "한 묶음에만 든다"
    );
    edit(&world, |store| store.take_out_of_group(&[sun])).unwrap();
    edit(&world, |store| store.rename_group(night, "새벽")).unwrap();
    assert_eq!(shelf(&world), ["바다: 달", "새벽: 별", "-: 해"]);

    edit(&world, |store| store.dissolve_group(sea)).unwrap();
    assert_eq!(shelf(&world), ["새벽: 별", "-: 달, 해"]);
    assert_eq!(records(&world), before);
    assert_eq!(fs::read(world.path("달.txt")).unwrap(), file, "원본");
    let (ready, _events) = world.open(moon);
    assert_eq!(super::shown(&ready), byte_of(&text, "달 900번째"));
}

/// 직접 만든 묶음은 비어도 남는다.
#[test]
fn emptied_group_stays_until_dissolved() {
    let world = World::new();
    let [one, two] = books(&world);
    let group = create(&world, "밤", &[one, two]);

    edit(&world, |store| store.take_out_of_group(&[one])).unwrap();
    edit(&world, |store| store.remove(two, true)).unwrap();
    assert_eq!(shelf(&world), ["밤: ", "-: 1"]);

    put(&world, group, &[one]);
    assert_eq!(shelf(&world), ["밤: 1", "-: "]);
}

/// 폴더를 다시 추가했을 때(#228의 다음 PR) 사용자가 정한 책을 알아볼 수 있어야 한다.
#[test]
fn only_books_moved_by_the_user_are_marked() {
    let world = World::new();
    let [one, two, three, four] = books(&world);
    folder(&world, "소설", None, &[one, two, three]);
    let night = create(&world, "밤", &[one]);
    assert_eq!(shelf(&world), ["밤: 1", "소설: 2, 3", "-: 4"]);

    edit(&world, |store| store.take_out_of_group(&[two, four])).unwrap();
    assert_eq!(shelf(&world), ["밤: 1", "소설: 3", "-: 2, 4"]);
    assert_eq!(
        placed_by_user(&world),
        [one.0, two.0],
        "묶음에 없던 책을 뺀 것은 할 일이 없다"
    );

    edit(&world, |store| store.dissolve_group(night)).unwrap();
    assert_eq!(placed_by_user(&world), [one.0, two.0]);
}

/// 상위 폴더의 묶음을 풀면 아래 폴더의 묶음도 없어지지만 책과 작품은 남는다.
#[test]
fn dissolving_a_folder_keeps_the_books_of_its_subfolders() {
    let world = World::new();
    let [one, two, three, four] = books(&world);
    world.mark(two, 3);
    let top = folder(&world, "소설", None, &[one]);
    let middle = folder(&world, "판타지", Some(top), &[two]);
    let deep = folder(&world, "달", Some(middle), &[]);
    let work = make_work(&world, &[three, four]);
    world.run(&format!("UPDATE work SET group_id = {}", deep.0));
    let before = records(&world);

    edit(&world, |store| store.dissolve_group(top)).unwrap();

    assert_eq!(shelf(&world), ["-: 1, 2, 연작 2권"]);
    assert_eq!(records(&world), before);
    assert_eq!(world.volumes(work).0, ["3", "4"]);
}

#[test]
fn work_moves_as_a_whole_and_leaves_its_books_where_it_was() {
    let world = World::new();
    let [one, two, three, four] = books(&world);
    let night = create(&world, "밤", &[one, four]);
    let sea = create(&world, "바다", &[two]);

    // 처음 고른 책의 묶음이다. 파일 이름의 차례가 아니다.
    let work = make_work(&world, &[two, one, three]);
    assert_eq!(shelf(&world), ["바다: 연작 3권", "밤: 4", "-: "]);
    assert_eq!(placed_by_user(&world), [four.0], "책의 칸은 비운다");

    // 파일 하나만 골라도 작품이 통째로 옮겨 간다.
    put(&world, night, &[three]);
    assert_eq!(shelf(&world), ["바다: ", "밤: 4, 연작 3권", "-: "]);
    edit(&world, |store| store.dissolve_work(work)).unwrap();
    assert_eq!(shelf(&world), ["바다: ", "밤: 1, 2, 3, 4", "-: "]);

    make_work(&world, &[one, two]);
    edit(&world, |store| store.take_out_of_group(&[one, two])).unwrap();
    assert_eq!(shelf(&world), ["바다: ", "밤: 3, 4", "-: 연작 2권"]);
    make_work(&world, &[one, two, three]);
    put(&world, sea, &[one, two, three]);
    edit(&world, |store| store.dissolve_group(sea)).unwrap();
    assert_eq!(shelf(&world), ["밤: 4", "-: 연작 3권"]);
}

#[test]
fn added_and_remaining_volumes_follow_the_group_of_the_work() {
    let world = World::new();
    let [one, two, three, four] = books(&world);
    let night = create(&world, "밤", &[one, two]);
    create(&world, "바다", &[three]);
    let work = make_work(&world, &[one, two]);

    edit(&world, |store| store.add_to_work(work, &[three, four])).unwrap();
    assert_eq!(shelf(&world), ["바다: ", "밤: 연작 4권", "-: "]);

    // 다른 작품으로 옮겨 한 권만 남으면 풀리고, 남은 책은 그 묶음에 있다.
    edit(&world, |store| store.take_out_of_group(&[one])).unwrap();
    put(&world, night, &[one]);
    let extra = world.add("5.txt", "달이 떴다.");
    edit(&world, |store| {
        store.create_work("새 연작", &[extra, two, three, four])
    })
    .unwrap();
    assert_eq!(shelf(&world), ["바다: ", "밤: 1", "-: 새 연작 4권"]);

    // 기록까지 지워 한 권만 남아도 같다.
    put(&world, night, &[extra]);
    for book in [two, three, four] {
        edit(&world, |store| store.remove(book, true)).unwrap();
    }
    assert_eq!(shelf(&world), ["바다: ", "밤: 1, 5", "-: "]);
}

#[test]
fn removed_books_return_to_their_group() {
    let world = World::new();
    let [one, two, _] = books(&world);
    use_real_keys(&world);
    let night = create(&world, "밤", &[one, two]);
    let add = |name: &str| {
        let path = world.path(name).to_str().unwrap().to_owned();
        let stamp = crate::store::Stamp::read(&world.path(name)).unwrap();
        edit(&world, |store| store.add_file(&path, stamp)).unwrap()
    };
    edit(&world, |store| store.remove(one, false)).unwrap();
    assert_eq!(shelf(&world), ["밤: 2", "-: 3"]);
    assert_eq!(add("1.txt"), (one, true));
    assert_eq!(shelf(&world), ["밤: 1, 2", "-: 3"]);

    // 그사이 묶음을 풀었으면 서재의 맨 위다.
    edit(&world, |store| store.remove(one, false)).unwrap();
    edit(&world, |store| store.dissolve_group(night)).unwrap();
    add("1.txt");
    assert_eq!(shelf(&world), ["-: 1, 2, 3"]);

    // 한 권만 보이는 작품의 책도 작품의 묶음에 있다.
    make_work(&world, &[one, two]);
    create(&world, "새벽", &[one]);
    edit(&world, |store| store.remove(one, false)).unwrap();
    assert_eq!(shelf(&world), ["새벽: 2", "-: 3"]);
    add("1.txt");
    assert_eq!(shelf(&world), ["새벽: 연작 2권", "-: 3"]);
}

#[test]
fn unusable_requests_change_nothing() {
    let world = World::new();
    let [one, two, hidden] = books(&world);
    let night = create(&world, "밤", &[one]);
    let novels = folder(&world, "소설", None, &[two]);
    edit(&world, |store| store.remove(hidden, false)).unwrap();
    let state = || {
        let rows = world.sql(|conn| {
            let sql = "SELECT quote(id) || title || quote(path) FROM shelf_group ORDER BY id";
            let mut statement = conn.prepare(sql).unwrap();
            let rows = statement.query_map([], |row| row.get::<_, String>(0));
            rows.unwrap().collect::<Result<Vec<_>, _>>().unwrap()
        });
        (world.sql(dump), rows, shelf(&world), placed_by_user(&world))
    };
    let before = state();
    let long = "가".repeat(501);

    for (result, expected) in [
        (
            edit(&world, |s| s.create_group(" \t", &[one]).map(drop)),
            StoreError::EmptyTitle,
        ),
        (
            edit(&world, |s| s.create_group(&long, &[one]).map(drop)),
            StoreError::InputTooLong,
        ),
        (
            edit(&world, |s| s.create_group("새것", &[]).map(drop)),
            StoreError::InvalidMembers,
        ),
        (
            edit(&world, |s| s.create_group("새것", &[two, two]).map(drop)),
            StoreError::InvalidMembers,
        ),
        (
            edit(&world, |s| s.create_group("새것", &[two, hidden]).map(drop)),
            StoreError::NoSuchBook,
        ),
        (
            edit(&world, |s| s.put_in_group(night, &[two, BookId(99)])),
            StoreError::NoSuchBook,
        ),
        (
            edit(&world, |s| s.put_in_group(GroupId(99), &[two])),
            StoreError::NoSuchGroup,
        ),
        (
            edit(&world, |s| s.put_in_group(novels, &[one])),
            StoreError::FolderGroup,
        ),
        (
            edit(&world, |s| s.take_out_of_group(&[])),
            StoreError::InvalidMembers,
        ),
        (
            edit(&world, |s| s.take_out_of_group(&[one, hidden])),
            StoreError::NoSuchBook,
        ),
        (
            edit(&world, |s| s.rename_group(night, "")),
            StoreError::EmptyTitle,
        ),
        (
            edit(&world, |s| s.rename_group(night, &long)),
            StoreError::InputTooLong,
        ),
        (
            edit(&world, |s| s.rename_group(novels, "새 이름")),
            StoreError::FolderGroup,
        ),
        (
            edit(&world, |s| s.rename_group(GroupId(99), "새 이름")),
            StoreError::NoSuchGroup,
        ),
        (
            edit(&world, |s| s.dissolve_group(GroupId(99))),
            StoreError::NoSuchGroup,
        ),
    ] {
        let error = result.expect_err("받아들였다");
        assert_eq!(format!("{error:?}"), format!("{expected:?}"));
        assert_eq!(state(), before, "{expected:?}");
    }
    // 상한까지는 받는다. 이모지도 한 글자다.
    create(&world, &"🌙".repeat(500), &[one]);
}

// 여는 동안 책이 합쳐질 때

/// 폴더에서 넣은 사본을 열면 있던 책으로 합쳐진다. 묶음에 없던 책이면 사본의 자리를 잇는다.
#[test]
fn copy_opened_as_a_known_book_hands_over_its_group() {
    let text = story("달", "하나");
    for (case, expected) in [
        ("묶음 없음", ["밤: 달", "새벽: ", "-: "]),
        ("다른 묶음", ["밤: ", "새벽: 달", "-: "]),
        ("사용자가 뺌", ["밤: ", "새벽: ", "-: 달"]),
    ] {
        let world = World::new();
        let moon = world.known("달.txt", &text, 5);
        let copy = world.add("사본.txt", &text);
        create(&world, "밤", &[copy]);
        let dawn = create(&world, "새벽", &[moon]);
        match case {
            "묶음 없음" => {
                world.run("UPDATE book SET group_id = NULL, group_by_user = 0 WHERE id = 1")
            }
            "다른 묶음" => put(&world, dawn, &[moon]),
            _ => edit(&world, |store| store.take_out_of_group(&[moon])).unwrap(),
        }

        let (ready, events) = world.open(copy);
        events.finish();

        assert_eq!(ready.book, moon);
        assert_eq!(shelf(&world), expected, "{case}");
    }
}

/// 후보를 잘못 골랐다가 진짜 책이 밝혀지면 묶음도 그 책의 것이 된다.
#[test]
fn group_lost_to_a_wrong_choice_goes_to_the_real_book() {
    for (case, expected) in [
        ("그대로", ["밤: 달", "새벽: ", "-: 별"]),
        ("고른 책에 묶음이 있음", ["밤: 달", "새벽: 별", "-: "]),
        ("그사이 옮김", ["밤: ", "새벽: 별", "-: 달"]),
        ("그사이 풂", ["새벽: ", "-: 달, 별", ""]),
        (
            "묶음이 있는 책을 고르고 그사이 풂",
            ["새벽: 별", "-: 달", ""],
        ),
    ] {
        let (world, [moon, star, fresh]) = fresh_with_two_candidates();
        let night = create(&world, "밤", &[fresh]);
        let extra = world.add("더.txt", "더 있다.");
        let dawn = create(&world, "새벽", &[extra]);
        edit(&world, |store| store.remove(extra, true)).unwrap();
        if case.contains("묶음이 있") {
            put(&world, dawn, &[star]);
        }
        let held = world.hold_jobs();
        let (session, _, events) = world.open_choosing(fresh);
        world.choose(session, Pick::Book(star));
        match case {
            "그사이 옮김" => put(&world, dawn, &[star]),
            _ if case.ends_with("그사이 풂") => {
                edit(&world, |store| store.dissolve_group(night)).unwrap()
            }
            _ => {}
        }
        drop(held);

        let identity = events.finish().identity;

        assert!(
            matches!(identity, Some(Identity::Merged { book, .. }) if book == moon),
            "{case}"
        );
        let mut expected = expected.map(str::to_owned).to_vec();
        expected.retain(|line| !line.is_empty());
        assert_eq!(shelf(&world), expected, "{case}");
    }
}

/// 잘못 고른 책은 작품의 자리를 이으며 제 묶음을 잃는다. 되돌리면 돌아온다. 그사이 없어진 묶음이면 비운다.
#[test]
fn wrongly_chosen_book_gets_its_own_group_back() {
    for (dissolved, expected) in [
        (false, vec!["밤: 별", "새벽: 연작 2권", "-: "]),
        (true, vec!["새벽: 연작 2권", "-: 별"]),
    ] {
        let (world, [_, star, fresh]) = fresh_with_two_candidates();
        let night = create(&world, "밤", &[star]);
        let rest = world.add("남은 권.txt", "남은 권이다.");
        let work = make_work(&world, &[fresh, rest]);
        create(&world, "새벽", &[fresh]);
        let held = world.hold_jobs();
        let (session, _, events) = world.open_choosing(fresh);
        world.choose(session, Pick::Book(star));
        assert_eq!(shelf(&world), ["밤: ", "새벽: 연작 2권", "-: 달"]);
        if dissolved {
            edit(&world, |store| store.dissolve_group(night)).unwrap();
        }
        drop(held);

        events.finish();

        assert_eq!(shelf(&world), expected);
        assert_eq!(world.volumes(work).0, ["남은 권", "달"]);
    }
}

/// 작품이 잠깐 풀렸다가 같은 번호로 되살아나도 묶음을 지킨다. 그사이 없어진 묶음이면 비운다.
#[test]
fn work_brought_back_after_a_wrong_choice_keeps_its_group() {
    for dissolved in [false, true] {
        let (world, [_, star, fresh]) = fresh_with_two_candidates();
        let side = world.add("곁.txt", "곁에 있다.");
        make_work(&world, &[star, side]);
        let rest = world.add("남은 권.txt", "남은 권이다.");
        let work = edit(&world, |store| store.create_work("가", &[fresh, rest])).unwrap();
        let night = create(&world, "밤", &[fresh]);
        let held = world.hold_jobs();
        let (session, _, events) = world.open_choosing(fresh);
        world.choose(session, Pick::Book(star));
        assert_eq!(shelf(&world)[0], "밤: 남은 권", "한 권만 남아 풀렸다");
        if dissolved {
            edit(&world, |store| store.dissolve_group(night)).unwrap();
        }
        drop(held);

        events.finish();

        assert_eq!(world.volumes(work).0.len(), 2);
        let expected: &[&str] = if dissolved {
            &["-: 가 2권, 연작 2권"]
        } else {
            &["밤: 가 2권", "-: 연작 2권"]
        };
        assert_eq!(shelf(&world), expected);
    }
}

/// 같은 자리의 파일이 다른 글로 바뀌어 새 책이 되면 있던 책과 같은 묶음에 있다.
#[test]
fn new_book_in_the_same_place_joins_the_group() {
    let world = World::new();
    let moon = world.known("달.txt", &story("달", "하나"), 5);
    create(&world, "밤", &[moon]);
    world.write("달.txt", &story("별", "둘"));

    let (ready, events) = world.open(moon);
    events.finish();

    assert_ne!(ready.book, moon);
    assert_eq!(shelf(&world), ["밤: 달, 달", "-: "]);
}

/// 다시 찾은 파일을 이미 넣어 두었으면 그 책은 없어진다. 묶음에 없던 책이면 그 자리를 잇는다.
#[test]
fn relocated_book_takes_the_group_of_the_absorbed_one() {
    let world = World::new();
    let text = story("달", "하나");
    let moon = world.known("달.txt", &text, 5);
    fs::remove_file(world.path("달.txt")).unwrap();
    let copy = world.add("옮긴 달.txt", &text);
    use_real_keys(&world);
    folder(&world, "소설", None, &[copy]);

    world
        .reader
        .relocate(moon, &world.path("옮긴 달.txt"))
        .unwrap();

    assert_eq!(shelf(&world), ["소설: 달", "-: "]);
    assert_eq!(placed_by_user(&world), Vec::<i64>::new());
}

/// 넣고 빼고 묶고 풀기를 아무렇게나 되풀이해도 책과 기록을 잃지 않고, 책은 한 자리에만 있다.
#[test]
fn random_edits_never_lose_a_book() {
    for seed in 1..=20_u64 {
        let world = World::new();
        let all: [BookId; 8] = books(&world);
        for book in all {
            world.save_position(book, 3);
            world.mark(book, 2);
        }
        let before = records(&world);
        let mut state = seed;
        let mut next = |below: usize| {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1);
            usize::try_from(state >> 33).unwrap() % below
        };
        for step in 0..60 {
            let from = next(8);
            let some = &all[from..(from + 1 + next(3)).min(8)];
            let group = GroupId(i64::try_from(1 + next(6)).unwrap());
            let work = WorkId(i64::try_from(1 + next(6)).unwrap());
            // 없는 번호나 모자란 책이면 거절된다. 그때는 아무것도 바뀌지 않아야 한다.
            let was = (shelf(&world), world.sql(dump));
            let done = edit(&world, |store| match next(8) {
                0 => store.create_group("묶음", some).map(drop),
                1 | 2 => store.put_in_group(group, some),
                3 => store.take_out_of_group(some),
                4 => store.dissolve_group(group),
                5 => store.create_work("작품", some).map(drop),
                6 => store.add_to_work(work, some),
                _ => store.dissolve_work(work),
            });
            let case = format!("seed {seed}, {step}번째: {done:?}");
            if done.is_err() {
                assert_eq!((shelf(&world), world.sql(dump)), was, "{case}");
            }
            let wrong: i64 = world.sql(|conn| {
                conn.query_row(
                    "SELECT count(*) FROM book WHERE work_id IS NOT NULL
                     AND (group_id IS NOT NULL OR group_by_user <> 0)",
                    [],
                    |row| row.get(0),
                )
                .unwrap()
            });
            assert_eq!(wrong, 0, "{case}: 작품에 든 책에 묶음이 적혔다");
        }
        assert_eq!(records(&world), before, "seed {seed}");
        let view = world.reader.library(LibrarySort::Recent).unwrap();
        let shown: usize = view
            .items
            .iter()
            .map(|item| item.work.as_ref().map_or(1, |work| work.volumes.len()))
            .sum();
        assert_eq!(shown, 8, "seed {seed}");
    }
}
