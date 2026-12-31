import type { ErrorCode } from '../types/ErrorCode';
import type { FolderProgress } from '../types/FolderProgress';
import type { FolderResult } from '../types/FolderResult';
import type { LibraryItem } from '../types/LibraryItem';
import type { LibrarySort } from '../types/LibrarySort';
import type { LibraryView } from '../types/LibraryView';
import { mockHome, noGroups, type MockGroups, type MockTree } from './groups';
import { gather, type MockWork } from './works';

/** 오늘에서 `daysAgo`일 전의 그 시각. 언제 시험해도 화면에 같은 글이 나온다. */
function at(daysAgo: number, hour: number, minute: number): number {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return date.setHours(hour, minute, 0, 0);
}

/** 지어낸 책. 넣은 순서대로 번호가 커진다. */
export const mockBooks: LibraryItem[] = [
  book(1, '바람이 머무는 언덕', '윤서린', 1, at(8, 21, 0)),
  book(2, '달빛 정류장', '한여울', 0.42, at(1, 23, 42)),
  book(3, '아주 오래된 등대와 그 등대를 지키던 사람들의 긴 이야기', null, 0.07, at(3, 20, 0)),
  book(4, '별을 세는 밤', '도윤재', null, null),
  { ...book(5, '유리 정원', '서지안', 0.63, at(5, 9, 0)), missing: true },
  book(6, '겨울 바다의 편지', null, null, null),
];

function book(
  id: number,
  title: string,
  author: string | null,
  progress: number | null,
  last_opened_at: number | null,
): LibraryItem {
  return { book: id, title, author, progress, last_opened_at, missing: false };
}

/** 책 `count`권. 앞의 여섯 권은 `mockBooks`다. */
export function manyBooks(count: number): LibraryItem[] {
  const rest = Array.from({ length: Math.max(0, count - mockBooks.length) }, (_, i) =>
    book(mockBooks.length + 1 + i, `지어낸 이야기 ${i + 1}`, '아무개', null, null),
  );
  return [...mockBooks, ...rest].slice(0, count);
}

/** 책 `count`권. 읽는 중인 책과 파일이 없는 책이 몰려 있는 곳이 있어 격자의 줄마다 높이가 다르다. */
export function variedBooks(count: number): LibraryItem[] {
  return manyBooks(count).map((each, i) => {
    const kind = Math.floor(i / 11) % 3;
    if (i < mockBooks.length || kind === 0) return each;
    const read = { progress: (i % 101) / 100, last_opened_at: at(i % 500, 9, 0) };
    return { ...each, ...read, missing: kind === 2 && i % 5 === 0 };
  });
}

/** `library_list` 명령의 목 응답. */
export function mockLibrary(
  books: LibraryItem[],
  sort: LibrarySort = 'recent',
  works: MockWork[] = [],
  shelves: MockGroups = noGroups,
): LibraryView {
  const opened = ({ last_opened_at }: LibraryItem) => last_opened_at ?? 0;
  const rows = [...books].sort((a, b) => {
    if (sort === 'title') return a.book - b.book;
    if (sort === 'added') return b.book - a.book;
    return opened(b) - opened(a) || b.book - a.book;
  });
  const items = gather(rows, works).map((item) => {
    // 한 권만 보이는 작품의 책도 작품의 묶음에 있다.
    const work = item.work?.work ?? works.find(({ books }) => books.includes(item.book))?.work;
    const group = work === undefined ? shelves.books[item.book] : shelves.works[work];
    const home = mockHome(shelves, works, books, item.book);
    return {
      ...item,
      ...(group !== undefined && { group }),
      ...(home !== undefined && home !== group && { folder_group: home }),
    };
  });
  if (sort === 'title') items.sort((a, b) => byCodePoint(titleKey(a), titleKey(b)));
  const groups = [...shelves.groups].sort((a, b) =>
    byCodePoint(sortKey(a.title), sortKey(b.title)),
  );
  const latest = (item: LibraryItem) =>
    Math.max(...(item.work?.volumes.map((volume) => volume.item) ?? [item]).map(opened));
  const [last] = [...items].sort((a, b) => latest(b) - latest(a));
  return {
    continue: last && opened(last) ? { item: last, chapter: '제12화 막차가 떠난 뒤' } : null,
    items,
    ...(groups.length > 0 && { groups }),
  };
}

/**
 * `library_book_chapter` 명령의 목 응답. 28장인 책으로 보고 저장된 진행률이 있는 장을 준다. 책 3은 장 색인이 없다.
 * 서재에 없는 책이면 거절한다.
 */
