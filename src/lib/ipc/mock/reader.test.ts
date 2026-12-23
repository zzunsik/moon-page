import { describe, expect, it } from 'vitest';
import type { SearchEvent } from '../types/SearchEvent';
import { mockBook, MockReader } from './reader';

describe('MockReader.rewriteBookmarks', () => {
  it('바꾼 뒤에도 북마크의 글은 고칠 때까지 옛 글이고, 바뀐 글이 있을 때만 참이다', () => {
    const reader = new MockReader('short', { detected: 'GBK' });
    const { session } = reader.open(1);
    const old = reader.mark(1, 1500).snippet;
    reader.setEncoding(session, 'UTF-8');
    expect(reader.listBookmarks(1)[0].snippet).toBe(old);

    expect(reader.rewriteBookmarks()).toBe(true);

    const { segment, para, ch } = mockBook('short').place(1500);
    const written = mockBook('short').snippet({ seg: segment.start, para, ch });
    expect(reader.listBookmarks(1)[0].snippet).toBe(written);
    reader.setEncoding(session, 'UTF-8');
    expect(reader.rewriteBookmarks()).toBe(false);
  });
});

describe('MockReader.places', () => {
  for (const shape of ['short', 'tiny']) {
    it(`조각의 끝은 다음 조각이 아니라 마지막 문단의 끝이다: ${shape}`, () => {
      const { segments } = mockBook(shape);
      const reader = new MockReader(shape);
      const opened = reader.open(1);
      for (const { start, end, paragraphs } of segments) {
        const last = paragraphs.length - 1;
        expect(reader.places(opened.session, start, [end])).toEqual([
          { seg: start, para: last, ch: paragraphs[last].t.length },
        ]);
      }
    });
  }

  it('빈 줄은 다음 문단의 처음이고, 조각 밖이면 오류다', () => {
    const { segments } = mockBook('short');
    const [{ start, paragraphs }, next] = segments;
    const reader = new MockReader('short');
    const { session } = reader.open(1);
    expect(reader.places(session, start, [paragraphs[1].b - 1])).toEqual([
      { seg: start, para: 1, ch: 0 },
    ]);
    expect(() => reader.places(session, start, [next.end])).toThrow(
      expect.objectContaining({ code: 'invalid_input' }),
    );
  });
});

describe('MockReader.search', () => {
  it('나중에 누른 검색이 먼저 와도 남고, 늦게 온 것은 취소로 끝난다', async () => {
    const reader = new MockReader('short');
    const { session } = reader.open(1);
    const events: Record<number, SearchEvent[]> = { 1: [], 2: [], 3: [] };
    const search = (order: number, query: string) =>
      reader.search(
        session,
        query,
        order,
        (event) => events[order].push(event),
        async () => {},
      );
    search(2, '붉은 실');
    search(1, '밤');
    expect(() => search(3, ' ')).toThrow(expect.objectContaining({ code: 'invalid_input' }));
    await new Promise((resolve) => setTimeout(resolve));
    expect(events[1]).toEqual([{ type: 'cancelled' }]);
    expect(events[2].at(-1)).toMatchObject({ type: 'done', truncated: false });
    search(3, '밤');
    await new Promise((resolve) => setTimeout(resolve));
    expect(events[3].at(-1)).toMatchObject({ type: 'done' });
  });
});
