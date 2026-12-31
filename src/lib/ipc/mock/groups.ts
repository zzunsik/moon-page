import type { ErrorCode } from '../types/ErrorCode';
import type { LibraryItem } from '../types/LibraryItem';
import type { ShelfGroup } from '../types/ShelfGroup';
import type { MockWork } from './works';

/** 서재의 묶음. Rust의 `shelf_group`, `book.group_id`, `work.group_id`를 하나로 적은 것이다. */
export interface MockGroups {
  groups: ShelfGroup[];
  /** 다음에 만들 묶음의 번호. 지운 번호를 다시 쓰지 않는다. */
  next: number;
  /** 책이 든 묶음. 작품에 든 책은 여기에 없다. */
  books: Record<number, number>;
  /** 작품이 든 묶음. */
  works: Record<number, number>;
}

export const noGroups: MockGroups = { groups: [], next: 1, books: {}, works: {} };

function refuse(code: ErrorCode): never {
  throw { code, retry: false };
}

/** Rust의 `str::trim`이 떼는 빈칸. */
const trim = (value: string) => value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');

function checkedTitle(title: string): string {
  const trimmed = trim(title);
  if (!trimmed) refuse('invalid_input');
  if ([...trimmed].length > 500) refuse('input_too_long');
  return trimmed;
}

const workOf = (works: MockWork[], book: number) => works.find(({ books }) => books.includes(book));

/** 칸 하나만 바꾼 새 표. `group`이 없으면 지운다. */
function placed(places: Record<number, number>, id: number, group: number | undefined) {
  const rest = Object.fromEntries(Object.entries(places).filter(([key]) => Number(key) !== id));
  return group === undefined ? rest : { ...rest, [id]: group };
}

/** 책을 `group`에 넣거나, 없으면 뺀다. 작품에 든 책이면 작품이 통째로 움직인다. */
function place(
  state: MockGroups,
  works: MockWork[],
  rows: LibraryItem[],
  books: number[],
  group: number | undefined,
): MockGroups {
  if (books.length === 0 || new Set(books).size !== books.length) refuse('invalid_input');
  if (books.some((book) => !rows.some((row) => row.book === book))) refuse('invalid_input');
  return books.reduce((next, book) => {
    const work = workOf(works, book)?.work;
    return work === undefined
      ? { ...next, books: placed(next.books, book, group) }
      : { ...next, works: placed(next.works, work, group) };
  }, state);
}

/** `group_create`의 목. 새 묶음은 마지막에 있다. */
export function mockCreateGroup(
  state: MockGroups,
  works: MockWork[],
  rows: LibraryItem[],
  title: string,
  books: number[],
): MockGroups {
  const group = { group: state.next, title: checkedTitle(title) };
  const added = { ...state, groups: [...state.groups, group], next: state.next + 1 };
  return place(added, works, rows, books, group.group);
}

const find = (state: MockGroups, group: number) =>
  state.groups.find((each) => each.group === group) ?? refuse('invalid_input');

/** `group_put`의 목. */
export function mockPutInGroup(
  state: MockGroups,
  works: MockWork[],
  rows: LibraryItem[],
  group: number,
  books: number[],
): MockGroups {
  return place(state, works, rows, books, find(state, group).group);
}

/** `group_take_out`의 목. */
export function mockTakeOut(
  state: MockGroups,
  works: MockWork[],
  rows: LibraryItem[],
  books: number[],
): MockGroups {
  return place(state, works, rows, books, undefined);
}

/** `group_rename`의 목. */
export function mockRenameGroup(state: MockGroups, group: number, title: string): MockGroups {
  const checked = checkedTitle(title);
  const found = find(state, group);
  const groups = state.groups.map((each) => (each === found ? { ...each, title: checked } : each));
  return { ...state, groups };
}

/** `group_dissolve`의 목. */
export function mockDissolveGroup(state: MockGroups, group: number): MockGroups {
  const found = find(state, group);
  const left = (places: Record<number, number>) =>
    Object.fromEntries(Object.entries(places).filter(([, each]) => each !== group));
  return {
    ...state,
    groups: state.groups.filter((each) => each !== found),
    books: left(state.books),
    works: left(state.works),
  };
}

/**
 * 작품을 바꾼 뒤의 묶음. 새 작품은 처음 고른 책(`first`)이 있던 묶음에 들고, 풀린 작품의 책은 작품이 있던 묶음에
 * 남는다. 작품에 든 책의 칸은 비운다.
 */
export function mockFollowWorks(
  state: MockGroups,
  before: MockWork[],
  after: MockWork[],
  first?: number,
): MockGroups {
  let next = state;
  const groupOf = (book: number) => {
    const work = workOf(before, book);
    return work ? state.works[work.work] : state.books[book];
  };
  for (const { work } of after) {
    if (first === undefined || before.some((each) => each.work === work)) continue;
    next = { ...next, works: placed(next.works, work, groupOf(first)) };
  }
  for (const { work, books } of before) {
    if (after.some((each) => each.work === work)) continue;
    for (const book of books) {
      next = { ...next, books: placed(next.books, book, state.works[work]) };
    }
    next = { ...next, works: placed(next.works, work, undefined) };
  }
  for (const book of after.flatMap(({ books }) => books)) {
    next = { ...next, books: placed(next.books, book, undefined) };
  }
  return next;
}
