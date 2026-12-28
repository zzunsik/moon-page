import { describe, expect, it } from 'vitest';
import type { Segment } from '../ipc/types/Segment';
import { KEEP_CHARS, nearest, ReadingPace } from './reading-pace';

const segment = (start: number, texts: string[]): Segment => ({
  start,
  end: start + 100,
  chapter: null,
  continued: false,
  paragraphs: texts.map((t, i) => ({ b: start + i, t, heading: false })),
});
const short = Array.from({ length: 10 }, (_, i) => `${i}번째 등불`);
const [one, two] = [segment(0, short), segment(100, short)];

/** `from`을 읽고 `ms` 뒤에 `to`를 읽으면 빠른지. */
function quick(from: [Segment, number], to: [Segment, number], ms: number, all = [one, two]) {
  const pace = new ReadingPace();
  pace.isQuick(all, ...from, 1000);
  return pace.isQuick(all, ...to, 1000 + ms);
}

describe('읽는 빠르기', () => {
  it('줄마다 250ms보다 덜 걸리면 빠르다', () => {
    expect(quick([one, 2], [one, 6], 4 * 240)).toBe(true);
    expect(quick([one, 2], [one, 6], 4 * 260)).toBe(false);
  });

  it('조각을 넘거나 거슬러 읽어도 사이의 문단을 센다', () => {
    expect(quick([one, 7], [two, 2], 5 * 240)).toBe(true);
    expect(quick([one, 7], [two, 2], 5 * 260)).toBe(false);
    expect(quick([two, 2], [one, 7], 5 * 240)).toBe(true);
    expect(quick([two, 2], [one, 7], 5 * 260)).toBe(false);
  });

  it('긴 문단과 줄을 바꾼 문단은 여러 줄로 센다', () => {
    const long = segment(0, ['가'.repeat(250), '나\n다\n라', '끝']);
    expect(quick([long, 0], [long, 2], 6 * 240, [long])).toBe(true);
    expect(quick([long, 0], [long, 2], 6 * 260, [long])).toBe(false);
  });

  it('누르고 있는 키는 빠르고, 멀리 건너뛴 것은 빠르지 않다', () => {
    expect(quick([one, 0], [two, 5], 15 * 33)).toBe(true);
    expect(quick([one, 0], [two, 5], 150)).toBe(false);
  });

  it('처음 읽거나 앞서 읽은 조각이 없으면 빠르지 않다', () => {
    expect(new ReadingPace().isQuick([one], one, 3, 0)).toBe(false);
    expect(quick([one, 9], [two, 0], 100, [two])).toBe(false);
  });
});

describe('빠르게 지나온 글', () => {
  const half = 'ㄱ'.repeat(KEEP_CHARS / 2);
  const [far, middle, near] = [0, 100, 200].map((start) => segment(start, [half]));

  it('가까운 것부터 상한까지만 남긴다', () => {
    expect(nearest([far, middle, near])).toEqual([middle, near]);
    expect(nearest([middle, segment(200, [half, '한 글자 더'])])).toHaveLength(1);
    expect(nearest([near, segment(300, [half, half, '넘침'])])).toEqual([]);
  });

  it('상한 안이면 모두 남긴다', () => {
    expect(nearest([one, two])).toEqual([one, two]);
    expect(nearest([])).toEqual([]);
  });
});
