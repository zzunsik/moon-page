import type { AppError } from '../types/AppError';
import type { BookEvent } from '../types/BookEvent';
import type { Bookmark } from '../types/Bookmark';
import type { Candidate } from '../types/Candidate';
import type { Direction } from '../types/Direction';
import type { EncodingPreview } from '../types/EncodingPreview';
import type { ErrorCode } from '../types/ErrorCode';
import type { OpenResult } from '../types/OpenResult';
import type { Paragraph } from '../types/Paragraph';
import type { ReadyBook } from '../types/ReadyBook';
import type { SearchEvent } from '../types/SearchEvent';
import type { SearchHit } from '../types/SearchHit';
import type { SeekTo } from '../types/SeekTo';
import type { Segment } from '../types/Segment';
import type { SegmentAt } from '../types/SegmentAt';
import type { Toc } from '../types/Toc';
import type { TocItem } from '../types/TocItem';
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

interface Shape {
  chapters: number;
  paragraphs: number;
  long: boolean;
  /** 장 뒤에서 건너뛰는 바이트. */
  gap?: number;
  /** 장 제목. 적지 않으면 "제1화 1번째 정류장"이다. */
  title?: (chapter: number) => string;
  /** 장 제목이 없어 글자 수로 나눈 책. */
  parts?: boolean;
  /** 처음 연 책처럼 장이 아니라 고정 창으로 나눈다. */
  windows?: boolean;
  /** 장 제목을 한 줄씩 적은 목차가 앞에 붙는다. 색인 전에는 목차의 줄도 제목으로 준다. */
  contents?: boolean;
  /** 장 몇 개마다 장 제목 바로 위에 부 제목이 붙는다. */
  sections?: number;
  /** 문단 안에서도 줄을 바꾼다. `blank`는 빈 줄로, `indent`는 전각 빈칸 들여쓰기로 문단을 나눈 파일이다. */
  breaks?: 'blank' | 'indent';
}

const longTitle = (chapter: number) =>
  `제${chapter + 1}화 ${chapter === 1 ? 'moonlight'.repeat(20) : '막차를 놓친 사람들이 비 내리는 정류장에서 새벽까지 기다리며 나눈 이야기 '.repeat(4).trim()}`;

const shapes = {
  /** 장 셋. 한 장이 몇 쪽이다. */
  short: { chapters: 3, paragraphs: 24, long: false },
  /** 장이 아주 짧아 화면 하나에 여럿이 들어간다. 장 사이에 어느 조각에도 들지 않는 빈 줄이 있다. */
  tiny: { chapters: 12, paragraphs: 2, long: false, gap: 100 },
  /** `tiny`와 같지만 장 사이에 틈이 없다. Rust는 장 뒤의 빈 줄을 그 장에 넣어, 장의 끝으로 가면 그 장이 나온다. */
  brief: { chapters: 12, paragraphs: 2, long: false },
  /** 가운데 장이 둘로 나뉜 긴 문단 하나다. 띄어쓰기 없는 영문도 있다. */
  long: { chapters: 3, paragraphs: 8, long: true },
  /** 조각 하나가 실제 상한(43,000자)에 가깝다. */
  full: { chapters: 6, paragraphs: 540, long: false },
  /** 목차가 서랍보다 길다. */
  serial: { chapters: 40, paragraphs: 6, long: false },
  /** 장이 수천 개다. */
  many: { chapters: 5000, paragraphs: 1, long: false },
  /** `many`와 같지만 세 장마다 하나는 이름이 길어 여러 줄이 된다. */
  many_names: {
    chapters: 5000,
    paragraphs: 1,
    long: false,
    title: (chapter) =>
      chapter % 3 === 0 ? longTitle(chapter) : `제${chapter + 1}화 ${chapter + 1}번째 정류장`,
  },
  /** 장을 찾지 못했다. */
  parts: { chapters: 3, paragraphs: 24, long: false, parts: true },
  /** 장 이름이 아주 길다. 둘째는 띄어쓰기도 없다. */
  names: {
    chapters: 3,
    paragraphs: 24,
    long: false,
    title: longTitle,
  },
  /** 처음 연 책. 조각 하나에 장이 여럿이라 제목이 쪽 중간에 온다. `&indexing`과 함께 연다. */
  fresh: { chapters: 5, paragraphs: 40, long: false, windows: true },
  /** `fresh`와 같지만 장이 짧다. */
  fresh_short: { chapters: 200, paragraphs: 3, long: false, windows: true },
  /** `fresh`와 같지만 장이 짧고 많다. 장 이름은 한 줄에 다 들어가지 않는다(Rust가 제목으로 보는 40자 안). */
  fresh_many: {
    chapters: 500,
    paragraphs: 4,
    long: false,
    windows: true,
    title: (chapter) =>
      `제${chapter + 1}화 막차를 놓친 사람이 비 내리는 정류장에서 새벽까지 나눈 이야기`,
  },
  /** `fresh`와 같지만 앞의 목차가 한 쪽을 넘는다. */
  fresh_contents: { chapters: 30, paragraphs: 3, long: false, windows: true, contents: true },
  /** `fresh`와 같지만 다섯 장마다 부 제목이 붙는다. */
  fresh_sections: { chapters: 150, paragraphs: 3, long: false, windows: true, sections: 5 },
  /** `fresh`와 같지만 장 이름이 아주 길다. Rust는 40자가 넘는 줄을 제목으로 보지 않아 실제로는 이보다 짧다. */
  fresh_names: { chapters: 4, paragraphs: 5, long: false, windows: true, title: longTitle },
  /** 문단 안에서도 줄을 바꾼 글(#239). 줄머리와 줄 끝에 빈칸이 있는 줄과, 화면보다 긴 줄도 있다. */
  lines: { chapters: 3, paragraphs: 20, long: false, breaks: 'blank' },
  /** `lines`와 글은 같고, 빈 줄 대신 들여쓰기로 문단을 나눈 파일이다. */
  lines_indent: { chapters: 3, paragraphs: 20, long: false, breaks: 'indent' },
  /** 가운데 장이 줄 4,000개짜리 문단 하나라 두 조각으로 나뉜다. */
  lines_long: { chapters: 3, paragraphs: 3, long: true, breaks: 'blank' },
} satisfies Record<string, Shape>;

