import { describe, expect, it } from 'vitest';
import { readingLines } from './reading-lines';

const lengths = (text: string) => readingLines(text).map(({ length }) => length);

describe('NVDA가 읽는 줄', () => {
  it('100자까지는 한 줄이고 101자부터 나뉜다', () => {
    expect(readingLines('')).toEqual(['']);
    expect(lengths('가'.repeat(100))).toEqual([100]);
    expect(lengths('가'.repeat(101))).toEqual([100, 1]);
    expect(lengths('a'.repeat(250))).toEqual([100, 100, 50]);
  });

  it('100자 안에서 마지막으로 시작한 낱말 앞에서 나눈다', () => {
    const [한글, 영문] = ['등불이 하나 켜졌다. ', 'The lamp was lit. '];
    expect(readingLines(한글.repeat(12).trim())).toEqual([
      `${한글.repeat(8)}등불이 `,
      `하나 켜졌다. ${한글.repeat(3)}`.trim(),
    ]);
    expect(readingLines(영문.repeat(8).trim())).toEqual([
      `${영문.repeat(5)}The lamp `,
      `was lit. ${영문.repeat(2)}`.trim(),
    ]);
    // 100자 바로 뒤에서 낱말이 시작하면 앞줄을 100자로 채운다.
    expect(lengths(`${'가'.repeat(99)} 나`)).toEqual([100, 1]);
    expect(lengths(`${'가'.repeat(100)} 나`)).toEqual([100, 2]);
    // 낱말이 줄의 처음에서만 시작하면 낱말 안에서 나눈다.
    expect(lengths(`가 ${'나'.repeat(150)}`)).toEqual([2, 100, 50]);
  });

  it('줄바꿈 글자 뒤에서 나누고, 줄바꿈 글자도 한 자로 센다', () => {
    expect(readingLines('하나\n둘\n셋')).toEqual(['하나\n', '둘\n', '셋']);
    expect(readingLines('하나\n')).toEqual(['하나\n']);
    expect(lengths(`${'가'.repeat(99)}\n나`)).toEqual([100, 1]);
    expect(lengths(`${'가'.repeat(100)}\n나`)).toEqual([100, 1, 1]);
    expect(readingLines(`${'가'.repeat(97)} 나다\n라`)).toEqual([
      `${'가'.repeat(97)} `,
      '나다\n',
      '라',
    ]);
  });

  it('그려지지 않는 빈칸은 세지 않는다', () => {
    const gap = `가${' '.repeat(60)}나`;
    expect(readingLines(`${gap}${'다'.repeat(97)}`)).toHaveLength(1);
    expect(readingLines(`${gap}${'다'.repeat(98)}`)).toEqual([
      `가${' '.repeat(60)}`,
      `나${'다'.repeat(98)}`,
    ]);
    expect(readingLines(` \t ${'가'.repeat(99)}${' '.repeat(80)}\n나`)).toHaveLength(2);
    expect(readingLines(`${'가'.repeat(100)}${' '.repeat(80)}`)).toHaveLength(1);
    // 전각 빈칸은 그려진다.
    expect(lengths(`${'\u3000'.repeat(60)}${'가'.repeat(60)}`)).toEqual([60, 60]);
    expect(lengths('\u3000'.repeat(130))).toEqual([100, 30]);
  });

  it('한 글자로 보이는 것의 가운데에서 나누지 않는다', () => {
    const family = '👨‍👩‍👧';
    for (const [글자, 앞] of [
      ['🌙', 99],
      [family, 95],
      ['e\u0301', 99],
      ['\u1100\u1161\u11a8', 98],
      ['🇰🇷', 97],
      ['👍🏽', 98],
    ] as const) {
      const text = `${'가'.repeat(앞)}${글자}${'나'.repeat(20)}`;
      expect(readingLines(text)).toEqual(['가'.repeat(앞), `${글자}${'나'.repeat(20)}`]);
    }
    // 빈칸에 붙은 조합 문자.
    expect(readingLines(`${'가'.repeat(50)} \u0301${'나'.repeat(60)}`)[0]).toBe('가'.repeat(50));
    // 한 줄보다 긴 글자는 나눌 수밖에 없지만 서로게이트 쌍은 남긴다.
    for (const lead of ['가', '가나']) {
      const lines = readingLines(`${lead}${'\u{e0061}'.repeat(120)}`);
      expect(lines.length).toBeGreaterThan(1);
      expect(lines.filter((line) => /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(line))).toEqual([]);
    }
  });
});

