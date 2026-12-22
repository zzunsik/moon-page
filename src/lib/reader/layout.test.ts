import { describe, expect, it } from 'vitest';
import { mockSettings } from '../ipc/mock/settings';
import {
  defaultTypo,
  farSegments,
  nearEdges,
  pageAt,
  pageCount,
  screenStep,
  textBox,
  toastOverflow,
  turn,
} from './layout';

describe('본문 칸', () => {
  it('최대 줄 길이와 창 너비 가운데 좁은 쪽을 따른다', () => {
    const typo = { ...defaultTypo };
    expect(textBox({ width: 1440, height: 900 }, typo)).toEqual({ width: 722, height: 752 });
    // 최소 창에서도 좌우 여백을 48px씩 남긴다(docs/DESIGN.md 6.1절).
    expect(textBox({ width: 800, height: 600 }, typo)).toEqual({ width: 704, height: 452 });
  });

  it('너비는 정수다', () => {
    const { width } = textBox({ width: 799.6, height: 600 }, defaultTypo);
    expect(width).toBe(703);
  });

  it('설정을 읽지 못했을 때의 모습은 저장한 적 없는 설정과 같다', () => {
    expect(mockSettings).toMatchObject(defaultTypo);
  });
});

describe('토스트에 비키는 높이', () => {
  it('아래 여백에 들어가면 본문을 그대로 두고, 넘친 만큼만 비킨다', () => {
    const at = (height: number, margin: 'narrow' | 'normal') =>
      toastOverflow(height, { ...defaultTypo, 'typo.margin': margin });
    expect([at(0, 'narrow'), at(46, 'narrow'), at(46, 'normal')]).toEqual([0, 0, 0]);
    expect(at(100, 'normal')).toBe(36);
  });
});

describe('쪽', () => {
  // 너비 700, 사이 48이면 쪽마다 748씩 옮긴다.
  it.each([
    [700, 1],
    [1448, 2],
    [2196, 3],
    // 글자가 단 밖으로 조금 넘친 것은 새 쪽이 아니다.
    [2199, 3],
    [0, 1],
  ])('너비 %i는 %i쪽이다', (contentWidth, count) => {
    expect(pageCount(contentWidth, 700)).toBe(count);
  });

  it.each([
    [0, 0],
    [699, 0],
    [748, 1],
    // 양쪽 정렬이나 글자 모양 때문에 왼쪽 끝을 조금 넘은 글자
    [747.4, 1],
    [-0.6, 0],
    [1496, 2],
  ])('왼쪽에서 %f 떨어진 글자는 %i번째 쪽이다', (x, page) => {
    expect(pageAt(x, 700)).toBe(page);
  });

  it('조각 안에서만 넘기고 양 끝에서는 조각을 벗어난다', () => {
    expect(turn(0, 3, 'next')).toBe(1);
    expect(turn(2, 3, 'next')).toBeNull();
    expect(turn(2, 3, 'prev')).toBe(1);
    expect(turn(0, 3, 'prev')).toBeNull();
    expect(turn(0, 1, 'next')).toBeNull();
  });
});

describe('스크롤', () => {
  it('한 화면 넘기면 온전히 보이던 마지막 줄이 맨 위로 온다', () => {
    // 572px에는 35px 줄이 16개 온전히 보인다.
    expect(screenStep(572, 35)).toBe(15 * 35);
    expect(screenStep(60, 70)).toBe(70);
  });

  it('끝이 화면 두 개 안으로 오면 붙인다', () => {
    const view = 500;
    const heights = [4000];
    expect(nearEdges({ top: 999, view, heights })).toEqual({ prev: true, next: false });
    expect(nearEdges({ top: 1000, view, heights })).toEqual({ prev: false, next: false });
    expect(nearEdges({ top: 2500, view, heights })).toEqual({ prev: false, next: false });
    expect(nearEdges({ top: 2501, view, heights })).toEqual({ prev: false, next: true });
    // 화면보다 짧으면 양쪽 모두다.
    expect(nearEdges({ top: 0, view, heights: [100] })).toEqual({ prev: true, next: true });
  });

  it('조각이 넷이 되면 먼 쪽을 뺀다', () => {
    const view = 500;
    const heights = [9000, 9000, 9000, 9000];
    expect(farSegments({ top: 26_000, view, heights })).toEqual({ prev: 1, next: 0 });
    expect(farSegments({ top: 9_500, view, heights })).toEqual({ prev: 0, next: 1 });
    expect(farSegments({ top: 9_500, view, heights: heights.slice(1) })).toEqual({
      prev: 0,
      next: 0,
    });
  });

  it('빼면 곧 다시 붙여야 하는 짧은 조각은 두고, 붙이고 빼기를 되풀이하지 않는다', () => {
    const view = 500;
    const short = Array.from({ length: 8 }, () => 100);
    expect(farSegments({ top: 200, view, heights: short })).toEqual({ prev: 0, next: 0 });
    for (const top of [0, 1200, 2500, 4900, 9000]) {
      const heights = Array.from({ length: 60 }, () => 200);
      const far = farSegments({ top, view, heights });
      const left = heights.slice(far.prev, heights.length - far.next);
      const near = nearEdges({ top: top - 200 * far.prev, view, heights: left });
      // 뺀 쪽을 바로 다시 붙이지 않는다.
      expect(far.prev > 0 && near.prev, `위 ${top}`).toBe(false);
      expect(far.next > 0 && near.next, `아래 ${top}`).toBe(false);
    }
  });
});