/** 폭이 없어 그려지지 않는 글자. Rust는 이런 글자만 있는 줄도 문단으로 준다. */
const unseen = {
  zwsp: '\u200b',
  zwnj: '\u200c',
  zwj: '\u200d',
  wj: '\u2060',
  bom: '\ufeff',
  /** 높이도 없는 문단이 된다. Rust는 주지 않는다. */
  space: ' ',
};
/** `edges`에서 조각의 처음과 끝에 잇는 문단 수. 한 쪽을 넘는다. */
const EDGE = 45;

/**
 * 그려지지 않는 문단을 섞는다. 책 이름 뒤에 점을 찍고 적는다(`short.zwsp`).
 *
 * - `unseen`의 이름: 문단마다 뒤에 하나씩 넣는다. `mixed`면 높이가 있는 다섯 가지를 번갈아 넣는다.
 * - `edges`: 조각의 처음과 끝에 이어서 넣는다. 장 제목은 맨 앞에 둔다.
 * - `whole`: 둘째 조각을 모두 바꾼다.
 */
function hollow(texts: string[], how: string, segment: number, heading: boolean): string[] {
  const { zwsp, space, ...others } = unseen;
  if (how === 'edges') {
    const edge = Array<string>(EDGE).fill(zwsp);
    const head = heading ? 1 : 0;
    return [...texts.slice(0, head), ...edge, ...texts.slice(head), ...edge];
  }
  if (how === 'whole') return segment === 1 ? texts.map(() => zwsp) : texts;
  const kinds =
    how === 'mixed' ? [zwsp, ...Object.values(others)] : [{ zwsp, space, ...others }[how]!];
  return texts.flatMap((text, i) => [text, kinds[i % kinds.length]]);
}

/** 한 쪽짜리 책. 여는 흐름을 볼 때 쓴다. */
const lighthouse = ['제1화 등대', '바람이 불자 등대의 불빛이 흔들렸다.'];

const bytes = (text: string) => new TextEncoder().encode(text).length;
/** 문단 사이의 빈 줄. 조각의 범위에는 들어가고 문단에는 들어가지 않는다. */
const BLANK = 2;

/** 검색어의 상한(문자 수), 결과의 상한, 한 번에 보내는 결과 수, 앞뒤 문맥의 길이(문자 수). */
const SEARCH = { query: 1_000, hits: 10_000, batch: 50, before: 12, after: 40 };

/** 견줄 문자들. 글의 문자와 하나씩 짝이 맞는다. */
const folded = (chars: string[]) => chars.map((c) => (c === '\n' ? ' ' : c.toLowerCase()));

/** 글자 수로 나눈 부분의 이름. */
const partTitle = (index: number) => `${index + 1}부분`;

function write(shape: Shape, how?: string): Segment[] {
  const segments: Segment[] = [];
  let at = 0;
  let turn = 0;
  /** 문단 앞의 들여쓰기와 문단 뒤의 줄바꿈(바이트). 문단의 글에는 들어가지 않는다. */
  const [before, after] = shape.breaks === 'indent' ? [bytes('\u3000'), 1] : [0, BLANK];
  /** 앞의 `headings`개가 제목이다. */
  const add = (chapter: number, texts: string[], { headings = 0, continued = false } = {}) => {
    const start = at;
    const all = how ? hollow(texts, how, segments.length, headings > 0) : texts;
    const paragraphs = all.map((t, i): Paragraph => {
      const b = at + (i < headings ? 0 : before);
      at = b + bytes(t) + after;
      return i < headings ? { b, t, heading: true } : { b, t };
    });
    segments.push({ start, end: at, chapter, ...(continued && { continued }), paragraphs });
  };
  const paragraph = (count: number) =>
    // 자리마다 글이 달라야 빠지거나 겹친 글자가 드러난다.
    Array.from({ length: count }, () => {
      turn += 1;
      return `${sentences[(turn * 7) % sentences.length]} ${turn}번째 밤이었다.`;
    }).join(' ');
  /** 줄 `count`개짜리 문단. Rust처럼 줄바꿈은 LF로, 줄머리와 줄 끝의 빈칸은 파일대로 둔다. */
  const broken = (count: number) =>
    Array.from({ length: count }, (_, i) => {
      const kind = i % 6;
      if (kind === 3) return paragraph(3);
      turn += 1;
      if (kind === 0) return `"${turn}번째 등불이 보여?"`;
      if (kind === 1) return `이안이 ${turn}번째로 물었다.   `;
      if (kind === 2) return `     ${turn}번째 별 하나`;
      if (kind === 4) return `\t${turn}번째 별 둘${' '.repeat(80)}`;
      return `노인은 ${turn}번째에도 대답하지 않았다.\u3000`;
    })
      .join('\n')
      // 문단의 앞뒤 빈칸은 Rust가 뺀다.
      .trim();
  const shortLines = (count: number) =>
    Array.from({ length: count }, () => {
      turn += 1;
      return `${turn}번째 별이 떴다.`;
    }).join('\n');

  const titleOf = (chapter: number) =>
    shape.title?.(chapter) ?? `제${chapter + 1}화 ${chapter + 1}번째 정류장`;
  if (shape.contents) {
    const titles = Array.from({ length: shape.chapters }, (_, chapter) => titleOf(chapter));
    add(0, titles, { headings: titles.length });
  }
  for (let chapter = 0; chapter < shape.chapters; chapter += 1) {
    const title = titleOf(chapter);
    if (shape.parts) {
      add(
        chapter,
        Array.from({ length: shape.paragraphs }, (_, i) => paragraph((i % 3) + 1)),
      );
    } else if (shape.breaks && shape.long && chapter === 1) {
      add(chapter, [title, shortLines(2_800)], { headings: 1 });
      add(chapter, [shortLines(1_200)], { continued: true });
    } else if (shape.breaks) {
      const body = Array.from({ length: shape.paragraphs }, (_, i) => broken((i % 7) + 1));
      add(chapter, [title, ...body], { headings: 1 });
    } else if (shape.long && chapter === 1) {
      add(chapter, [title, `${paragraph(60)} ${'moonlight'.repeat(30)} ${paragraph(20)}`], {
        headings: 1,
      });
      add(chapter, [paragraph(40), paragraph(2)], { continued: true });
    } else {
      const body = Array.from({ length: shape.paragraphs }, (_, i) => paragraph((i % 3) + 1));
      const section =
        shape.sections && chapter % shape.sections === 0
          ? [`제${chapter / shape.sections + 1}부 긴 겨울`]
          : [];
      add(chapter, [...section, title, ...body], { headings: section.length + 1 });
    }
    at += shape.gap ?? 0;
  }
  return shape.windows ? inWindows(segments) : segments;
}

