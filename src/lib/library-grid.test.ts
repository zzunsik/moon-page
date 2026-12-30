import { describe, expect, it } from 'vitest';
import { cellKey, CellHeights, cellsOf, rowsBetween, rowTops } from './library-grid';

describe('CellHeights', () => {
  it('재지 않은 칸은 모양이 같은 칸에서 처음 잰 높이로 어림한다', () => {
    const heights = new CellHeights();
    expect(heights.of('1', '새 책')).toBe(207);

    heights.note('1', '새 책', 254);
    heights.note('2', '읽는 중', 264);
    heights.note('3', '읽는 중', 290);

    expect(heights.of('3', '읽는 중')).toBe(290);
    expect(heights.of('4', '읽는 중')).toBe(264);
    expect(heights.of('5', '파일 없음')).toBe(254);
  });

  it('칸의 모양이 바뀌면 앞에서 잰 높이를 쓰지 않는다', () => {
    const heights = new CellHeights();
    heights.note('1', '새 책', 254);
    heights.note('2', '읽는 중', 264);
    expect(heights.of('1', '읽는 중')).toBe(264);
  });

  it('높이나 모양이 달라졌을 때만 바뀌었다고 알린다', () => {
    const heights = new CellHeights();
    expect(heights.note('1', '새 책', 254)).toBe(true);
    expect(heights.note('1', '새 책', 254)).toBe(false);
    expect(heights.note('1', '새 책', 255)).toBe(true);
    expect(heights.note('1', '읽는 중', 255)).toBe(true);
  });

  it('비우면 잰 높이를 모두 잊는다', () => {
    const heights = new CellHeights();
    heights.note('1', '새 책', 254);
    heights.clear();
    expect(heights.of('1', '새 책')).toBe(207);
    expect(heights.note('1', '새 책', 254)).toBe(true);
  });
});

it('줄의 높이는 그 줄에서 가장 높은 칸이다', () => {
  expect(rowTops([254, 264, 254, 254, 288], 2, 30)).toEqual([0, 294, 578, 896]);
  expect(rowTops([254], 4, 30)).toEqual([0, 284]);
  expect(rowTops([], 4, 30)).toEqual([0]);
});

it.each([
  ['가운데', 150, 250, [1, 3]],
  ['줄의 경계에 딱 맞으면 닿기만 한 줄은 뺀다', 100, 200, [1, 2]],
  ['맨 위', -500, 50, [0, 1]],
  ['격자보다 위', -500, -100, [0, 1]],
  ['격자보다 아래', 900, 1500, [3, 4]],
  ['모두', -500, 1500, [0, 4]],
])('걸친 줄: %s', (_, from, to, expected) => {
  expect(rowsBetween([0, 100, 200, 300, 400], from, to)).toEqual(expected);
});

it('책이 없으면 걸친 줄도 없다', () => {
  expect(rowsBetween([0], 0, 500)).toEqual([0, 0]);
});

it('여러 까닭으로 고른 줄이 겹쳐도 칸은 한 번씩 차례대로 나온다', () => {
  expect(cellsOf([2, 0, 2, 3], 3, 10)).toEqual([0, 1, 2, 6, 7, 8, 9]);
  // 첫 줄의 앞과 마지막 줄의 뒤는 없다.
  expect(cellsOf([-1, 0, 4], 3, 10)).toEqual([0, 1, 2]);
  expect(cellsOf([0], 4, 0)).toEqual([]);
});

describe('cellKey', () => {
  const none = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
  /** 3열로 놓인 7칸. 마지막 줄에는 6번째(0부터) 칸만 있다. */
  const from = (cell: number, key: string, held = {}) =>
    cellKey({ ...none, key, ...held }, cell, 3, 7);

  it('가운데 칸에서 네 방향으로 옮긴다', () => {
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
    expect(keys.map((key) => from(4, key))).toEqual([3, 5, 1, 6]);
  });

  it('줄의 끝에서 다음 줄로 이어지고, 첫 칸과 마지막 칸에서 멈춘다', () => {
    expect([from(2, 'ArrowRight'), from(3, 'ArrowLeft')]).toEqual([3, 2]);
    expect([from(0, 'ArrowLeft'), from(1, 'ArrowUp')]).toEqual([0, 1]);
    expect([from(6, 'ArrowRight'), from(6, 'ArrowDown')]).toEqual([6, 6]);
  });

  it('바로 아래에 칸이 없으면 마지막 칸으로 간다', () => {
    expect(from(5, 'ArrowDown')).toBe(6);
  });

  it('Home과 End로 처음과 끝에 간다', () => {
    expect([from(4, 'Home'), from(1, 'End')]).toEqual([0, 6]);
  });

  it('다른 키와 조합은 듣지 않는다', () => {
    expect(['Enter', ' ', 'Tab', 'PageDown', 'a'].map((key) => from(4, key))).toEqual(
      Array(5).fill(null),
    );
    for (const held of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey']) {
      expect(from(4, 'ArrowRight', { [held]: true }), held).toBeNull();
    }
  });
});
