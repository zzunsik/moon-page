import { describe, expect, it } from 'vitest';
import { chapterAt, destination } from './chapters';

const items = [100, 200, 300].map((byte, i) => ({ title: `제${i + 1}화`, byte }));

describe('읽는 장', () => {
  it('시작한 자리부터 다음 장 앞까지가 그 장이다', () => {
    expect([0, 99, 100, 199, 200, 300, 9999].map((byte) => chapterAt(items, byte))).toEqual([
      null,
      null,
      0,
      0,
      1,
      2,
      2,
    ]);
    expect(chapterAt([], 50)).toBeNull();
  });
});

describe('장과 책의 처음과 끝', () => {
  it('앞뒤 장으로 가고, 더 없으면 가지 않는다', () => {
    const go = (move: 'next_chapter' | 'prev_chapter') =>
      [50, 150, 250, 350].map((byte) => destination(move, items, byte));
    expect(go('next_chapter')).toEqual([{ chapter: 0 }, { chapter: 1 }, { chapter: 2 }, null]);
    expect(go('prev_chapter')).toEqual([null, null, { chapter: 0 }, { chapter: 1 }]);
  });

  it('장 끝은 다음 장의 바로 앞이고, 첫 장 앞의 글도 장처럼 다룬다', () => {
    const go = (move: 'chapter_start' | 'chapter_end') =>
      [50, 150, 350].map((byte) => destination(move, items, byte));
    expect(go('chapter_start')).toEqual(['start', { chapter: 0 }, { chapter: 2 }]);
    expect(go('chapter_end')).toEqual([{ byte: 99 }, { byte: 199 }, 'end']);
  });

  it('목차가 없으면 책의 처음과 끝으로만 간다', () => {
    const moves = ['next_chapter', 'prev_chapter', 'chapter_start', 'chapter_end'] as const;
    expect(moves.map((move) => destination(move, [], 50))).toEqual([null, null, null, null]);
    expect(destination('book_start', [], 50)).toBe('start');
    expect(destination('book_end', [], 50)).toBe('end');
  });
});