/** 조각 하나의 상한(글자 수). Rust의 `MAX_CHARS`(crates/moon-text/src/segment.rs)와 같다. */
const MAX_CHARS = 43_000;

/** 장마다 나눈 글을 이어 상한을 넘지 않는 고정 창으로 다시 나눈다. */
function inWindows(chapters: Segment[]): Segment[] {
  const windows: Segment[] = [];
  let chars = Infinity;
  for (const paragraph of chapters.flatMap(({ paragraphs }) => paragraphs)) {
    const length = paragraph.t.length + BLANK;
    const { b } = paragraph;
    if (chars + length > MAX_CHARS) {
      windows.push({ start: b, end: b, chapter: null, paragraphs: [] });
      chars = 0;
    }
    const last = windows.at(-1)!;
    last.paragraphs.push(paragraph);
    last.end = b + bytes(paragraph.t) + BLANK;
    chars += length;
  }
  return windows;
}

/**
 * 장을 모를 때 나누는 조각. Rust의 `Segments`(crates/moon-text/src/segment.rs)를 목차 없이 부른 것과 같다.
 * 문단 경계에서만 나눈다.
 */
function unsplit({ segments, size }: ReturnType<typeof mockBook>) {
  const all = segments.flatMap(({ paragraphs }) => paragraphs);
  const length = ({ t }: Paragraph) => t.length + BLANK;
  /** 첫 문단 `from`부터 끝 문단 `to` 앞까지. */
  const cut = (from: number, to: number): Segment => ({
    start: from === 0 ? 0 : all[from].b,
    end: all[to]?.b ?? size,
    chapter: null,
    paragraphs: all.slice(from, to),
  });
  /** `from`에서 시작하는 조각이 끝나는 문단. */
  const endAfter = (from: number): number => {
    let to = from + 1;
    for (let chars = length(all[from]); to < all.length; to += 1) {
      chars += length(all[to]);
      if (chars > MAX_CHARS) break;
    }
    return to;
  };
  /** `to`에서 끝나는 조각이 `limit`자를 넘지 않고 시작하는 문단. */
  const startBefore = (to: number, limit: number): number => {
    let from = to;
    for (let chars = 0; from > 0; from -= 1) {
      chars += length(all[from - 1]);
      if (chars > limit) break;
    }
    return from;
  };
  return {
    /** `byte`가 든 조각. */
    at(byte: number): Segment {
      const next = all.findIndex(({ b }) => b > byte);
      const holds = Math.max(0, (next < 0 ? all.length : next) - 1);
      const whole = endAfter(0) === all.length;
      const from = whole ? 0 : startBefore(holds, MAX_CHARS / 2);
      return cut(from, endAfter(from));
    },
    next(from: number): Segment | null {
      const first = all.findIndex(({ b }) => b >= from);
      return first < 0 ? null : cut(first, endAfter(first));
    },
    prev(from: number): Segment | null {
      const next = all.findIndex(({ b }) => b >= from);
      const to = next < 0 ? all.length : next;
      return to === 0 ? null : cut(startBefore(to, MAX_CHARS), to);
    },
  };
}

function single([title, ...texts]: string[]): Segment[] {
  let end = 0;
  const paragraphs = [title, ...texts].map((t, i): Paragraph => {
    const b = end;
    end += bytes(t) + BLANK;
    return i === 0 ? { b, t, heading: true } : { b, t };
  });
  // 장이 하나뿐이면 Rust는 장으로 보지 않고 부분 하나로 둔다.
  return [{ start: 0, end, chapter: 0, paragraphs }];
}

/** 고를 수 있는 인코딩. Rust의 `CHOICES`(crates/moon-text/src/encoding.rs)와 같다. */
const encodings = ['UTF-8', 'EUC-KR', 'UTF-16LE', 'UTF-16BE', 'Shift_JIS', 'GBK', 'Big5'];

/**
 * UTF-8로 쓴 글을 `encoding`으로 잘못 읽은 글과, 글자마다 시작하는 바이트. 한글과 ASCII가 아닌 글자는 모두
 * "?"로 둔다. 그대로 두면 앱의 글꼴에 없는 글자를 OS마다 다르게 그린다.
 */
function misread(text: string, encoding: string): { t: string; starts: number[] } {
  const decoder = new TextDecoder(encoding);
  const raw = new TextEncoder().encode(text);
  const starts: number[] = [];
  let t = '';
  let start = 0;
  raw.forEach((_, i) => {
    const last = i === raw.length - 1;
    const decoded = decoder.decode(raw.subarray(i, i + 1), { stream: !last });
    if (decoded) {
      const shown = [...decoded].map((c) => (/[\x20-\x7e가-힣]/.test(c) ? c : '?'));
      starts.push(...shown.map(() => start));
      t += shown.join('');
      start = i + 1;
    }
  });
  // 마지막 글자 바로 뒤.
  starts.push(raw.length);
  return { t, starts };
}

/** 문장마다 줄을 바꿔 쓴 것으로 본다. 줄을 잇지 않으면 문장 하나가 문단 하나다. */
const splitLines = (paragraphs: Paragraph[]): Paragraph[] =>
  paragraphs.flatMap(({ b, t, heading }) => {
    if (heading) return [{ b, t, heading }];
    // 문단 안의 줄바꿈이 남은 글은 하드 랩으로 보지 않은 것이라 이은 줄도 없다.
    if (t.includes('\n')) return [{ b, t }];
    let at = b;
    return t.split(/(?<=[.?!]"?) /).map((line) => {
      const one = { b: at, t: line };
      at += bytes(line) + 1;
      return one;
    });
  });

