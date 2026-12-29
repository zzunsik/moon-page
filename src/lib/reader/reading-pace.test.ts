import { describe, expect, it } from 'vitest';
import type { Segment } from '../ipc/types/Segment';
import { KEEP_CHARS, pauseAfter, ReadingPace, withinLimit } from './reading-pace';

const segment = (start: number, texts: string[]): Segment => ({
  start,
  end: start + 100,
  chapter: null,
  continued: false,
  paragraphs: texts.map((t, i) => ({ b: start + i, t, heading: false })),
});
const short = Array.from({ length: 10 }, (_, i) => `${i}번째 등불`);
const [one, two] = [segment(0, short), segment(100, short)];

/** 조각, 문단, 문단 안의 줄. */
type Read = [Segment, number, number?];
/** `from`을 읽고 `ms` 뒤에 `to`를 읽으면 빠른지. */
function quick(from: Read, to: Read, ms: number, all = [one, two]) {
  const pace = new ReadingPace();
  pace.isQuick(all, from[0], { para: from[1], line: from[2] }, 1000);
  return pace.isQuick(all, to[0], { para: to[1], line: to[2] }, 1000 + ms);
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

  it('긴 문단의 가운데에서 가운데로 가면 그 사이의 줄만 센다', () => {
    const long = segment(0, ['가'.repeat(950), '나'.repeat(950)]);
    expect(quick([long, 0, 2], [long, 0, 6], 4 * 240, [long])).toBe(true);
    expect(quick([long, 0, 2], [long, 0, 6], 4 * 260, [long])).toBe(false);
    expect(quick([long, 0, 8], [long, 1, 3], 5 * 240, [long])).toBe(true);
    expect(quick([long, 0, 8], [long, 1, 3], 5 * 260, [long])).toBe(false);
    expect(quick([long, 1, 3], [long, 0, 8], 5 * 240, [long])).toBe(true);
    expect(quick([long, 1, 3], [long, 0, 8], 5 * 260, [long])).toBe(false);
  });

  it('누르고 있는 키는 빠르고, 멀리 건너뛴 것은 빠르지 않다', () => {
    expect(quick([one, 0], [two, 5], 15 * 33)).toBe(true);
    expect(quick([one, 0], [two, 5], 150)).toBe(false);
  });

  it('처음에는 빠르다고 보고, 앞서 읽은 조각이 없으면 빠르지 않다고 본다', () => {
    expect(new ReadingPace().isQuick([one], one, { para: 3 }, 0)).toBe(true);
    expect(quick([one, 9], [two, 0], 100, [two])).toBe(false);
  });
});

describe('멈춘 것으로 보는 시간', () => {
  it('화면에 보이는 줄이 적으면 3초다', () => {
    expect(pauseAfter(0)).toBe(3000);
    expect(pauseAfter(8)).toBe(3000);
  });

  it('많이 보이면 빠르게 읽는 사람이 다 읽을 때까지다', () => {
    expect(pauseAfter(60)).toBe(64 * 250);
  });
});

describe('빠르게 지나온 글', () => {
  const half = 'ㄱ'.repeat(KEEP_CHARS / 2);
  const [far, near] = [0, 100].map((start) => segment(start, [half]));

  it('상한까지는 모두 남긴다', () => {
    expect(withinLimit([far, near])).toEqual([far, near]);
    expect(withinLimit([])).toEqual([]);
  });

  it('상한을 넘으면 모두 뺀다', () => {
    expect(withinLimit([segment(200, ['ㄱ']), far, near])).toEqual([]);
  });
});