export function mockBookChapter(books: LibraryItem[], book: number): string | null {
  const { last_opened_at, progress } = find(books, book);
  if (last_opened_at === null || book === 3) return null;
  const chapter = Math.min(28, Math.floor((progress ?? 0) * 28) + 1);
  return chapter === 12 ? '제12화 막차가 떠난 뒤' : `제${chapter}화 ${chapter}번째 밤`;
}

/** Rust의 `Reader::library`가 제목을 견주는 값. */
const sortKey = (title: string) =>
  title.normalize('NFC').replace(/[A-Z]/g, (letter) => letter.toLowerCase());
const titleKey = ({ title, work }: LibraryItem) => sortKey(work?.title ?? title);

/** Rust의 문자열 비교처럼 유니코드 순서로 견준다. JS의 `<`는 UTF-16 단위라 이모지의 자리가 다르다. */
export function byCodePoint(a: string, b: string): number {
  const [left, right] = [[...a], [...b]];
  const at = left.findIndex((letter, i) => letter !== right[i]);
  if (at < 0) return left.length - right.length;
  return (left[at].codePointAt(0) ?? 0) - (right[at]?.codePointAt(0) ?? -1);
}

function refuse(code: ErrorCode): never {
  throw { code, retry: false };
}

function find(books: LibraryItem[], book: number): LibraryItem {
  return books.find((each) => each.book === book) ?? refuse('invalid_input');
}

/** Rust의 `str::trim`이 떼는 빈칸. */
const trim = (value: string) => value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');

/** `library_update_meta`의 목. 바꾼 목록을 돌려주고, Rust가 거절하는 값이면 같은 코드를 던진다. */
export function mockUpdateMeta(
  books: LibraryItem[],
  book: number,
  title: string,
  author: string | null,
): LibraryItem[] {
  const edited = { title: trim(title), author: trim(author ?? '') || null };
  if (!edited.title) refuse('invalid_input');
  if ([edited.title, edited.author ?? ''].some((value) => [...value].length > 500)) {
    refuse('input_too_long');
  }
  const found = find(books, book);
  return books.map((each) => (each === found ? { ...each, ...edited } : each));
}

/** `library_remove`의 목. */
export function mockRemove(books: LibraryItem[], book: number): LibraryItem[] {
  const found = find(books, book);
  return books.filter((each) => each !== found);
}

/** 고른 폴더에 든 TXT. 적은 차례대로 훑는다. */
export interface MockFolder {
  /** 이미 서재에 있는 책. */
  existing?: number;
  /** 비었거나 읽을 수 없는 파일. */
  unreadable?: number;
  fresh?: number;
  /** 8단계보다 깊은 폴더가 있다. */
  deep?: boolean;
  /** 폴더에 든 책과 하위 폴더. 새로 넣은 책의 번호는 서재의 마지막 번호 다음부터다. */
  tree?: MockTree;
}

/**
 * `library_add_folder`의 목. Rust의 `add_folder`처럼 파일 100개마다 서재에 넣고 진행을 내놓는다.
 * 처음 것은 폴더를 고르자마자 오는 0이다. `next(true)`로 이으면 취소한다.
 */
export function* mockAddFolder({
  existing = 0,
  unreadable = 0,
  fresh = 0,
  deep = false,
}: MockFolder): Generator<FolderProgress, FolderResult, boolean> {
  const room = 10_000;
  const total = existing + unreadable + fresh;
  /** 파일을 `scanned`개 봤을 때까지의 결과. */
  const after = (scanned: number) => {
    const found = Math.max(0, scanned - existing - unreadable);
    return {
      added: Math.min(found, room),
      skipped_existing: Math.min(scanned, existing),
      skipped_unreadable: Math.min(Math.max(0, scanned - existing), unreadable),
      full: found > room,
    };
  };
  const result = (
    scanned: number,
    limit_reached: FolderResult['limit_reached'],
    cancelled = false,
  ): FolderResult => {
    const { added, skipped_existing, skipped_unreadable } = after(scanned);
    return { added, skipped_existing, skipped_unreadable, limit_reached, cancelled };
  };

  for (let scanned = 0; scanned <= total; scanned += 100) {
    const { added, skipped_existing, skipped_unreadable, full } = after(scanned);
    if (full) return result(scanned, 'count');
    const cancelled = yield { scanned, added, skipped: skipped_existing + skipped_unreadable };
    if (cancelled) return result(scanned, null, true);
  }
  if (after(total).full) return result(total, 'count');
  return result(total, deep ? 'depth' : null);
}

/** `library_relocate`의 목. 알맞은 파일을 골랐다고 본다. */
export function mockRelocate(books: LibraryItem[], book: number): LibraryItem[] {
  const found = find(books, book);
  return books.map((each) => (each === found ? { ...each, missing: false } : each));
}