export interface Reading {
  /** 책은 UTF-8이다. 다른 것으로 읽으면 깨진 글이 되고 장 제목도 찾지 못한다. */
  encoding?: string;
  /** 거짓이면 끊긴 줄을 잇지 않는다. */
  unwrap?: boolean;
}

/** 지어낸 책의 조각과 그 안의 자리. */
export function mockBook(name: string, { encoding = 'UTF-8', unwrap = true }: Reading = {}) {
  const [shape, how] = name.split('.');
  const written =
    shape === 'lighthouse' ? single(lighthouse) : write(shapes[shape as keyof typeof shapes], how);
  const right = encoding === 'UTF-8';
  /** 잘못 읽은 문단의 글자마다 시작하는 바이트. 문단의 처음부터 센다. */
  const misreadStarts = new Map<Paragraph, number[]>();
  const segments = written.map((segment): Segment => {
    const lines = unwrap ? segment.paragraphs : splitLines(segment.paragraphs);
    if (right) return { ...segment, paragraphs: lines };
    const paragraphs = lines.map(({ b, t }) => {
      const read = misread(t, encoding);
      const paragraph = { b, t: read.t };
      misreadStarts.set(paragraph, read.starts);
      return paragraph;
    });
    return { ...segment, paragraphs };
  });
  /** 문단에서 `ch`번째 글자가 시작하는 바이트. 문단의 처음부터 센다. */
  const startOf = (paragraph: Paragraph, ch: number): number =>
    misreadStarts.get(paragraph)?.[ch] ?? bytes(paragraph.t.slice(0, ch));
  const endOf = (paragraph: Paragraph): number =>
    paragraph.b + (misreadStarts.get(paragraph)?.at(-1) ?? bytes(paragraph.t));

  const parts = !right || shape === 'lighthouse' || shape === 'parts';
  const items: TocItem[] = segments
    .filter(({ chapter }, i) => chapter !== segments[i - 1]?.chapter)
    .map(({ start, paragraphs }, i) => ({
      title: parts ? partTitle(i) : paragraphs[0].t,
      byte: start,
    }));

  /** 조각 안의 자리. 빈 줄이면 다음 글자의 자리고, 뒤에 글자가 없으면 마지막 문단의 끝이다. */
  const placeIn = (segment: Segment, byte: number): SegmentAt => {
    const { paragraphs } = segment;
    const next = paragraphs.findIndex((each) => endOf(each) > byte);
    const para = next < 0 ? paragraphs.length - 1 : next;
    const { b, t } = paragraphs[para];
    // 글자마다 앞에서부터 세면 줄이 수천 개인 문단의 끝에서 몇 초가 걸린다(#282). 반씩 좁혀 찾는다.
    let ch = 0;
    let end = t.length;
    while (ch < end) {
      const middle = Math.ceil((ch + end) / 2);
      if (b + startOf(paragraphs[para], middle) <= byte) ch = middle;
      else end = middle - 1;
    }
    return { segment, para, ch };
  };
  const place = (byte: number): SegmentAt =>
    placeIn(segments.find(({ end }) => end > byte) ?? segments[segments.length - 1], byte);

  /** 그 자리부터 40자. 조각의 끝이라 모자라면 앞의 글로 채운다. */
  const snippet = ({ seg, para, ch }: ViewPos): string => {
    const { paragraphs } = segments.find(({ start }) => start === seg)!;
    const before = [
      ...paragraphs.slice(0, para).map(({ t }) => t),
      paragraphs[para].t.slice(0, ch),
    ];
    const at = [...before.join(' ')].length;
    const text = [...paragraphs.map(({ t }) => t).join(' ')];
    const end = Math.min(text.length, at + 40);
    return text
      .slice(Math.min(at, Math.max(0, end - 40)), end)
      .join('')
      .trim();
  };

  /** 문단마다 앞에서부터, 겹치지 않게 찾는다. */
  function* find(query: string): Generator<SearchHit> {
    const wanted = folded([...query.normalize('NFC')]);
    const joined = wanted.join('');
    for (const paragraph of segments.flatMap(({ paragraphs }) => paragraphs)) {
      const { b, t } = paragraph;
      const chars = [...t];
      const text = folded(chars);
      if (!text.join('').includes(joined)) continue;
      for (let at = 0; at + wanted.length <= text.length; at += 1) {
        if (!wanted.every((c, i) => text[at + i] === c)) continue;
        const end = at + wanted.length;
        yield {
          byte: b + startOf(paragraph, chars.slice(0, at).join('').length),
          before: chars.slice(Math.max(0, at - SEARCH.before), at).join(''),
          match: chars.slice(at, end).join(''),
          after: chars.slice(end, end + SEARCH.after).join(''),
        };
        at = end - 1;
      }
    }
  }

  return {
    find,
    title: shape === 'lighthouse' ? '등대지기의 밤' : '달빛 정류장',
    segments,
    snippet,
    toc: { type: 'ready', kind: parts ? 'parts' : 'chapters', items } satisfies Toc,
    place,
    placeIn,
    /** 원본의 크기(바이트). */
    size: segments[segments.length - 1].end,
    /** 자리의 원본 바이트. 없는 자리면 `null`이다. 책과 다르게 나눈 조각이면 `among`에 넘긴다. */
    byte: ({ seg, para, ch }: ViewPos, among: readonly Segment[] = segments): number | null => {
      const paragraph = among.find(({ start }) => start === seg)?.paragraphs[para];
      if (!paragraph || ch > paragraph.t.length) return null;
      return paragraph.b + startOf(paragraph, ch);
    },
  };
}

