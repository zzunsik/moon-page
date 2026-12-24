//! 묶기, 풀기, 빼기, 다시 찾기, 잘못 고르기, 새 판을 무작위로 섞는다. 걸음마다 잃은 것이 없는지 본다.
//!
//! 씨앗이 같으면 같은 차례로 돈다. 실패하면 문구의 씨앗과 걸음으로 다시 돌린다.

use std::collections::{BTreeMap, BTreeSet};

use super::{Identity, Opened, Outcome, Pick, World, byte_of, story};
use crate::store::{BookId, WorkId};

const SEEDS: u64 = 6;
const STEPS: usize = 40;
const FILES: usize = 10;
const HEADS: [&str; 2] = ["달", "별"];
const TAILS: [&str; 3] = ["하나", "둘", "셋"];

/// <https://prng.di.unimi.it/splitmix64.c>
struct Dice(u64);

impl Dice {
    fn below(&mut self, end: usize) -> usize {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut mixed = self.0;
        mixed = (mixed ^ (mixed >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        usize::try_from((mixed ^ (mixed >> 31)) % end as u64).unwrap()
    }

    fn once_in(&mut self, times: usize) -> bool {
        self.below(times) == 0
    }

    fn pick<T: Copy>(&mut self, from: &[T]) -> Option<T> {
        (!from.is_empty()).then(|| from[self.below(from.len())])
    }

    /// 겹치지 않게 `count`개까지.
    fn some<T: Copy>(&mut self, from: &[T], count: usize) -> Vec<T> {
        let mut left = from.to_vec();
        let mut taken = Vec::new();
        while taken.len() < count && !left.is_empty() {
            taken.push(left.swap_remove(self.below(left.len())));
        }
        taken
    }
}

/// 책 한 권의 기록.
#[derive(Debug, Clone)]
struct Card {
    identified: bool,
    hidden: bool,
    byte: Option<i64>,
    work: Option<i64>,
    paths: usize,
    marks: BTreeSet<i64>,
}

type Cards = BTreeMap<i64, Card>;

/// 한 걸음.
#[derive(Debug)]
enum Step {
    /// 서재에서 한 일이나, 확인하는 동안 책의 기록까지 지운 것.
    Shelf,
    /// 연 책, 확인하는 동안 서재에서 다른 일을 했는지, 확인이 끝난 결과.
    Read(BookId, bool, Outcome),
    /// 확인하기 전에 닫았다.
    ClosedEarly(BookId),
    Nothing,
}

impl World {
    fn cards(&self) -> Cards {
        let mut cards: Cards = self.sql(|conn| {
            let sql = "SELECT id, file_id IS NOT NULL, removed_at IS NOT NULL, byte, work_id,
                              (SELECT count(*) FROM book_path WHERE book_id = book.id)
                       FROM book LEFT JOIN reading_position ON book_id = book.id";
            let mut statement = conn.prepare(sql).unwrap();
            let rows = statement.query_map([], |row| {
                let card = Card {
                    identified: row.get(1)?,
                    hidden: row.get(2)?,
                    byte: row.get(3)?,
                    work: row.get(4)?,
                    paths: row.get(5)?,
                    marks: BTreeSet::new(),
                };
                Ok((row.get(0)?, card))
            });
            rows.unwrap().collect::<Result<_, _>>().unwrap()
        });
        for (book, card) in &mut cards {
            card.marks = self.marks(BookId(*book)).into_iter().collect();
        }
        cards
    }

    fn count(&self, sql: &str) -> i64 {
        self.sql(|conn| conn.query_row(sql, [], |row| row.get(0)).unwrap())
    }

    /// 묶기, 풀기, 빼기, 다시 찾기, 파일 바꾸기 가운데 하나. 기록까지 지웠으면 `true`다.
    fn change_shelf(&self, dice: &mut Dice) -> bool {
        let cards = self.cards();
        let shown: Vec<BookId> = cards
            .iter()
            .filter(|(_, card)| !card.hidden)
            .map(|(book, _)| BookId(*book))
            .collect();
        let works: Vec<i64> = cards.values().filter_map(|card| card.work).collect();
        let work = dice.pick(&works).map(WorkId);
        let kind = dice.below(10);
        let mut store = self.reader.dbs.store.lock().unwrap();
        // 할 수 없는 일은 거절된다. 아무것도 바꾸지 않아야 하는 것은 다른 시험이 본다.
        match (kind, work) {
            (0..=2, _) => {
                let books = dice.some(&shown, 3);
                let _ = store.create_work("묶음", &books);
            }
            (3, Some(work)) => {
                let books = dice.some(&shown, 1);
                let _ = store.add_to_work(work, &books);
            }
            (4, Some(work)) => {
                let of_work = |book: &&BookId| cards[&book.0].work == Some(work.0);
                let books: Vec<BookId> = shown.iter().filter(of_work).copied().collect();
                let books = dice.some(&books, books.len());
                let _ = store.reorder_work(work, &books);
            }
            (5, Some(work)) => store.dissolve_work(work).unwrap(),
            (6, _) => {
                if let Some(book) = dice.pick(&shown) {
                    let delete = dice.once_in(3);
                    store.remove(book, delete).unwrap();
                    return delete;
                }
            }
            _ => {
                drop(store);
                let name = format!("{}.txt", dice.below(FILES));
                if dice.once_in(2) {
                    self.write(&name, &any_text(dice));
                } else if let Some(book) = dice.pick(&shown) {
                    let _ = self.reader.relocate(book, &self.path(&name));
                }
            }
        }
        false
    }

    fn take_step(&self, dice: &mut Dice) -> Step {
        if dice.once_in(3) {
            self.change_shelf(dice);
            return Step::Shelf;
        }
        if dice.once_in(3) {
            // 파일 고르기처럼 넣는다. 뺀 책이면 다시 보인다.
            let path = self.path(&format!("{}.txt", dice.below(FILES)));
            let stamp = crate::store::Stamp::read(&path).unwrap();
            let mut store = self.reader.dbs.store.lock().unwrap();
            store.add_file(path.to_str().unwrap(), stamp).unwrap();
            return Step::Shelf;
        }
        let books: Vec<i64> = self.cards().into_keys().collect();
        let Some(book) = dice.pick(&books).map(BookId) else {
            return Step::Nothing;
        };
        let held = self.hold_jobs();
        let (opened, events) = self.try_open(book);
        let ready = match opened {
            Err(_) => return Step::Nothing,
            Ok(Opened::Ready(ready)) => *ready,
            Ok(Opened::Choose {
                session,
                candidates,
            }) => {
                let pick = match dice.below(candidates.len() + 1) {
                    0 => Pick::New,
                    at => Pick::Book(candidates[at - 1].book),
                };
                self.choose(session, pick)
            }
        };
        let place = ready.place;
        let start = ready.segment.range.start;
        if dice.once_in(2) {
            let reader = &self.reader;
            reader.save_position(ready.session, start, place).unwrap();
        }
        if dice.once_in(4) {
            let added = self.reader.add_bookmark(ready.session, start, place);
            added.unwrap();
        }
        if dice.once_in(5) {
            self.reader.close(ready.session);
            return Step::ClosedEarly(book);
        }
        let meanwhile = dice.once_in(4);
        let deleted = meanwhile && self.change_shelf(dice);
        drop(held);
        let outcome = events.finish();
        self.reader.close(ready.session);
        if deleted {
            return Step::Shelf;
        }
        Step::Read(book, meanwhile, outcome)
    }

    /// 어느 걸음 뒤에나 참이다.
    fn assert_sound(&self, cards: &Cards, case: &str) {
        for (book, card) in cards {
            let recorded = card.identified || card.byte.is_some();
            assert!(card.paths > 0 || recorded, "{case}: 빈 카드 {book}");
        }
        for (what, sql) in [
            (
                "두 권보다 적은 작품",
                "SELECT count(*) FROM work
                 WHERE (SELECT count(*) FROM book WHERE work_id = work.id) < 2",
            ),
            (
                "없는 작품에 든 책",
                "SELECT count(*) FROM book WHERE work_id IS NOT NULL AND work_id NOT IN (SELECT id FROM work)",
            ),
            (
                "겹친 자리",
                "SELECT count(*) - count(DISTINCT work_id || ' ' || work_order)
                 FROM book WHERE work_id IS NOT NULL",
            ),
            (
                "작품에 없는 책을 이어 읽는다",
                "SELECT count(*) FROM work WHERE last_book_id NOT IN
                     (SELECT id FROM book WHERE work_id = work.id)",
            ),
            (
                "주 경로가 하나가 아니다",
                "SELECT count(*) FROM (SELECT sum(is_primary) AS primaries
                 FROM book_path GROUP BY book_id) WHERE primaries <> 1",
            ),
        ] {
            assert_eq!(self.count(sql), 0, "{case}: {what}");
        }
    }
}

/// 앞이 같고 뒤가 다른 글이 셋씩 있다. 가끔 연재분이 붙는다.
fn any_text(dice: &mut Dice) -> String {
    let mut text = story(HEADS[dice.below(2)], TAILS[dice.below(3)]);
    if dice.once_in(4) {
        text.push_str("이어진 글이 붙었다.\n");
    }
    text
}

fn sizes(cards: &Cards) -> BTreeMap<i64, usize> {
    let mut sizes = BTreeMap::new();
    for work in cards.values().filter_map(|card| card.work) {
        *sizes.entry(work).or_default() += 1;
    }
    sizes
}

/// 읽기만 했는데 책, 읽던 위치, 북마크, 작품의 자리를 잃지 않았는지 본다.
fn assert_nothing_lost(before: &Cards, after: &Cards, step: &Step, case: &str) {
    let (opened, reader, left_work) = match step {
        Step::Shelf | Step::Nothing => return,
        Step::ClosedEarly(opened) => (opened.0, None, None),
        Step::Read(opened, meanwhile, outcome) => {
            if *meanwhile {
                return;
            }
            let reader = match outcome.identity {
                Some(
                    Identity::Same { book }
                    | Identity::NewEdition { book }
                    | Identity::Merged { book, .. },
                ) => Some(book.0),
                None => None,
            };
            (opened.0, reader, outcome.left_work.as_ref())
        }
    };
    for (book, card) in before {
        let Some(now) = after.get(book) else {
            assert!(
                !card.identified && *book == opened,
                "{case}: 책 {book}을 잃었다"
            );
            if let Some(reader) = reader {
                let kept = &after[&reader].marks;
                assert!(card.marks.is_subset(kept), "{case}: 북마크를 잃었다");
            }
            continue;
        };
        assert!(
            card.marks.is_subset(&now.marks),
            "{case}: {book}의 북마크를 잃었다"
        );
        if card.byte.is_some() && Some(*book) != reader {
            assert_eq!(card.byte, now.byte, "{case}: {book}의 읽던 위치");
        }
    }
    let Some(reader) = reader else {
        // 확인하기 전에 닫으면 잘못 고른 것인지 모르고 되돌리지도 못한다.
        return;
    };
    let sizes = sizes(after);
    for (work, size) in self::sizes(before) {
        let now = sizes.get(&work).copied().unwrap_or(0);
        let told = left_work.is_some_and(|left| left.work.0 == work);
        // 같은 작품의 두 권이 한 권이 되었다.
        let folded = before
            .get(&reader)
            .is_some_and(|card| card.work == Some(work));
        assert!(
            now >= size || told || folded,
            "{case}: 작품 {work}에서 말없이 {size}권이 {now}권이 되었다"
        );
        assert!(!told || now < size, "{case}: 빠지지 않은 권을 알렸다");
    }
}

#[test]
fn nothing_is_lost_in_any_mix_of_reading_and_shelving() {
    // 섞은 것 가운데 잘못 고르기와 작품에서 빠진 알림이 실제로 있었는지 센다.
    let (mut merged, mut told) = (0, 0);
    for seed in 0..SEEDS {
        let world = World::new();
        let mut dice = Dice(seed);
        // 앞이 같은 책이 셋씩 있어 새 파일을 열면 묻는다.
        for file in 0..FILES {
            let name = format!("{file}.txt");
            match (HEADS.get(file / 3), TAILS[file % 3]) {
                (Some(head), tail) => {
                    let text = story(head, tail);
                    let byte = byte_of(&text, &format!("{head} {}번째", file + 1));
                    world.known(&name, &text, byte);
                }
                (None, _) => {
                    world.add(&name, &any_text(&mut dice));
                }
            }
        }
        // 확인이 끝나기 전에 닫아 위치만 있는 책도 섞는다.
        world.run("UPDATE book SET file_id = NULL WHERE id IN (2, 5)");
        let mut before = world.cards();
        for at in 0..STEPS {
            let step = world.take_step(&mut dice);
            let after = world.cards();
            if let Step::Read(_, _, outcome) = &step {
                merged += usize::from(matches!(outcome.identity, Some(Identity::Merged { .. })));
                told += usize::from(outcome.left_work.is_some());
            }
            let case = format!("씨앗 {seed}, {at}걸음 {step:?}");
            world.assert_sound(&after, &case);
            assert_nothing_lost(&before, &after, &step, &case);
            before = after;
        }
    }
    assert!(
        merged > 10 && told > 0,
        "섞인 것이 모자라다: {merged}, {told}"
    );
}
