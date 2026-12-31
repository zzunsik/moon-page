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
  /** 책의 파일이 있는 폴더. `소설/판타지`처럼 적는다. */
  files: Record<number, string>;
  /** 등록한 폴더의 묶음. */
  folders: Record<string, number>;
  /** 사용자가 넣거나 뺀 책(`book-1`)과 작품(`work-1`). 폴더를 다시 추가해도 옮기지 않는다. */
  byUser: string[];
}

export const noGroups: MockGroups = {
  groups: [],
  next: 1,
  books: {},
  works: {},
  files: {},
  folders: {},
  byUser: [],
};

/** 폴더와 그 안의 책, 하위 폴더. */
export type MockTree = [folder: string, books: number[], below?: MockTree[]];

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

/** 책이나 작품 하나를 `group`에 넣거나, 없으면 뺀다. 사용자가 했는지도 적는다. */
function moveOne(
  state: MockGroups,
  kind: 'book' | 'work',
  id: number,
  group: number | undefined,
  byUser: boolean,
): MockGroups {
  const key = `${kind}-${id}`;
  const rest = state.byUser.filter((each) => each !== key);
  return {
    ...state,
    [`${kind}s`]: placed(state[`${kind}s`], id, group),
    byUser: byUser ? [...rest, key] : rest,
  };
}

/** 책을 `group`에 넣거나, 없으면 뺀다. 작품에 든 책이면 작품이 통째로 움직인다. */
function place(
  state: MockGroups,
  works: MockWork[],
  rows: LibraryItem[],
  books: number[],
  group: number | undefined,
): MockGroups {
  checkMembers(rows, books);
  return books.reduce((next, book) => {
    const work = workOf(works, book)?.work;
    const now = work === undefined ? next.books[book] : next.works[work];
    // 묶음에 없는 책을 빼는 것은 할 일이 없다.
    if (group === undefined && now === undefined) return next;
    return work === undefined
      ? moveOne(next, 'book', book, group, true)
      : moveOne(next, 'work', work, group, true);
  }, state);
}

function checkMembers(rows: LibraryItem[], books: number[]) {
  if (books.length === 0 || new Set(books).size !== books.length) refuse('invalid_input');
  if (books.some((book) => !rows.some((row) => row.book === book))) refuse('invalid_input');
}

/** 묶음과 그 위의 묶음. */
function upward(state: MockGroups, group: number | undefined): number[] {
  const parent = state.groups.find((each) => each.group === group)?.parent;
  return group === undefined ? [] : [group, ...upward(state, parent)];
}

/** Rust의 `homes`. 책이나 작품이 들어갈 폴더의 묶음이다. 없으면 `undefined`다. */
export function mockHome(
  state: MockGroups,
  works: MockWork[],
  rows: LibraryItem[],
  book: number,
): number | undefined {
  const homeOf = (book: number) => state.folders[state.files[book]];
  const work = workOf(works, book);
  if (!work) return homeOf(book);
  const shown = work.books.filter((each) => rows.some((row) => row.book === each));
  const homes = shown.map(homeOf);
  if (homes.includes(undefined as never)) return undefined;
  const now = state.works[work.work];
  if (homes.includes(now)) return now;
  return upward(state, homes[0]).find((group) =>
    homes.every((home) => upward(state, home).includes(group)),
  );
}

/** `group_put_back`의 목. */
export function mockPutBack(
  state: MockGroups,
  works: MockWork[],
  rows: LibraryItem[],
  books: number[],
): MockGroups {
  checkMembers(rows, books);
  return books.reduce((next, book) => {
    const home = mockHome(state, works, rows, book) ?? refuse('invalid_input');
    const work = workOf(works, book)?.work;
    return work === undefined
      ? moveOne(next, 'book', book, home, false)
      : moveOne(next, 'work', work, home, false);
  }, state);
}

/** 폴더를 추가한 뒤의 묶음. Rust의 `register_folder`처럼 책이 있는 폴더와 그 위만 등록한다. */
export function mockRegisterFolder(
  state: MockGroups,
  works: MockWork[],
  rows: LibraryItem[],
  tree: MockTree,
): MockGroups {
  let next = state;
  const found: number[] = [];
  const holdsBooks = ([, books, below = []]: MockTree): boolean =>
    books.length > 0 || below.some(holdsBooks);
  const register = (folder: MockTree, upper?: { path: string; group: number }) => {
    if (!holdsBooks(folder)) return;
    const [title, books, below = []] = folder;
    const path = upper ? `${upper.path}/${title}` : title;
    let group = next.folders[path];
    if (group === undefined) {
      group = next.next;
      const shelf = { group, title, ...(upper && { parent: upper.group }), folder: true };
      const folders = { ...next.folders, [path]: group };
      next = { ...next, groups: [...next.groups, shelf], folders, next: group + 1 };
    }
    next = { ...next, files: { ...next.files } };
    for (const book of books) next.files[book] = path;
    found.push(...books);
    for (const each of below) register(each, { path, group });
  };
  register(tree);
  for (const book of found) {
    const work = workOf(works, book)?.work;
    const [kind, id] = work === undefined ? (['book', book] as const) : (['work', work] as const);
    const home = mockHome(next, works, rows, book);
    if (next.byUser.includes(`${kind}-${id}`) || home === undefined) continue;
    next = moveOne(next, kind, id, home, false);
  }
  return next;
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

/** 폴더의 묶음은 이름을 고치거나 책을 넣을 수 없다. */
function madeByUser(state: MockGroups, group: number): ShelfGroup {
  const found = find(state, group);
  return found.folder ? refuse('invalid_input') : found;
}

/** `group_put`의 목. */
export function mockPutInGroup(
  state: MockGroups,
  works: MockWork[],
  rows: LibraryItem[],
  group: number,
  books: number[],
): MockGroups {
  return place(state, works, rows, books, madeByUser(state, group).group);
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
  const found = madeByUser(state, group);
  const groups = state.groups.map((each) => (each === found ? { ...each, title: checked } : each));
  return { ...state, groups };
}

/** `group_dissolve`의 목. 하위 폴더의 묶음도 함께 없어진다. */
export function mockDissolveGroup(state: MockGroups, group: number): MockGroups {
  find(state, group);
  const gone = (each: number) => upward(state, each).includes(group);
  const left = <Key extends string | number>(places: Record<Key, number>) =>
    Object.fromEntries(Object.entries<number>(places).filter(([, each]) => !gone(each))) as Record<
      Key,
      number
    >;
  return {
    ...state,
    groups: state.groups.filter((each) => !gone(each.group)),
    books: left(state.books),
    works: left(state.works),
    folders: left(state.folders),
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
  const placeOf = (book: number) => {
    const work = workOf(before, book);
    return work
      ? ([state.works[work.work], state.byUser.includes(`work-${work.work}`)] as const)
      : ([state.books[book], state.byUser.includes(`book-${book}`)] as const);
  };
  for (const { work } of after) {
    if (first === undefined || before.some((each) => each.work === work)) continue;
    next = moveOne(next, 'work', work, ...placeOf(first));
  }
  for (const { work, books } of before) {
    if (after.some((each) => each.work === work)) continue;
    for (const book of books) {
      next = moveOne(next, 'book', book, ...placeOf(book));
    }
    next = moveOne(next, 'work', work, undefined, false);
  }
  for (const book of after.flatMap(({ books }) => books)) {
    next = moveOne(next, 'book', book, undefined, false);
  }
  return next;
}