interface Session {
  book: number;
  /** 지금 읽는 방법. */
  reading: Required<Reading>;
  /** 고르고 아직 책에 쓰지 않은 것. */
  chosen: Reading;
  /** 읽는 자리의 원본 바이트. 읽는 방법을 바꿔도 그대로다. */
  byte: number;
  /** 어느 책에서 이어 읽을지 고르는 중이면 그 후보. */
  choosing: Candidate[] | null;
  /** 어느 책의 파일인지 확인했다. 그 전의 위치는 책에 쓰지 않는다. */
  confirmed: boolean;
  unsaved: number | null;
  /** 책을 다 읽었고 아직 쓰지 않았다. */
  finished: boolean;
  /** 다시 열기 전의 세션. */
  resume: number | null;
  /** 열었을 때의 파일. */
  version: number;
  /** 장을 모를 때 보낸 조각. 색인이 끝난 뒤에도 화면은 이 조각의 자리를 저장한다. */
  sent?: Segment[];
  /** 도는 검색. 하나만 돈다. */
  search?: Search;
  /** 받은 검색 가운데 가장 나중에 누른 것의 순번. */
  searchOrder?: number;
}

interface Search {
  id: number;
  cancelled: boolean;
}

/** 확인하지 못하고 닫은 세션이 읽던 곳. */
interface Left {
  session: number;
  book: number;
  byte: number | null;
  finished: boolean;
  chosen: Reading;
  version: number;
}

interface ReaderOptions {
  /** 열라고 한 책의 읽던 위치. */
  at?: number;
  /** 있으면 열 때 묻는다. */
  candidates?: Candidate[] | null;
  /** `identity` 알림이 올 때까지 책을 확인하지 않은 것으로 둔다. */
  unconfirmed?: boolean;
  /** `index_ready` 알림이 올 때까지 장 색인을 만드는 중으로 둔다. */
  indexing?: boolean;
  /** 색인이 끝나기 전에는 Rust처럼 장을 모르고 나눈다. 색인이 끝나면 조각의 경계가 달라진다. */
  unsplit?: boolean;
  /** 감지한 인코딩. 책은 UTF-8이라 다른 것이면 깨져 보인다. */
  detected?: string;
}

const fail = (code: ErrorCode): AppError => ({ code, retry: false });

/**
 * `reader_*` 명령의 목. 세션과 위치를 Rust의 `Reader`(crates/moon-library/src/open.rs)처럼 다룬다.
 *
 * - 세션 번호는 열거나 고를 때마다 새로 준다. 열지 못하면 번호를 쓰지 않는다.
 * - 열려 있지 않은 번호는 닫기 말고는 모두 `invalid_input`이다.
 * - 고른 책을 확인했으면 다시 열 때 묻지 않는다. 열라고 한 책은 고른 책으로 바뀐다.
 * - 확인하지 못한 세션의 위치는 책에 쓰지 않고, 그 세션을 다시 열 때만 쓴다. 파일이 바뀌었으면 버린다.
 *
 * - 색인이 끝나기 전에는 목차가 `pending`이고, 장으로 가면 `index_pending`이다. 조각에도 장 번호가 없다.
 * - 북마크는 바이트 차례로 두고, 같은 바이트에 또 더하면 있던 것을 준다. 처음 연 책을 합치면(F-1) 북마크도
 *   옮기고, 후보에서 잘못 고른 책이면(F-2) 그 책에 둔다.
 * - 다 읽은 책도 위치처럼 확인한 뒤에 적는다. 새 판으로 밝혀지면 앞에 적은 것을 지운다.
 * - 검색어를 세션보다 먼저 살핀다. 거절해도 앞 검색은 그대로 돌고, 새 검색을 시작하거나 닫으면 취소된다.
 *   더 나중에 누른 검색을 이미 받았으면 늦게 온 것은 찾지 않고 취소로 끝낸다.
 *
 * - 고른 인코딩과 줄 잇기는 위치처럼 책을 확인한 뒤에 책에 쓴다. 바꾸면 읽던 바이트에서 다시 보이고, 북마크의
 *   글도 새 글이 된다. 색인이 끝날 때까지 목차는 다시 `pending`이고, 하던 검색은 취소된다.
 *
 * 다른 점: 위치를 0.5초 모으지 않고 바로 쓰고, 색인이 끝나기 전에도 조각을 장에서 나눈다(`unsplit`을 켜면
 * Rust처럼 나눈다. 고정 창으로 나눈 책은 `fresh`로 시작하는 것이고, 색인이 끝나도 그대로다). 검색은 두 조각으로
 * 나뉜 문단을 이어서 보지 않고, 자모가 나뉜 글은 검색어만 합친다.
 */
export class MockReader {
  /** 책마다 저장된 위치(바이트). */
  readonly positions = new Map<number, number>();
  /** 책마다의 북마크. */
  readonly bookmarks = new Map<number, Bookmark[]>();
  /** 책마다 고른 것. */
  readonly overrides = new Map<number, Reading>();
  /** 다 읽은 책. */
  readonly finished = new Set<number>();
  /** 책마다 마지막으로 연 때와 떠난 때. 처음 여는 책은 없다. */
  readonly visits = new Map<number, { opened: number; left: number }>();
  #lastBookmark = 0;
  /** 읽는 방법을 바꾸고 북마크의 글을 아직 고치지 않은 책. */
  readonly #stale = new Set<number>();
  readonly #shape: string;
  /** 바르게 읽은 책. */
  readonly #book: ReturnType<typeof mockBook>;
  readonly #texts = new Map<string, ReturnType<typeof mockBook>>();
  readonly #options: ReaderOptions;
  readonly #sessions = new Map<number, Session>();
  /** 지운 책 → 고른 책. */
  readonly #replaced = new Map<number, number>();
  /** 어느 책의 파일인지 알아 다시 묻지 않는 책. */
  readonly #known = new Set<number>();
  #last = 0;
  #lastSearch = 0;
  #left: Left | null = null;
  #version = 0;
  #indexed: boolean;

  constructor(shape: string, options: ReaderOptions = {}) {
    this.#shape = shape;
    this.#book = mockBook(shape);
    this.#options = options;
    this.#indexed = !options.indexing;
    for (const { book, byte, finished, last_opened_at: at } of options.candidates ?? []) {
      if (byte !== null) this.positions.set(book, byte);
      if (at !== null) this.visits.set(book, { opened: at, left: at });
      if (finished) this.finished.add(book);
    }
  }

