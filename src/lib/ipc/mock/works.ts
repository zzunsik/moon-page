import type { ErrorCode } from '../types/ErrorCode';
import type { LibraryItem } from '../types/LibraryItem';
import type { NextFile } from '../types/NextFile';
import type { Volume } from '../types/Volume';
import { byCodePoint } from './library';

/** 작품 한 줄. Rust의 `work`와 `book.work_id`, `book.work_order`를 하나로 적은 것이다. */
export interface MockWork {
  work: number;
  title: string;
  /** 차례대로다. 기록을 남기고 뺀 책도 자리를 지킨다. */
  books: number[];
  /** 마지막으로 읽은 책. */
  last: number | null;
}

/** 여러 파일로 나뉜 지어낸 작품. */
export const mockSeries: LibraryItem[] = [
  volume(7, '소금바람 연대기 1-100화', 1, 2),
  volume(8, '소금바람 연대기 101-200화', 0.28, 0),
  volume(9, '소금바람 연대기 201-250화', null, null),
];

export const mockSeriesWork: MockWork = {
  work: 1,
  title: '소금바람 연대기',
  books: [7, 8, 9],
  last: 8,
};

function volume(
  book: number,
  title: string,
  progress: number | null,
  daysAgo: number | null,
): LibraryItem {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  if (daysAgo !== null) date.setDate(date.getDate() - daysAgo);
  const last_opened_at = daysAgo === null ? null : date.getTime();
  return { book, title, author: '서해인', progress, last_opened_at, missing: false };
}

const seriesSizes: Record<number, number> = { 7: 2_202_010, 8: 2_411_725, 9: 1_258_291 };
/** 책의 파일 크기. */
const sizeOf = (book: number) => seriesSizes[book] ?? 700_000;

/** 처음 제목이 곧 파일 이름이다. 제목을 고쳐도 파일 이름은 그대로다. */
const fileNames = new Map<number, string>();
function fileName(item: LibraryItem): string {
  if (!fileNames.has(item.book)) fileNames.set(item.book, item.title);
  return fileNames.get(item.book)!;
}

/** Rust의 `gather`. 보이는 책이 둘 이상인 작품을 첫 책이 있던 자리에 한 칸으로 모은다. */
export function gather(rows: LibraryItem[], works: MockWork[]): LibraryItem[] {
  rows.forEach(fileName);
  const done = new Set<MockWork>();
  return rows.flatMap((row) => {
    const work = works.find(({ books }) => books.includes(row.book));
    if (!work) return [row];
    const items = shownIn(work, rows);
    const removed = work.books.length - items.length;
    if (items.length < 2) return [{ ...row, hidden_work: { title: work.title, removed } }];
    if (done.has(work)) return [];
    done.add(work);
    return [entry(work, items, removed)];
  });
}

const shownIn = (work: MockWork, rows: LibraryItem[]) =>
  work.books.flatMap((book) => rows.find((row) => row.book === book) ?? []);

function entry(work: MockWork, items: LibraryItem[], removed: number): LibraryItem {
  const latest = Math.max(...items.map((item) => item.last_opened_at ?? 0));
  const last = items.findIndex(({ book }) => book === work.last);
  const recent = latest > 0 ? items.findIndex((item) => item.last_opened_at === latest) : 0;
  const current = last < 0 ? recent : last;
  const volumes = items.map((item): Volume => ({
    item,
    file_name: fileName(item),
    size: sizeOf(item.book),
  }));
  const sum = (volumes: Volume[]) => volumes.reduce((total, { size }) => total + size!, 0);
  const { progress } = items[current];
  const finished = items.at(-1)!.progress === 1;
  const read = sum(volumes.slice(0, current)) + (progress ?? 0) * volumes[current].size!;
  return {
    ...items[current],
    work: {
      work: work.work,
      title: work.title,
      position: current + 1,
      progress: finished ? 1 : progress === null ? null : Math.min(0.99, read / sum(volumes)),
      volumes,
      removed,
    },
  };
}

function refuse(code: ErrorCode): never {
  throw { code, retry: false };
}

/** Rust의 `NaturalKey`처럼 숫자는 값으로, 나머지는 글자 하나씩 견준다. */
export function naturally(a: string, b: string): number {
  const parts = (name: string) =>
    name
      .normalize('NFC')
      .toLowerCase()
      .match(/\d+|\D/gu) ?? [];
  const [left, right] = [parts(a), parts(b)];
  for (const [i, one] of left.entries()) {
    const other = right[i];
    if (other === undefined) return 1;
    const numbers = [one, other].map((part) => /^\d/.test(part));
    if (numbers[0] !== numbers[1]) return numbers[0] ? -1 : 1;
    const [x, y] = numbers[0] ? [one, other].map((part) => part.replace(/^0+/, '')) : [one, other];
    const order = (numbers[0] ? x.length - y.length : 0) || byCodePoint(x, y);
    if (order) return order;
  }
  return left.length - right.length;
}

