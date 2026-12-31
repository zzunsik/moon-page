import { expect, it } from 'vitest';
import { entryKey, groupedShelf } from '../../work-entries';
import {
  mockCreateGroup,
  mockDissolveGroup,
  mockFollowWorks,
  mockPutInGroup,
  mockRenameGroup,
  mockTakeOut,
  noGroups,
  type MockGroups,
} from './groups';
import { mockBooks, mockLibrary, mockRemove } from './library';
import {
  mockAddToWork,
  mockCreateWork,
  mockDissolveWork,
  mockRemoveVolume,
  mockSeries,
  mockSeriesWork,
  type MockWork,
} from './works';

// 목이 Rust(crates/moon-library/src/open/tests/groups.rs)와 같은 결과를 내는지 본다.
const rows = [...mockBooks, ...mockSeries];
const works = [mockSeriesWork];

/** 묶음마다 든 칸. */
const shelf = (state: MockGroups, all: MockWork[] = works, books = rows) =>
  groupedShelf(mockLibrary(books, 'added', all, state)).flatMap((entry) =>
    'shelf' in entry ? [[entry.shelf.title, entry.items.map(entryKey)]] : [],
  );
const night = mockCreateGroup(noGroups, works, rows, ' 밤 ', [4, 6]);
const both = mockCreateGroup(night, works, rows, '바다', [8, 3]);

it('작품에 든 책을 넣으면 작품이 통째로 들고, 한 묶음에만 든다', () => {
  expect(shelf(both)).toEqual([
    ['바다', ['work-1', '3']],
    ['밤', ['6', '4']],
  ]);
  expect(shelf(mockPutInGroup(both, works, rows, 1, [9, 3]))).toEqual([
    ['바다', []],
    ['밤', ['work-1', '6', '4', '3']],
  ]);
  expect(shelf(mockTakeOut(both, works, rows, [7, 4]))).toEqual([
    ['바다', ['3']],
    ['밤', ['6']],
  ]);
  expect(shelf(mockRenameGroup(both, 1, ' 가을 '))[0][0]).toBe('가을');
  expect(shelf(mockDissolveGroup(both, 2))).toEqual([['밤', ['6', '4']]]);
  expect(mockCreateGroup(mockDissolveGroup(both, 2), works, rows, '새것', [1]).groups[1]).toEqual({
    group: 3,
    title: '새것',
  });
});

it('묶음에 들지 않은 것은 묶음 뒤에 정렬대로 있고, 묶음이 없으면 목록에 적지 않는다', () => {
  const view = mockLibrary(rows, 'added', works, both);
  expect(groupedShelf(view).map(entryKey)).toEqual(['group-2', 'group-1', '5', '2', '1']);
  expect(mockLibrary(rows, 'added', works)).not.toHaveProperty('groups');
});

it('작품을 만들고, 더하고, 풀면 묶음이 Rust처럼 따라간다', () => {
  const made = mockCreateWork(works, rows, '연작', [4, 3]);
  const placed = mockFollowWorks(both, works, made, 4);
  expect(shelf(placed, made)).toEqual([
    ['바다', ['work-1']],
    ['밤', ['6', 'work-2']],
  ]);
  const added = mockAddToWork(made, rows, 2, [6]);
  const grown = mockFollowWorks(placed, made, added);
  expect(shelf(grown, added)[1]).toEqual(['밤', ['work-2']]);
  const dissolved = mockDissolveWork(added, 2);
  expect(shelf(mockFollowWorks(grown, added, dissolved), dissolved)[1]).toEqual([
    '밤',
    ['6', '4', '3'],
  ]);
});

it('한 권만 남거나 한 권만 보이는 작품의 책은 작품의 묶음에 있다', () => {
  const hidden = mockRemove(mockRemove(rows, 8), 9);
  expect(shelf(both, works, hidden)[0]).toEqual(['바다', ['7', '3']]);
  const one = mockRemoveVolume(mockRemoveVolume(works, 8, true), 9, true);
  const left = mockFollowWorks(both, works, one);
  expect(left.books[7]).toBe(2);
});

it('Rust가 거절하는 값이면 같은 코드를 던진다', () => {
  for (const run of [
    () => mockCreateGroup(noGroups, works, rows, ' ', [1]),
    () => mockCreateGroup(noGroups, works, rows, '밤', []),
    () => mockCreateGroup(noGroups, works, rows, '밤', [1, 1]),
    () => mockPutInGroup(both, works, rows, 9, [1]),
    () => mockPutInGroup(both, works, rows, 1, [99]),
    () => mockTakeOut(both, works, rows, []),
    () => mockRenameGroup(both, 9, '밤'),
    () => mockDissolveGroup(both, 9),
  ]) {
    expect(run).toThrow(expect.objectContaining({ code: 'invalid_input', retry: false }));
  }
  expect(() => mockRenameGroup(both, 1, '가'.repeat(501))).toThrow(
    expect.objectContaining({ code: 'input_too_long' }),
  );
});
