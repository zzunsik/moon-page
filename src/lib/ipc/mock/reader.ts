import type { Candidate } from '../types/Candidate';
import type { Direction } from '../types/Direction';
import type { Paragraph } from '../types/Paragraph';
import type { ReadyBook } from '../types/ReadyBook';
import type { SeekTo } from '../types/SeekTo';
import type { Segment } from '../types/Segment';
import type { SegmentAt } from '../types/SegmentAt';
import type { ViewPos } from '../types/ViewPos';

// 모두 지어낸 문장이다.
const sentences = [
  '막차가 떠난 정류장에 등불 하나가 남았다.',
  '이안은 젖은 외투를 벗어 난로 옆에 걸었다.',
  '바람이 창틀을 두드릴 때마다 찻잔이 조금씩 떨렸다.',
  '"오늘은 아무도 오지 않을 거예요."',
  '노인은 대답 대신 오래된 지도를 펼쳐 놓았다.',
  '강 건너 마을의 불빛이 하나둘 꺼지고, 물소리만 또렷하게 남았다.',
  '지도에는 이름 없는 길이 붉은 실처럼 이어져 있었다.',
  '달이 구름을 벗어나자 언덕의 윤곽이 드러났다.',
  '그는 편지를 다시 접어 주머니 깊숙이 넣었다.',
];

const shapes = {
  /** 장 셋. 한 장이 몇 쪽이다. */
  short: { chapters: 3, paragraphs: 24, long: false },
  /** 장이 아주 짧아 화면 하나에 여럿이 들어간다. */
  tiny: { chapters: 12, paragraphs: 2, long: false },
  /** 가운데 장이 둘로 나뉜 긴 문단 하나다. 띄어쓰기 없는 영문도 있다. */
  long: { chapters: 3, paragraphs: 8, long: true },
  /** 조각 하나가 실제 상한(43,000자)에 가깝다. */
  full: { chapters: 6, paragraphs: 540, long: false },
} as const;

/** 한 쪽짜리 책. 여는 흐름을 볼 때 쓴다. */
const lighthouse = ['제1화 등대', '바람이 불자 등대의 불빛이 흔들렸다.'];

const bytes = (text: string) => new TextEncoder().encode(text).length;
/** 문단 사이의 빈 줄. 조각의 범위에는 들어가고 문단에는 들어가지 않는다. */
const BLANK = 2;

function write(shape: (typeof shapes)[keyof typeof shapes]): Segment[] {
  const segments: Segment[] = [];
  let at = 0;
  let turn = 0;
  const add = (chapter: number, texts: string[], { heading = false, continued = false } = {}) => {
    const start = at;
    const paragraphs = texts.map((t, i): Paragraph => {
      const b = at;
      at += bytes(t) + BLANK;
      return heading && i === 0 ? { b, t, heading } : { b, t };
    });
    segments.push({ start, end: at, chapter, ...(continued && { continued }), paragraphs });
  };
  const paragraph = (count: number) =>
    // 자리마다 글이 달라야 빠지거나 겹친 글자가 드러난다.
    Array.from({ length: count }, () => {
      turn += 1;
      return `${sentences[(turn * 7) % sentences.length]} ${turn}번째 밤이었다.`;
    }).join(' ');

  for (let chapter = 0; chapter < shape.chapters; chapter += 1) {
    const title = `제${chapter + 1}화 ${chapter + 1}번째 정류장`;
    if (shape.long && chapter === 1) {
      add(chapter, [title, `${paragraph(60)} ${'moonlight'.repeat(30)} ${paragraph(20)}`], {
        heading: true,
      });
      add(chapter, [paragraph(40), paragraph(2)], { continued: true });
    } else {
      const body = Array.from({ length: shape.paragraphs }, (_, i) => paragraph((i % 3) + 1));
      add(chapter, [title, ...body], { heading: true });
    }
  }
  return segments;
}

function single([title, ...texts]: string[]): Segment[] {
  let end = 0;
  const paragraphs = [title, ...texts].map((t, i): Paragraph => {
    const b = end;
    end += bytes(t) + BLANK;
    return i === 0 ? { b, t, heading: true } : { b, t };
  });
  return [{ start: 0, end, chapter: null, paragraphs }];
}

/** `reader_*` 명령의 목 응답을 만드는 지어낸 책. `at`은 읽던 위치(바이트)다. */
export function mockBook(shape: string, at = 0) {
  const segments =
    shape === 'lighthouse' ? single(lighthouse) : write(shapes[shape as keyof typeof shapes]);
  let read = at;

  const place = (byte: number): SegmentAt => {
    const segment = segments.filter(({ start }) => start <= byte).at(-1) ?? segments[0];
    const para = Math.max(0, segment.paragraphs.filter(({ b }) => b <= byte).length - 1);
    const { b, t } = segment.paragraphs[para];
    let ch = 0;
    while (ch < t.length && b + bytes(t.slice(0, ch + 1)) <= byte) ch += 1;
    return { segment, para, ch };
  };

  return {
    segments,
    ready: (session: number): ReadyBook => ({
      session,
      book: 1,
      title: shape === 'lighthouse' ? '등대지기의 밤' : '달빛 정류장',
      encoding: 'UTF-8',
      start: place(read),
    }),
    segment: (from: number, direction: Direction): Segment | null =>
      segments.find(({ start, end }) => (direction === 'next' ? start : end) === from) ?? null,
    seek: (to: SeekTo): SegmentAt => {
      if (to === 'start') return place(0);
      if (to === 'end') {
        const segment = segments[segments.length - 1];
        const para = segment.paragraphs.length - 1;
        return { segment, para, ch: segment.paragraphs[para].t.length };
      }
      if ('byte' in to) return place(to.byte);
      return place(segments.find(({ chapter }) => chapter === to.chapter)!.start);
    },
    save: ({ seg, para, ch }: ViewPos): void => {
      const { b, t } = segments.find(({ start }) => start === seg)!.paragraphs[para];
      read = b + bytes(t.slice(0, ch));
    },
  };
}

/** `reader_open`이 `choose`를 돌려줄 때의 후보. */
export const mockCandidates: Candidate[] = [
  {
    book: 7,
    title: '달빛 정류장',
    author: '이안',
    file_name: '달빛 정류장.txt',
    byte: 420,
    size: 1000,
    last_opened_at: new Date(2024, 10, 2).getTime(),
  },
  {
    book: 8,
    title: '달빛 정류장(개정판)',
    author: null,
    file_name: null,
    byte: null,
    size: null,
    last_opened_at: null,
  },
];
