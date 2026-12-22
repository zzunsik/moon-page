import type { OpenResult } from '../types/OpenResult';

/** `reader_open` 명령의 목 응답. */
export const mockOpenResult: OpenResult = {
  type: 'ready',
  session: 1,
  book: 7,
  title: '등대지기의 밤',
  encoding: 'UTF-8',
  start: {
    segment: {
      start: 0,
      end: 96,
      chapter: null,
      paragraphs: [
        { b: 0, t: '제1화 등대', heading: true },
        { b: 16, t: '바람이 불자 등대의 불빛이 흔들렸다.' },
      ],
    },
    para: 0,
    ch: 0,
  },
};
