//! 잘못 고른 책 되돌리기(F-2)와 "새 책"을 확인 전에 닫은 경우. 주 경로와 작품의 자리까지 본다.

use super::{Pick, fresh_with_two_candidates, story};

#[test]
fn undone_choice_gets_its_primary_path_back() {
    let (world, [_, star, fresh]) = fresh_with_two_candidates();
    world.write("별2.txt", &story("달", "둘"));
    world.add_path(star, "별2.txt", false);
    let before = world.books();
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    drop(held);

    events.identity();

    assert_eq!(before[1], "별: 달2/달 @9 [별.txt*= 별2.txt=]");
    assert_eq!(world.books()[1], before[1]);
}

/// 확인하는 동안 다시 찾은 파일은 사용자가 고른 것이다.
#[test]
fn undone_choice_keeps_a_path_relocated_meanwhile() {
    let (world, [_, star, fresh]) = fresh_with_two_candidates();
    world.write("별2.txt", &story("달", "둘"));
    let held = world.hold_jobs();
    let (session, _, events) = world.open_choosing(fresh);
    world.choose(session, Pick::Book(star));
    world.reader.relocate(star, &world.path("별2.txt")).unwrap();
    drop(held);

    events.identity();

    assert_eq!(world.books()[1], "별: 달2/달 @9 [별.txt= 별2.txt*?]");
}
