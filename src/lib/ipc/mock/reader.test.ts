import { describe, expect, it } from 'vitest';
import { mockBook, MockReader } from './reader';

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
