import { expect, it } from 'vitest';
import { mockBooks, mockLibrary, mockRemove } from './library';
import {
  mockAddToWork,
  mockCreateWork,
  mockNextFile,
  mockRemoveVolume,
  mockReorderWork,
  mockSeries,
  mockSeriesWork,
  naturally,
} from './works';

// 목이 Rust(crates/moon-library/src/open/tests/works.rs)와 같은 결과를 내는지 본다.
const rows = [...mockBooks, ...mockSeries];
const works = [mockSeriesWork];
const shown = (books = rows, all = works) => mockLibrary(books, 'recent', all).items;

it('자연 정렬이 Rust와 같다', () => {
  const huge = `등대 ${'9'.repeat(30)}권`;
  for (const expected of [
    ['1', '2', '10'],
    ['등대 상', '등대 중', '등대 하'],
    ['1부 2권', '1부 10권', '2부 1권'],
    ['등대', '등대 2', '등대 10'],
    ['등대 2권', '등대 3권'.normalize('NFD'), '등대 10권', huge],
  ]) {
    expect([...expected].reverse().sort(naturally)).toEqual(expected);
  }
  expect(naturally('달 002', '달 2')).toBe(0);
});

it('작품은 마지막으로 읽은 책 한 칸이다', () => {
  const { items, continue: card } = mockLibrary(rows, 'recent', works);
  expect(items).toHaveLength(7);
  expect(items[0]).toMatchObject({ book: 8, work: { position: 2, volumes: { length: 3 } } });
  expect(items[0].work!.progress).toBeCloseTo((2_202_010 + 0.28 * 2_411_725) / 5_872_026);
  expect(card!.item).toEqual(items[0]);
});

it('다른 작품에서 옮기면 한 권만 남은 작품은 풀린다', () => {
  const pair = mockCreateWork(works, rows, ' 새 작품 ', [8, 2]);
  expect(pair.map(({ title, books }) => [title, books])).toEqual([
    ['소금바람 연대기', [7, 9]],
    ['새 작품', [2, 8]],
  ]);
  expect(mockAddToWork(pair, rows, 2, [9]).map(({ books }) => books)).toEqual([[2, 8, 9]]);
});

it('기록을 남기고 뺀 책은 자리를 지킨다', () => {
  const kept = mockRemoveVolume(works, 8, false);
  const left = mockRemove(rows, 8);
  const moved = mockReorderWork(kept, left, 1, [9, 7]);
  expect(moved[0].books).toEqual([9, 8, 7]);
  expect(shown(mockRemove(left, 7), moved).every(({ work }) => !work)).toBe(true);
  expect(mockRemoveVolume(works, 8, true)[0]).toMatchObject({ books: [7, 9], last: null });
});

it('서재에서 뺀 책의 수를 작품과, 한 권만 보이는 작품에 적는다', () => {
  const kept = mockRemoveVolume(works, 8, false);
  const left = mockRemove(rows, 8);
  expect(shown()[0].work!.removed).toBe(0);
  expect(shown(left, kept).find(({ work }) => work)!.work!.removed).toBe(1);

  const alone = shown(mockRemove(left, 9), kept).find(({ book }) => book === 7)!;
  expect(alone.work).toBeUndefined();
  expect(alone.hidden_work).toEqual({ title: '소금바람 연대기', removed: 2 });
  expect(shown().filter(({ hidden_work }) => hidden_work)).toEqual([]);
});

it('Rust가 거절하는 값이면 같은 코드를 던진다', () => {
  const invalid = { code: 'invalid_input', retry: false };
  for (const run of [
    () => mockCreateWork(works, rows, '작품', [1]),
    () => mockCreateWork(works, rows, '작품', [1, 1]),
    () => mockCreateWork(works, rows, ' ', [1, 2]),
    () => mockCreateWork(works, rows, '작품', [1, 99]),
    () => mockAddToWork(works, rows, 1, [7]),
    () => mockReorderWork(works, rows, 1, [7, 8]),
    () => mockReorderWork(works, rows, 9, [7, 8]),
  ]) {
    expect(run).toThrow(expect.objectContaining(invalid));
  }
  expect(() => mockCreateWork(works, rows, '가'.repeat(501), [1, 2])).toThrow(
    expect.objectContaining({ code: 'input_too_long' }),
  );
});

it('다음 파일은 뺀 책을 건너뛰고 마지막 권이면 없다', () => {
  const file_name = '소금바람 연대기 201-250화';
  const expected = { finished: '소금바람 연대기 1-100화', book: 9, file_name, missing: false };
  expect(mockNextFile(works, mockRemove(rows, 8), 7)).toEqual(expected);
  expect(mockNextFile(works, rows, 9)).toBeNull();
  expect(mockNextFile(works, rows, 1)).toBeNull();
});