  /** 닫지 않은 세션의 번호. */
  get sessions(): number[] {
    return [...this.#sessions.keys()];
  }

  /** 책의 크기(바이트). */
  get size(): number {
    return this.#book.size;
  }

  /** 원본을 다른 내용으로 바꾼다. 글은 그대로 두고 바뀐 것으로만 본다. */
  replaceFile(): void {
    this.#version += 1;
  }

  /** `resume`은 다시 열기 전의 세션이다. */
  open(asked: number, resume: number | null = null): OpenResult {
    const { candidates, at } = this.#options;
    const book = this.#replaced.get(asked) ?? asked;
    if (candidates && !this.#known.has(book)) {
      const session = this.#add({
        book,
        reading: this.#readingOf({}),
        chosen: {},
        byte: 0,
        choosing: candidates,
        confirmed: false,
        unsaved: null,
        finished: false,
        resume,
        version: this.#version,
      });
      return { type: 'choose', session, candidates };
    }
    if (at !== undefined && !this.positions.has(book)) this.positions.set(book, at);
    return { type: 'ready', ...this.#ready(book, resume) };
  }

  /** 실패하면 그대로 두어 다시 고를 수 있다. */
  choose(session: number, pick: number | null): ReadyBook {
    const found = this.#sessions.get(session);
    if (!found?.choosing) throw fail('invalid_input');
    if (pick !== null && !found.choosing.some(({ book }) => book === pick)) {
      throw fail('invalid_input');
    }
    this.#sessions.delete(session);
    const book = pick ?? found.book;
    if (book !== found.book) this.#replaced.set(found.book, book);
    // 새 책이면 이 파일의 것이라 확인하지 않아도 다시 묻지 않는다.
    if (pick === null || !this.#options.unconfirmed) this.#known.add(book);
    return this.#ready(book, found.resume);
  }

  segment(session: number, from: number, direction: Direction): Segment | null {
    const unsplit = this.#unsplitOf(session);
    if (unsplit) {
      const segment = unsplit[direction](from);
      return segment && this.#remember(session, segment);
    }
    const { segments } = this.#textOf(session);
    const found =
      direction === 'next'
        ? segments.find(({ start }) => start >= from)
        : segments.filter(({ end }) => end <= from).at(-1);
    return found ? this.#sent(found) : null;
  }

  toc(session: number): Toc {
    const { toc } = this.#textOf(session);
    return this.#indexed ? toc : { type: 'pending' };
  }

  seek(session: number, to: SeekTo): SegmentAt {
    const text = this.#textOf(session);
    const unsplit = this.#unsplitOf(session);
    if (unsplit && (typeof to === 'string' || 'byte' in to)) {
      if (to === 'end') return this.#placeUnsplit(session, unsplit.prev(Infinity)!, Infinity);
      const byte = to === 'start' ? 0 : to.byte;
      return this.#placeUnsplit(session, unsplit.at(byte), byte);
    }
    if (to === 'start') return this.#place(text, 0);
    if (to === 'end') return this.#place(text, Infinity);
    if ('byte' in to) return this.#place(text, to.byte);
    if (!this.#indexed) throw fail('index_pending');
    const chapter = text.toc.items[to.chapter];
    if (!chapter) throw fail('invalid_input');
    return this.#place(text, chapter.byte);
  }

  /**
   * 검색의 번호를 돌려주고, 결과는 그 뒤에 보낸다. 묶음을 보내기 전마다 `pause`를 기다린다. 기다리는 동안
   * 취소되거나 원본이 바뀔 수 있다.
   */
  search(
    session: number,
    query: string,
    order: number,
    send: (event: SearchEvent) => void,
    pause: () => Promise<void>,
  ): number {
    const wanted = query.trim();
    if (!wanted) throw fail('invalid_input');
    if ([...wanted].length > SEARCH.query) throw fail('input_too_long');
    const reading = this.#reading(session);
    this.#lastSearch += 1;
    if (order <= (reading.searchOrder ?? 0)) {
      send({ type: 'cancelled' });
      return this.#lastSearch;
    }
    reading.searchOrder = order;
    if (reading.search) reading.search.cancelled = true;
    const search: Search = { id: this.#lastSearch, cancelled: false };
    reading.search = search;
    void this.#find(reading, search, wanted, send, pause);
    return search.id;
  }

  /** 없는 번호면 아무 일도 하지 않는다. */
  cancelSearch(id: number): void {
    for (const { search } of this.#sessions.values()) {
      if (search?.id === id) search.cancelled = true;
    }
  }

  async #find(
    { version, reading }: Session,
    search: Search,
    query: string,
    send: (event: SearchEvent) => void,
    pause: () => Promise<void>,
  ): Promise<void> {
    const found = this.#text(reading).find(query);
    let total = 0;
    let truncated = false;
    send({ type: 'progress', done_bytes: this.size, total_bytes: this.size });
    for (let more = true; more;) {
      const items: SearchHit[] = [];
      while (more && items.length < SEARCH.batch) {
        const next = found.next();
        truncated = !next.done && total === SEARCH.hits;
        more = !next.done && !truncated;
        if (next.done || truncated) break;
        items.push(next.value);
        total += 1;
      }
      await pause();
      if (search.cancelled) return send({ type: 'cancelled' });
      if (version !== this.#version) return send({ type: 'failed', code: 'file_changed' });
      if (items.length > 0) send({ type: 'hits', items });
    }
    send({ type: 'done', total, truncated });
  }

  /** 세션에서 지금 읽는 책. */
  bookOf(session: number): number {
    return this.#reading(session).book;
  }

  /** 저장하고 원본 바이트를 돌려준다. */
  save(session: number, at: ViewPos): number {
    const reading = this.#reading(session);
    const byte = this.#byteOf(session, at);
    if (byte === null) throw fail('invalid_input');
    reading.byte = byte;
    reading.unsaved = byte;
    this.#write(reading);
    return byte;
  }

  /** `end` 뒤에 글이 없으면 참이다. `finish`면 그때 다 읽은 것으로 적는다. */
  seenEnd(session: number, end: number, finish: boolean): boolean {
    const reading = this.#reading(session);
    if (reading.version !== this.#version) throw fail('file_changed');
    const isLast = !this.#textOf(session).segments.some((segment) => segment.end > end);
    if (isLast && finish) {
      reading.finished = true;
      this.#write(reading);
    }
    return isLast;
  }

  /** `segment`에서 시작하는 조각 안의 자리. */
  places(session: number, segment: number, bytes: number[]): ViewPos[] {
    const text = this.#textOf(session);
    const sent = this.#reading(session).sent ?? [];
    const found = [...sent, ...text.segments].find(
      ({ start, end }) => start === segment && bytes.every((byte) => byte <= end),
    );
    if (!found || bytes.some((byte) => byte < found.start || byte > found.end)) {
      throw fail('invalid_input');
    }
    return bytes.map((byte) => {
      const at = text.placeIn(found, byte);
      return { seg: segment, para: at.para, ch: at.ch };
    });
  }

  addBookmark(session: number, at: ViewPos): Bookmark {
    const { book } = this.#reading(session);
    const text = this.#textOf(session);
    const byte = this.#byteOf(session, at);
    if (byte === null) throw fail('invalid_input');
    const whole = text.byte(at) === byte;
    const { segment, para, ch } = text.place(byte);
    return this.mark(book, byte, text.snippet(whole ? at : { seg: segment.start, para, ch }));
  }

  /** 고를 수 있는 인코딩마다 첫 세 줄. */
  previews(session: number): EncodingPreview[] {
    const { reading } = this.#reading(session);
    return this.#choices(reading).map((encoding) => ({
      encoding,
      lines: this.#text({ ...reading, encoding })
        .segments.flatMap(({ paragraphs }) => paragraphs)
        .slice(0, 3)
        .map(({ t }) => [...t].slice(0, 60).join('')),
    }));
  }

  setEncoding(session: number, encoding: string): SegmentAt {
    if (!this.#choices(this.#reading(session).reading).includes(encoding)) {
      throw fail('invalid_input');
    }
    return this.#change(session, { encoding });
  }

  setUnwrap(session: number, unwrap: boolean): SegmentAt {
    return this.#change(session, { unwrap });
  }

  #change(session: number, chosen: Reading): SegmentAt {
    const found = this.#reading(session);
    const { encoding, unwrap } = found.reading;
    found.reading = { encoding, unwrap, ...chosen };
    found.chosen = { ...found.chosen, ...chosen };
    const same = encoding === found.reading.encoding && unwrap === found.reading.unwrap;
    if (!same) {
      this.#indexed = false;
      if (found.search) found.search.cancelled = true;
      found.unsaved = found.byte;
      // 옛 글의 조각으로는 새 글의 자리를 찾을 수 없다.
      found.sent = undefined;
    }
    this.#write(found);
    const unsplit = this.#unsplitOf(session);
    if (unsplit) return this.#placeUnsplit(session, unsplit.at(found.byte), found.byte);
    return this.#place(this.#textOf(session), found.byte);
  }

