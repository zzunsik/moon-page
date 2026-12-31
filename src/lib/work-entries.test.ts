import { expect, it } from 'vitest';
import type { LibraryItem } from './ipc/types/LibraryItem';
import type { ShelfGroup } from './ipc/types/ShelfGroup';
import type { Volume } from './ipc/types/Volume';
import {
  enteredEntries,
  entryKey,
  entryTitle,
  findGroup,
  groupedShelf,
  groupStatus,
  isGroup,
  itemsIn,
  moved,
  moveNotice,
  suggestTitle,
  volumeStatus,
  workStatus,
  type Entry,
} from './work-entries';

const item = (progress: number | null, last_opened_at: number | null): LibraryItem => ({
  book: 1,
  title: '달',
  author: null,
  progress,
  last_opened_at,
  missing: false,
});
const volume = (item: LibraryItem, size: number | null): Volume => ({
  item,
  file_name: '달',
  size,
});

it.each([
  ['소금바람 연대기', ['소금바람 연대기 1-100화', '소금바람 연대기 101-200화']],
  ['달빛', ['달빛 제1권', '달빛 제2권']],
  ['등대', ['등대 (상)', '등대 (하)']],
  ['등대', ['등대', '등대 외전']],
  ['바람', ['바람', '달빛']],
  ['1권', ['1권', '2권']],
  ['달빛 정류장', ['달빛 정류장 1'.normalize('NFD'), '달빛 정류장 2']],
])('작품 제목의 처음 값: %s', (expected, titles) => {
  expect(suggestTitle(titles)).toBe(expected);
});

it.each([
  ['2/3 파일 · 41%', 0.414, 5],
  ['2/3 파일', null, 5],
  ['파일 3개 · 새 책', null, null],
])('작품의 상태: %s', (expected, progress, opened) => {
  const volumes = Array.from({ length: 3 }, () => volume(item(null, null), 1));
  const work = { work: 1, title: '달', position: 2, progress, volumes, removed: 0 };
  expect(workStatus({ ...item(0.1, opened), work })).toBe(expected);
});

it.each([
  ['2.1MB · 다 읽음', 1, 5, 2_202_010],
  ['640KB · 읽는 중 · 28%', 0.28, 5, 655_360],
  ['1KB · 안 읽음', null, null, 14],
  ['안 읽음', null, null, null],
])('파일의 상태: %s', (expected, progress, opened, size) => {
  expect(volumeStatus(volume(item(progress, opened), size))).toBe(expected);
});

it('한 칸을 옮기면 나머지는 차례를 지킨다', () => {
  expect(moved(['가', '나', '다', '라'], 3, 1)).toEqual(['가', '라', '나', '다']);
  expect(moved(['가', '나', '다', '라'], 0, 2)).toEqual(['나', '다', '가', '라']);
});

const [moves, goes] = ['이미 다른 작품에 든 책이 있습니다. "달"의', '"달" 묶음은 없어집니다.'];
it.each([
  [`${moves} 파일 2개가 옮겨 오고, ${goes}`, 2, 0],
  [
    `${moves} 파일 2개가 옮겨 오고, ${goes} 서재에서 뺀 파일 1개는 다시 넣어도 이 작품으로 돌아오지 않습니다.`,
    2,
    1,
  ],
  [
    `${moves} 파일 1개가 옮겨 오고, ${goes} 서재에서 뺀 파일 1개는 다시 넣어도 이 작품으로 돌아오지 않습니다.`,
    1,
    1,
  ],
  [`${moves} 파일 1개가 옮겨 옵니다. 서재에서 뺀 파일 2개는 "달" 묶음에 남습니다.`, 1, 2],
])('옮기기 전에 알릴 말: %s', (expected, count, removed) => {
  const volumes = Array.from({ length: count }, () => volume(item(null, null), 1));
  const work = { work: 1, title: '달', position: 1, progress: null, volumes, removed };
  const book = item(null, null);
  const entry = count > 1 ? { ...book, work } : { ...book, hidden_work: { title: '달', removed } };
  expect(moveNotice(entry)).toBe(expected);
});