/**
 * NVDA 2026.3.2의 `getLineOffsets`를 그대로 옮긴 것. `text`는 블록 하나의 글이고 `edges`는 그 안에서 요소가
 * 나뉜 곳이다. `offset`이 든 줄의 처음과 끝을 준다.
 */
function nvdaLine(text: string, edges: number[], offset: number, max: number): [number, number] {
  const possible = new Set(edges);
  const breaks = (at: number) => text[at] === '\n';
  const isSpace = (at: number) => /\s/.test(text[at]);
  let end = text.length;
  for (let at = offset, space = false; at < text.length; at += 1) {
    if (edges.includes(at)) space = false;
    if (breaks(at)) {
      end = at + 1;
      break;
    }
    if (!isSpace(at) && space) possible.add(at);
    space = isSpace(at);
  }
  let start = 0;
  for (let at = offset - 1, space = false; at >= 0; at -= 1) {
    if (edges.includes(at + 1)) space = false;
    if (breaks(at)) {
      start = at + 1;
      break;
    }
    if (isSpace(at) && !space) possible.add(at + 1);
    space = isSpace(at);
  }
  const real = [start, end];
  for (let at = start, count = 0; at < end; at += 1, count += 1) {
    if (count !== max) continue;
    const before = Math.max(...[...possible].filter((each) => each <= at));
    if (before > at - max) at = before;
    real.push(at);
    count = 0;
  }
  return [
    Math.max(...real.filter((each) => each <= offset)),
    Math.min(...real.filter((each) => each > offset)),
  ];
}

describe('NVDA의 소스와 견줌', () => {
  const pieces = [
    '등불이 ',
    '켜졌다. ',
    'lamp ',
    '가나다라마바사',
    '🌙',
    'e\u0301',
    '\n',
    '\u3000',
    'x'.repeat(45),
  ];
  let seed = 7;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  const texts = Array.from({ length: 300 }, () =>
    Array.from({ length: 10 + random(80) }, () => pieces[random(pieces.length)])
      .join('')
      // 화면에 나오는 글로 만든다. 줄 끝의 빈칸은 없고, 빈 줄은 문단을 나눈다.
      .replace(/ *\n+/g, '\n')
      .trim(),
  );

  it('나눈 글을 ↓와 ↑로 읽으면 나눈 줄을 하나씩 읽는다', () => {
    let count = 0;
    for (const text of texts) {
      const lines = readingLines(text);
      expect(lines.join('')).toBe(text);
      const edges = [0];
      for (const line of lines) edges.push(edges.at(-1)! + line.length);
      for (const [i, line] of lines.entries()) {
        count += 1;
        const mine = [edges[i], edges[i + 1]];
        // ↓는 줄의 처음에서, ↑는 다음 줄의 바로 앞 글자에서 줄을 찾는다.
        expect(nvdaLine(text, edges, edges[i], 100), line).toEqual(mine);
        expect(nvdaLine(text, edges, edges[i + 1] - 1, 100), line).toEqual(mine);
      }
    }
    expect(count).toBeGreaterThan(1000);
  });

  it('글자가 깨지지 않는 글이면 나누기 전에도 같은 줄이다', () => {
    for (const text of texts.map((text) => text.replace(/🌙|e\u0301/g, '밤'))) {
      const read: string[] = [];
      for (let at = 0; at < text.length;) {
        const [from, to] = nvdaLine(text, [0, text.length], at, 100);
        read.push(text.slice(from, to));
        at = to;
      }
      expect(readingLines(text)).toEqual(read);
    }
  });
});