  #choices({ encoding }: Required<Reading>): string[] {
    return [...new Set([...encodings, this.#options.detected ?? 'UTF-8', encoding])];
  }

  #readingOf(chosen: Reading): Required<Reading> {
    return { encoding: this.#options.detected ?? 'UTF-8', unwrap: true, ...chosen };
  }

  #text(reading: Required<Reading>): ReturnType<typeof mockBook> {
    const key = `${reading.encoding} ${reading.unwrap}`;
    const text = this.#texts.get(key) ?? mockBook(this.#shape, reading);
    this.#texts.set(key, text);
    return text;
  }

  #textOf(session: number): ReturnType<typeof mockBook> {
    return this.#text(this.#reading(session).reading);
  }

  /** 북마크를 적는다. 시험이 미리 넣을 때도 쓴다. */
  mark(book: number, byte: number, snippet?: string): Bookmark {
    const marks = this.bookmarks.get(book) ?? [];
    const known = marks.find((each) => each.byte === byte);
    if (known) return known;
    this.#lastBookmark += 1;
    const text = this.#text(this.#readingOf(this.overrides.get(book) ?? {}));
    const at = text.place(byte);
    const added = {
      id: this.#lastBookmark,
      byte,
      snippet: snippet ?? text.snippet({ seg: at.segment.start, para: at.para, ch: at.ch }),
      created_at: Date.now(),
    };
    this.bookmarks.set(
      book,
      [...marks, added].sort((a, b) => a.byte - b.byte),
    );
    return added;
  }

  listBookmarks(book: number): Bookmark[] {
    return this.bookmarks.get(book) ?? [];
  }

  /** 이미 없으면 아무 일도 하지 않는다. */
  removeBookmark(id: number): void {
    for (const [book, marks] of this.bookmarks) {
      this.bookmarks.set(
        book,
        marks.filter((each) => each.id !== id),
      );
    }
  }

  /** 없는 번호면 아무 일도 하지 않는다. */
  close(session: number): void {
    const closed = this.#sessions.get(session);
    this.#sessions.delete(session);
    if (closed?.search) closed.search.cancelled = true;
    const visit = closed && this.visits.get(closed.book);
    if (closed?.confirmed && visit) visit.left = Date.now();
    const chose = Object.keys(closed?.chosen ?? {}).length > 0;
    if (closed && !closed.confirmed && (closed.unsaved !== null || closed.finished || chose)) {
      const { book, unsaved: byte, finished, chosen, version } = closed;
      this.#left = { session, book, byte, finished, chosen, version };
    }
  }

  /** 전체 해시의 결과를 마지막에 연 세션에 적용한다. */
  apply(event: BookEvent): void {
    if (event.type === 'index_ready') this.#indexed = true;
    const session = this.#sessions.get(this.#last);
    if (event.type !== 'identity' || !session) return;
    if (event.kind === 'merged') {
      if (event.saved_byte !== null) this.positions.set(event.book, event.saved_byte);
      session.unsaved = null;
      this.#mergeBookmarks(session.book, event.book);
    }
    // 다 읽은 것은 옛 판이다.
    if (event.kind === 'new_edition') this.finished.delete(event.book);
    session.book = event.book;
    session.confirmed = true;
    this.#known.add(event.book);
    this.#write(session);
  }

