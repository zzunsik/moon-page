import { expect, it } from 'vitest';
import type { Segment } from '../ipc/types/Segment';
import { foundIn } from './found';

const segment = (start: number, end: number, texts: string[], continued?: true): Segment => ({
  start,
  end,
  chapter: null,
  continued,
  paragraphs: texts.map((t, i) => ({ b: start + i * 100, t })),
});

const first = segment(0, 200, ['앞 문단', '긴 문단이 여기서']);
const next = segment(200, 300, ['나뉜다. 끝.'], true);
const found = { at: { segment: first, para: 1, ch: 6 }, text: '여기서 나뉜다' };

it('조각의 끝에 걸친 글은 다음 조각의 처음까지 강조한다', () => {
  expect(foundIn(first, found)).toEqual({ para: 1, ch: 6, length: 3 });
  expect(foundIn(next, found)).toEqual({ para: 0, ch: 0, length: 3 });
});

it('이어지지 않는 조각과 다 들어간 글은 다음 조각에서 강조하지 않는다', () => {
  expect(foundIn(segment(200, 300, ['나뉜다.']), found)).toBeNull();
  expect(foundIn(next, { ...found, text: '여기서' })).toBeNull();
  expect(foundIn(segment(300, 400, ['나뉜다.'], true), found)).toBeNull();
});

it('조각을 다르게 나눴어도 같은 문단을 찾는다', () => {
  expect(foundIn(segment(100, 200, ['긴 문단이 여기서']), found)).toMatchObject({ para: 0, ch: 6 });
});