it('작품에 들지 않은 책을 옮길 때는 알릴 것이 없다', () => {
  expect(moveNotice(item(0.5, 5))).toBeNull();
});

// 폴더의 묶음(#228)

const novel = (book: number, group?: number): LibraryItem => ({
  book,
  title: `${book}권`,
  author: null,
  progress: null,
  last_opened_at: null,
  missing: false,
  ...(group && { group }),
});
const folder = (group: number, title: string, parent?: number): ShelfGroup => ({
  group,
  title,
  folder: true,
  ...(parent && { parent }),
});
/** 칸마다 `이름(권수, 함께 풀리는 폴더)`와 그 안. */
const outline = (entries: readonly Entry[]): unknown[] =>
  entries.map((entry) =>
    isGroup(entry)
      ? [`${entryTitle(entry)} ${groupStatus(entry)} ${entry.folders}`, outline(entry.items)]
      : entry.book,
  );
const shelfOf = (groups: ShelfGroup[], items: LibraryItem[]) =>
  groupedShelf({ continue: null, items, groups });

it('하위 폴더의 묶음은 폴더 안에서 책보다 앞에 있다', () => {
  const groups = [folder(1, '소설'), { group: 3, title: '밤' }, folder(2, '판타지', 1)];
  expect(outline(shelfOf(groups, [novel(1, 1), novel(2, 2), novel(3), novel(4, 3)]))).toEqual([
    ['소설 폴더 · 2권 1', [['판타지 폴더 · 1권 0', [2]], 1]],
    ['밤 묶음 · 1권 0', [4]],
    3,
  ]);
});

it('책 없이 하위 폴더 하나만 든 폴더는 한 칸으로 줄이고, 풀 때는 맨 위의 것을 푼다', () => {
  const groups = [folder(1, '가'), folder(2, '나', 1), folder(3, '다', 2), folder(4, '라', 1)];
  // 책이 없는 `라`는 보이지 않으므로 `가`에는 하위 폴더가 하나다.
  const [only] = shelfOf(groups, [novel(1, 3), novel(2, 3)]);
  expect(outline([only])).toEqual([['가 / 나 / 다 폴더 · 2권 2', [1, 2]]]);
  expect(entryKey(only)).toBe('group-1');
  // 책이 생기면 줄이지 않는다.
  expect(outline(shelfOf(groups, [novel(1, 3), novel(2, 1)]))).toEqual([
    ['가 폴더 · 2권 2', [['나 / 다 폴더 · 1권 1', [1]], 2]],
  ]);
  expect(outline(shelfOf(groups, [novel(1, 3), novel(2, 4)]))).toEqual([
    [
      '가 폴더 · 2권 3',
      [
        ['나 / 다 폴더 · 1권 1', [1]],
        ['라 폴더 · 1권 0', [2]],
      ],
    ],
  ]);
});

it('책이 하나도 없는 폴더의 묶음은 숨기고, 직접 만든 빈 묶음은 남긴다', () => {
  const groups = [folder(1, '가'), folder(2, '나', 1), { group: 3, title: '밤' }];
  expect(outline(shelfOf(groups, [novel(1)]))).toEqual([['밤 묶음 · 0권 0', []], 1]);
});

it('다른 묶음 안에 있는 묶음도 번호로 찾는다', () => {
  const groups = [folder(1, '가'), folder(2, '나', 1), folder(3, '다', 2)];
  const shelf = shelfOf(groups, [novel(1, 1), novel(2, 2), novel(3, 3)]);
  expect(findGroup(shelf, 3)?.title).toBe('다');
  expect(findGroup(shelf, 4)).toBeUndefined();
  expect(itemsIn(findGroup(shelf, 1)!).map(({ book }) => book)).toEqual([3, 2, 1]);
  const entered = enteredEntries(shelf, ['group-1', 'group-2', 'group-9']);
  expect(entered.map(entryTitle)).toEqual(['가', '나']);
});