  /** 뒤에서 하던 북마크의 글 고치기를 끝낸다. 바뀐 글이 있으면 참이고, 그때 Rust는 `bookmarks_changed`를 보낸다. */
  rewriteBookmarks(): boolean {
    let changed = false;
    for (const book of this.#stale) {
      const text = this.#text(this.#readingOf(this.overrides.get(book) ?? {}));
      const marks = this.listBookmarks(book).map((mark) => {
        const { segment, para, ch } = text.place(mark.byte);
        const snippet = text.snippet({ seg: segment.start, para, ch });
        changed ||= snippet !== mark.snippet;
        return { ...mark, snippet };
      });
      this.bookmarks.set(book, marks);
    }
    this.#stale.clear();
    return changed;
  }

  #mergeBookmarks(from: number, into: number): void {
    const chosen = this.#options.candidates?.some(({ book }) => book === from);
    if (chosen || from === into) return;
    const kept = this.listBookmarks(into);
    const moved = this.listBookmarks(from).filter(
      ({ byte }) => !kept.some((each) => each.byte === byte),
    );
    this.bookmarks.set(
      into,
      [...kept, ...moved].sort((a, b) => a.byte - b.byte),
    );
    this.bookmarks.delete(from);
  }

  /** 장을 모르고 나누는 중이면 나누는 것. */
  #unsplitOf(session: number): ReturnType<typeof unsplit> | null {
    if (this.#indexed || !this.#options.unsplit) return null;
    return unsplit(this.#textOf(session));
  }

  #remember(session: number, segment: Segment): Segment {
    const reading = this.#reading(session);
    reading.sent = [segment, ...(reading.sent ?? [])];
    return segment;
  }

  #placeUnsplit(session: number, segment: Segment, byte: number): SegmentAt {
    return this.#textOf(session).placeIn(this.#remember(session, segment), byte);
  }

  #byteOf(session: number, at: ViewPos): number | null {
    const text = this.#textOf(session);
    return text.byte(at, this.#reading(session).sent ?? []) ?? text.byte(at);
  }

  #sent(segment: Segment): Segment {
    return this.#indexed ? segment : { ...segment, chapter: null };
  }

  #place(text: ReturnType<typeof mockBook>, byte: number): SegmentAt {
    const at = text.place(byte);
    return { ...at, segment: this.#sent(at.segment) };
  }

  #write(session: Session): void {
    if (!session.confirmed) return;
    if (session.unsaved !== null) this.positions.set(session.book, session.unsaved);
    session.unsaved = null;
    if (session.finished) this.finished.add(session.book);
    session.finished = false;
    if (Object.keys(session.chosen).length === 0) return;
    this.overrides.set(session.book, { ...this.overrides.get(session.book), ...session.chosen });
    session.chosen = {};
    this.#stale.add(session.book);
  }

  #add(session: Session): number {
    this.#last += 1;
    this.#sessions.set(this.#last, session);
    return this.#last;
  }

  #ready(book: number, resume: number | null): ReadyBook {
    const confirmed = !this.#options.unconfirmed;
    const candidate = this.#options.candidates?.find((each) => each.book === book);
    // 열면 위치 줄이 생긴다.
    const saved = this.positions.get(book) ?? 0;
    this.positions.set(book, saved);
    const last = this.visits.get(book);
    const finished = this.finished.has(book);
    this.visits.set(book, { opened: Date.now(), left: Date.now() });
    const left = this.#left;
    const same = left?.session === resume && left?.book === book && left?.version === this.#version;
    const unsaved = left && same ? left.byte : null;
    const chosen = left && same ? left.chosen : {};
    const picked = { ...this.overrides.get(book), ...chosen };
    const reading = this.#readingOf(picked);
    const text = this.#text(reading);
    const version = this.#version;
    const session = this.#add({
      book,
      reading,
      chosen,
      byte: unsaved ?? saved,
      choosing: null,
      confirmed,
      unsaved,
      finished: !!left && same && left.finished,
      resume: null,
      version,
    });
    this.#write(this.#sessions.get(session)!);
    const from = unsaved ?? saved;
    const start = this.#unsplitOf(session)
      ? this.#placeUnsplit(session, this.#unsplitOf(session)!.at(from), from)
      : this.#place(text, from);
    const byte = this.#byteOf(session, {
      seg: start.segment.start,
      para: start.para,
      ch: start.ch,
    })!;
    return {
      session,
      book,
      title: candidate?.title ?? this.#book.title,
      encoding: reading.encoding,
      ...(!reading.unwrap && { unwrap: false }),
      // 목에서는 책을 틀리게 감지했을 때만 의심한다.
      ...(!picked.encoding && reading.encoding !== 'UTF-8' && { suspect: true }),
      start,
      byte,
      size: this.#book.size,
      ...(last && { last_opened_at: last.opened }),
      ...(last && byte > 0 && { resumed: { left_at: last.left, finished } }),
    };
  }

  #reading(session: number): Session {
    const found = this.#sessions.get(session);
    if (!found || found.choosing) throw fail('invalid_input');
    return found;
  }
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

/** 다 읽은 책과, 자리가 파일의 끝이지만 다 읽지 않은 책. */
export const finishedCandidates: Candidate[] = [
  { ...mockCandidates[0], byte: 420, finished: true },
  { ...mockCandidates[0], book: 8, title: '달빛 정류장(개정판)', byte: 1000 },
];

/** 후보 스무 권. 제목이 길고, 띄어쓰기 없는 것도 있다. */
export const manyCandidates: Candidate[] = Array.from({ length: 20 }, (_, i) => ({
  book: 101 + i,
  title:
    i % 2 === 0
      ? `${i + 1}번째로 막차를 놓친 사람이 비 내리는 정류장에서 새벽까지 기다리며 적어 둔 긴 이야기`
      : `${i + 1}${'moonlight'.repeat(12)}`,
  author: null,
  file_name: `${'달빛정류장'.repeat(10)}_${i + 1}.txt`,
  byte: 50 * i,
  size: 1000,
  last_opened_at: new Date(2024, 10, 2).getTime(),
}));