function sorted(rows: LibraryItem[], books: number[]): number[] {
  if (new Set(books).size !== books.length) refuse('invalid_input');
  const items = books.map(
    (book) => rows.find((row) => row.book === book) ?? refuse('invalid_input'),
  );
  return items
    .sort((a, b) => naturally(fileName(a), fileName(b)) || a.book - b.book)
    .map(({ book }) => book);
}

/** 책을 `work`의 끝에 넣는다. 다른 작품에서는 빼고, 한 권만 남은 작품은 푼다. */
function append(
  works: MockWork[],
  rows: LibraryItem[],
  work: MockWork,
  books: number[],
): MockWork[] {
  const all = [...work.books, ...books];
  const read = rows
    .filter((row) => all.includes(row.book) && row.last_opened_at !== null)
    .sort((a, b) => b.last_opened_at! - a.last_opened_at!);
  const others = works.filter((each) => each.work !== work.work);
  return [...take(others, books), { ...work, books: all, last: read[0]?.book ?? null }];
}

function take(works: MockWork[], books: number[]): MockWork[] {
  return works
    .map((work) => ({
      ...work,
      books: work.books.filter((book) => !books.includes(book)),
      last: work.last !== null && books.includes(work.last) ? null : work.last,
    }))
    .filter((work) => work.books.length > 1);
}

/** `work_create`의 목. 새 작품은 마지막에 있다. */
export function mockCreateWork(
  works: MockWork[],
  rows: LibraryItem[],
  title: string,
  books: number[],
): MockWork[] {
  const trimmed = title.trim();
  if (!trimmed || books.length < 2) refuse('invalid_input');
  if ([...trimmed].length > 500) refuse('input_too_long');
  const work = Math.max(0, ...works.map((each) => each.work)) + 1;
  const empty = { work, title: trimmed, books: [], last: null };
  return append(works, rows, empty, sorted(rows, books));
}

const find = (works: MockWork[], work: number) =>
  works.find((each) => each.work === work) ?? refuse('invalid_input');

/** `work_add`의 목. */
export function mockAddToWork(
  works: MockWork[],
  rows: LibraryItem[],
  work: number,
  books: number[],
): MockWork[] {
  const found = find(works, work);
  if (books.length === 0 || books.some((book) => found.books.includes(book))) {
    refuse('invalid_input');
  }
  return append(works, rows, found, sorted(rows, books));
}

/** `work_reorder`의 목. 뺀 책은 몇 번째였는지를 지킨다. */
export function mockReorderWork(
  works: MockWork[],
  rows: LibraryItem[],
  work: number,
  books: number[],
): MockWork[] {
  const found = find(works, work);
  const shown = shownIn(found, rows).map(({ book }) => book);
  if (books.length !== shown.length || shown.some((book) => !books.includes(book))) {
    refuse('invalid_input');
  }
  const next = [...books];
  const order = found.books.map((book) => (shown.includes(book) ? next.shift()! : book));
  return works.map((each) => (each === found ? { ...each, books: order } : each));
}

/** `work_dissolve`의 목. */
export function mockDissolveWork(works: MockWork[], work: number): MockWork[] {
  const found = find(works, work);
  return works.filter((each) => each !== found);
}

/** `library_remove`가 작품에 하는 일. 기록을 남기면 자리를 지킨다. */
export function mockRemoveVolume(
  works: MockWork[],
  book: number,
  deleteHistory: boolean,
): MockWork[] {
  return deleteHistory ? take(works, [book]) : works;
}

/** 책을 열면 그 작품에서 마지막으로 읽은 책이 된다. */
export function mockReadVolume(works: MockWork[], book: number): MockWork[] {
  return works.map((work) => (work.books.includes(book) ? { ...work, last: book } : work));
}

/** `reader_next_file`의 목. */
export function mockNextFile(
  works: MockWork[],
  rows: LibraryItem[],
  book: number,
): NextFile | null {
  const work = works.find(({ books }) => books.includes(book));
  const row = rows.find((row) => row.book === book);
  const next =
    work && shownIn({ ...work, books: work.books.slice(work.books.indexOf(book) + 1) }, rows)[0];
  if (!row || !next) return null;
  const { missing } = next;
  return { finished: fileName(row), book: next.book, file_name: fileName(next), missing };
}
