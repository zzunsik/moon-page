// 문단 안의 줄바꿈이 파일대로 보인다(#239). 책은 mock/reader.ts의 `lines`로 시작하는 것이다.
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { change, lastSaved, openBook, plain, press, shows, visible } from './reading';
import { expect, test } from './screens';

const views = {
  쪽: { width: 960, settings: { 'reader.columns': '1' }, columns: 1 },
  '두 단': { width: 1600, settings: { 'reader.columns': '2' }, columns: 2 },
  스크롤: { width: 960, settings: { 'reader.mode': 'scroll' }, columns: 1 },
} satisfies Record<string, { width: number; settings: Partial<Settings>; columns: number }>;
type View = keyof typeof views;
const viewNames = Object.keys(views) as View[];

async function open(page: Page, view: View, query: string, settings: Partial<Settings> = {}) {
  await page.setViewportSize({ width: views[view].width, height: 720 });
  await openBook(page, query, { ...views[view].settings, ...settings });
}

interface Line {
  /** 앞뒤 빈칸을 뺀 줄의 글. */
  text: string;
  /** 문단에서 몇째 줄인지. 0부터 센다. */
  index: number;
  /** 단의 왼쪽 끝에서 줄의 첫 글자까지(px). */
  left: number;
  /** 앞 줄의 마지막 글자와 같은 높이에 이어져 있다. */
  joined: boolean;
  /** 화면에서 여러 줄로 나뉘었다. */
  wrapped: boolean;
  /** 첫 화면 줄의 마지막 글자에서 단의 오른쪽 끝까지(px). */
  room: number;
  /** 마지막 화면 줄에서 첫 글자의 왼쪽부터 마지막 글자의 오른쪽까지(px). */
  tail: number;
}

/** `start`에서 시작하는 조각의 본문에서, 파일의 줄마다 글자가 놓인 자리. */
const linesIn = (page: Page, start: number): Promise<Line[]> =>
  page.evaluate((start) => {
    const range = document.createRange();
    const found: Line[] = [];
    for (const paragraph of document.querySelectorAll(`[data-seg="${start}"] p[data-p]`)) {
      const boxes = [...paragraph.getClientRects()];
      const nodes: { node: Text; from: number }[] = [];
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      let length = 0;
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        nodes.push({ node, from: length });
        length += node.length;
      }
      const rectOf = (at: number) => {
        const { node, from } = nodes.filter(({ from }) => from <= at).at(-1)!;
        range.setStart(node, at - from);
        range.setEnd(node, at - from + 1);
        return [...range.getClientRects()].find(({ width }) => width > 0)!;
      };
      const sameRow = (a: DOMRect, b: DOMRect) =>
        Math.abs(a.top - b.top) < a.height / 2 && Math.abs(a.left - b.left) < boxes[0].width;
      let at = 0;
      let before: DOMRect | null = null;
      for (const [index, line] of paragraph.textContent.split('\n').entries()) {
        const text = line.trim();
        const first = at + line.indexOf(text);
        const last = first + text.length - 1;
        const [head, end] = [rectOf(first), rectOf(last)];
        const box = boxes.find(
          ({ left, right, top, bottom }) =>
            head.left >= left - 1 && head.left < right && head.top >= top - 1 && head.top < bottom,
        )!;
        // 빈칸은 줄 끝에서 그려지지 않는다. 글자만 본다.
        const drawn = (from: number, step: number, row: DOMRect) => {
          let edge = row;
          for (let i = from; i >= first && i <= last; i += step) {
            if (!text[i - first].trim()) continue;
            const rect = rectOf(i);
            if (!sameRow(rect, row)) break;
            edge = rect;
          }
          return edge;
        };
        found.push({
          text,
          index,
          left: head.left - box.left,
          joined: before !== null && sameRow(before, head),
          wrapped: !sameRow(head, end),
          room: box.right - drawn(first, 1, head).right,
          tail: end.right - drawn(last, -1, end).left,
        });
        before = end;
        at += line.length + 1;
      }
    }
    return found;
  }, start);

/** 파일에서 줄을 바꿨는데 화면에서 새 줄의 왼쪽 끝에서 시작하지 않은 줄. */
const misplaced = (lines: Line[]) =>
  lines
    .filter(({ index, joined, left }) => index > 0 && (joined || Math.abs(left) > 1))
    .map(({ text }) => text);

const written = (shape: string, segment: number) =>
  mockBook(shape)
    .segments[segment].paragraphs.filter(({ heading }) => !heading)
    .flatMap(({ t }) => t.split('\n').map((line) => line.trim()));

for (const [name, shape] of [
  ['빈 줄로 문단을 나눈 글', 'lines'],
  ['들여쓰기로 문단을 나눈 글', 'lines_indent'],
]) {
  for (const view of viewNames) {
    test(`파일의 줄마다 새 줄에서 시작한다: ${name}, ${view}`, async ({ page }) => {
      const [first, second] = mockBook(shape).segments;
      for (const [i, { start }] of [first, second].entries()) {
        await open(page, view, `${shape}&at=${start}`);
        expect((await visible(page)).columns).toBe(views[view].columns);
        const lines = await linesIn(page, start);
        expect(lines.map(({ text }) => text)).toEqual(written(shape, i));
        expect(misplaced(lines)).toEqual([]);
      }
    });
  }
}

/** 화면의 줄마다 글과 첫 글자의 자리(px). 글자가 없는 문단은 문단의 높이만 적는다. */
const rows = (page: Page, selector: string) =>
  page.evaluate((selector) => {
    const range = document.createRange();
    return [...document.querySelectorAll(selector)].flatMap((paragraph) => {
      const found: { text: string; left: number; top: number }[] = [];
      let last: DOMRect | null = null;
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        for (let i = 0; i < node.length; i += 1) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const [rect] = range.getClientRects();
          if (!rect?.width || !node.data[i].trim()) continue;
          const next = !last || rect.left < last.left || Math.abs(rect.top - last.top) > 5;
          if (next) found.push({ text: '', left: rect.left, top: rect.top });
          found.at(-1)!.text += node.data[i];
          last = rect;
        }
      }
      const { height } = paragraph.getBoundingClientRect();
      return [`높이 ${height}`, ...found.map((row) => `${row.text} ${row.left} ${row.top}`)];
    });
  }, selector);

/** 줄바꿈을 빈칸으로 그리게 한 것과 견준다. 줄바꿈이 없는 글은 v0.1.0에서 이렇게 그렸다. */
async function sameAsFlowed(page: Page, selector: string) {
  const shown = await rows(page, selector);
  await page.evaluate((selector) => {
    for (const each of document.querySelectorAll<HTMLElement>(selector))
      each.style.setProperty('white-space', 'normal', 'important');
  }, selector);
  expect(shown).toEqual(await rows(page, selector));
  return shown;
}

for (const [name, shape] of [
  ['하드 랩을 이어 붙인 글', 'short'],
  ['두 조각으로 나뉜 긴 문단', 'long&at=8000'],
  ['그려지지 않는 문단이 섞인 글', 'short.mixed'],
  ['빈칸뿐인 문단이 섞인 글', 'short.space'],
]) {
  for (const view of viewNames) {
    test(`문단 안에 줄바꿈이 없으면 줄과 쪽이 전과 같게 나뉜다: ${name}, ${view}`, async ({
      page,
    }) => {
      await open(page, view, shape);
      expect((await sameAsFlowed(page, '[data-p]')).length).toBeGreaterThan(30);
    });
  }
}

test('줄머리와 줄 끝의 빈칸은 글을 밀거나 빈 줄을 만들지 않는다', async ({ page }) => {
  await open(page, '스크롤', 'lines');
  const [{ start, paragraphs }] = mockBook('lines').segments;
  const lines = await linesIn(page, start);
  const text = paragraphs.flatMap(({ t }) => t.split('\n'));
  const spaced = text.filter((line, i) => line !== line.trim() || text[i - 1]?.endsWith(' '));
  expect(spaced.length, '빈칸이 있는 줄과 그다음 줄').toBeGreaterThan(20);
  const near = new Set(spaced.map((line) => line.trim()));
  expect(misplaced(lines.filter(({ text }) => near.has(text)))).toEqual([]);

  // 문단의 높이를 한 줄의 높이로 나누면 글자가 있는 줄의 수다.
  const empty = await page.evaluate((start) => {
    const range = document.createRange();
    const all = [...document.querySelectorAll(`[data-seg="${start}"] p[data-p]`)];
    const line = Math.min(...all.map((each) => each.getBoundingClientRect().height));
    return all.flatMap((paragraph) => {
      const box = paragraph.getBoundingClientRect();
      const filled = new Set<number>();
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        for (let i = 0; i < node.length; i += 1) {
          if (!node.data[i].trim()) continue;
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const { top, bottom } = range.getBoundingClientRect();
          filled.add(Math.floor(((top + bottom) / 2 - box.top) / line));
        }
      }
      const count = Math.round(box.height / line);
      return count === filled.size ? [] : [`${paragraph.textContent}: ${count}줄에 ${filled.size}`];
    });
  }, start);
  expect(empty).toEqual([]);
  const wide = await page
    .locator('.scroller')
    .evaluate((scroller) => scroller.scrollWidth - scroller.clientWidth);
  expect(wide, '옆으로 넘침').toBe(0);
});

for (const indent of [true, false]) {
  test(`첫 줄 들여쓰기는 문단의 첫 줄에만 준다: ${indent ? '켬' : '끔'}`, async ({ page }) => {
    const size = 20;
    await open(page, '쪽', 'lines', { 'typo.indent': indent, 'typo.size': size });
    const lines = await linesIn(page, 0);
    const wrong = lines.filter(({ index, left, joined }) => {
      const expected = index === 0 && indent ? size : 0;
      return joined || Math.abs(left - expected) > 1;
    });
    expect(wrong.map(({ text, left }) => [text, left])).toEqual([]);
  });
}

for (const view of viewNames) {
  test(`양쪽 정렬에서도 줄바꿈으로 끝난 줄은 늘리지 않는다: ${view}`, async ({ page }) => {
    await open(page, view, 'lines', { 'typo.align': 'left' });
    const left = await linesIn(page, 0);
    const loose = left.filter(({ wrapped, room }) => wrapped && room > 2);
    expect(loose.length, '늘릴 자리가 있는 줄').toBeGreaterThan(3);

    await change(page, { 'typo.align': 'justify' });
    const roomOf = async () => {
      const lines = await linesIn(page, 0);
      return lines.filter(({ wrapped, room }) => wrapped && room > 2).map(({ text }) => text);
    };
    await expect.poll(roomOf, { message: '화면에서 넘어간 줄은 끝까지 찬다' }).toEqual([]);
    const justified = await linesIn(page, 0);
    const stretched = justified.filter(({ tail }, i) => Math.abs(tail - left[i].tail) > 1);
    expect(stretched.map(({ text }) => text)).toEqual([]);
  });
}

const book = mockBook('lines');
/** 둘째 장에서 줄바꿈 뒤에 오는 줄. 앞 줄의 끝과 줄머리에 빈칸이 없는 것이다. */
const target = book.segments[1].paragraphs
  .flatMap(({ b, t }) => {
    const lines = t.split('\n');
    return lines.map((line, i) => ({
      line,
      before: lines[i - 1] ?? ' ',
      byte:
        b + new TextEncoder().encode(t.slice(0, lines.slice(0, i).join('\n').length + 1)).length,
    }));
  })
  .filter(({ line, before }) => /^노인은/.test(line) || (/^\S/.test(line) && /\S$/.test(before)))
  .at(-1)!;

/** 강조한 글, 화면에 다 보이는지, 줄마다 단의 왼쪽 끝에서 떨어진 거리. */
const highlighted = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    return ([...(CSS.highlights.get('found') ?? [])] as Range[]).map((range) => {
      const paragraph = range.startContainer.parentElement!.closest('[data-p]')!;
      const boxes = [...paragraph.getClientRects()];
      const rects = [...range.getClientRects()].filter(({ width }) => width > 0);
      return {
        text: range.toString(),
        shown: rects.every(
          ({ left, right, top, bottom }) =>
            left >= view.left && right <= view.right && top >= view.top && bottom <= view.bottom,
        ),
        lefts: rects.map(({ left }) =>
          Math.round(left - boxes.filter((box) => box.left <= left + 1).at(-1)!.left),
        ),
      };
    });
  });

async function find(page: Page, query: string) {
  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: '찾을 말' }).fill(query);
  await page.keyboard.press('Enter');
  await expect(page.getByText('1개를 찾았습니다.', { exact: true })).toBeVisible();
  await page.keyboard.press('F3');
  await expect.poll(async () => (await highlighted(page)).length).toBe(1);
}

for (const view of viewNames) {
  test(`줄바꿈 뒤의 글을 찾으면 새 줄의 그 글에 표시한다: ${view}`, async ({ page }) => {
    await open(page, view, 'lines');
    const query = target.line.trim().slice(0, 9);
    await find(page, query);
    await expect.poll(() => highlighted(page)).toEqual([{ text: query, shown: true, lefts: [0] }]);
  });

  test(`줄바꿈에 걸친 글을 찾으면 두 줄에 나눠 표시한다: ${view}`, async ({ page }) => {
    await open(page, view, 'lines');
    const { t } = book.segments[1].paragraphs.find(({ t }) => /\S\n\S/.test(t))!;
    const at = /\S\n\S/.exec(t)!.index + 1;
    // 앞줄의 처음부터 다음 줄의 번호까지라 책에 하나뿐이다.
    const match = t.slice(t.lastIndexOf('\n', at - 1) + 1, at + 8);
    await find(page, match.replace('\n', ' '));
    await expect
      .poll(async () => (await highlighted(page))[0])
      .toMatchObject({
        text: match,
        shown: true,
      });
    const [{ lefts }] = await highlighted(page);
    expect(lefts).toHaveLength(2);
    expect(lefts[1]).toBe(0);
  });
}

const savedByte = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.shelf!).positions[1] as number);
const charAt = ({ seg, para, ch }: { seg: number; para: number; ch: number }) =>
  book.segments.find(({ start }) => start === seg)!.paragraphs[para].t[ch];

for (const view of ['쪽', '두 단'] as const) {
  test(`읽던 자리는 쪽의 첫 글자이고, 그 자리로 다시 열면 같은 쪽이다: ${view}`, async ({
    page,
  }) => {
    await open(page, view, 'lines');
    for (let turned = 1; turned <= 4; turned += 1) {
      await press(page, 'PageDown');
      const before = await visible(page);
      const at = (await lastSaved(page))!;
      expect(charAt(at), `${turned}번 넘긴 쪽`).toBe(before.text[0]);
      expect(await shows(page, at)).toBe(true);
    }
    const before = await visible(page);
    await open(page, view, `lines&at=${await savedByte(page)}`);
    expect(await visible(page)).toEqual(before);
  });
}

test('스크롤에서도 읽던 자리의 글자가 남는다', async ({ page }) => {
  await open(page, '스크롤', 'lines');
  for (let i = 0; i < 2; i += 1) {
    const before = await savedByte(page);
    await page.keyboard.press('PageDown');
    await expect.poll(() => savedByte(page)).toBeGreaterThan(before);
  }
  await page.waitForTimeout(300);
  const at = (await lastSaved(page))!;
  expect(charAt(at)).toMatch(/\S/);
  expect(await shows(page, at)).toBe(true);
  for (const step of [
    { 'typo.size': 28 },
    { 'reader.mode': 'page' },
    { 'typo.size': 16 },
  ] as const) {
    await change(page, step);
    await expect.poll(() => shows(page, at), { message: JSON.stringify(step) }).toBe(true);
  }
  expect(await lastSaved(page)).toEqual(at);
});

for (const view of viewNames) {
  test(`앞 버전에서 저장한 자리를 열면 그 글이 보인다: ${view}`, async ({ page }) => {
    // 앞 버전은 쪽이 문단 안 어디서든 시작했다. 줄 가운데와 줄바꿈 바로 뒤를 본다.
    const inside = new TextEncoder().encode(target.line.slice(0, 5)).length;
    for (const byte of [target.byte, target.byte + inside]) {
      await open(page, view, `lines&at=${byte}`);
      const { segment, para, ch } = book.place(byte);
      expect(target.line).toContain(segment.paragraphs[para].t.slice(ch, ch + 4));
      expect(await shows(page, { seg: segment.start, para, ch })).toBe(true);
      expect(await savedByte(page), '열기만 해서는 자리가 바뀌지 않는다').toBe(byte);
    }
  });
}

test('북마크와 목차로 옮기면 그 글이 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openBook(page, `lines&marks=${target.byte}`);
  await page.keyboard.press('Control+Shift+B');
  const mark = page.locator('aside .go');
  await expect(mark).toHaveCount(1);
  await expect(mark).toContainText(target.line.trim().slice(0, 9));
  await mark.click();
  const { segment, para, ch } = book.place(target.byte);
  await expect.poll(() => shows(page, { seg: segment.start, para, ch })).toBe(true);

  await page.keyboard.press('Control+t');
  await page.locator('aside').getByRole('button', { name: '제3화' }).click();
  await expect.poll(async () => (await visible(page)).text.slice(0, 3)).toBe('제3화');
});

for (const view of ['쪽', '두 단'] as const) {
  test(`처음부터 끝까지 넘겨도 글자가 빠지거나 겹치거나 잘리지 않는다: ${view}`, async ({
    page,
  }) => {
    test.slow();
    await open(page, view, 'lines');
    const expected = plain('lines');
    let read = '';
    for (;;) {
      const { text, cut } = await visible(page);
      expect(cut).toBe('');
      expect(text).not.toBe('');
      read += text;
      if (read.length >= expected.length) break;
      await press(page, 'PageDown');
    }
    expect(read).toBe(expected);
  });
}

test('화면 읽기 프로그램에는 문단 하나로 가고, 글이 빠지거나 되풀이되지 않는다', async ({
  page,
}) => {
  await open(page, '쪽', 'lines');
  const client = await page.context().newCDPSession(page);
  const { nodes } = await client.send('Accessibility.getFullAXTree');
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const textOf = (id: string): string => {
    const node = byId.get(id)!;
    const role = node.role?.value;
    if (role === 'StaticText' || role === 'LineBreak') return String(node.name?.value ?? '');
    return (node.childIds ?? []).map(textOf).join('');
  };
  const oneSpace = (text: string) => text.replace(/\s+/g, ' ').trim();
  const expected = book.segments[0].paragraphs
    .filter(({ heading }) => !heading)
    .map(({ t }) => oneSpace(t));
  const read = nodes
    .filter(({ role, ignored }) => role?.value === 'paragraph' && !ignored)
    .map(({ nodeId }) => oneSpace(textOf(nodeId)));
  const from = read.indexOf(expected[0]);
  expect(read.slice(from, from + expected.length)).toEqual(expected);
});

test.describe('줄이 수천 개인 문단', () => {
  const long = mockBook('lines_long');
  const [, first, rest] = long.segments;
  const all = first.paragraphs[1].t.split('\n');

  for (const view of viewNames) {
    test(`줄마다 새 줄에서 시작하고, 나뉜 조각의 첫 줄은 들여쓰지 않는다: ${view}`, async ({
      page,
    }) => {
      await open(page, view, `lines_long&at=${first.start}`);
      const lines = await linesIn(page, first.start);
      expect(lines).toHaveLength(all.length);
      expect(misplaced(lines)).toEqual([]);
      await open(page, view, `lines_long&at=${rest.start}`);
      const after = await linesIn(page, rest.start);
      expect(after[0].left).toBeCloseTo(0, 0);
      expect(misplaced(after)).toEqual([]);
    });
  }

  for (const view of ['쪽', '두 단'] as const) {
    test(`조각을 넘어가도 이어지고 되돌아오면 같은 쪽이다: ${view}`, async ({ page }) => {
      const near = [...long.find(all.at(-30)!)][0].byte;
      await open(page, view, `lines_long&at=${near}`);
      const pages = [await visible(page)];
      const next = rest.paragraphs[0].t.slice(0, 12).replace(/\s/g, '');
      while (!pages.at(-1)!.text.includes(next)) {
        expect(pages.length, '다음 조각이 나오지 않았다').toBeLessThan(10);
        await press(page, 'PageDown');
        pages.push(await visible(page));
      }
      expect(pages.map(({ cut }) => cut).join('')).toBe('');
      expect(plain('lines_long')).toContain(pages.map(({ text }) => text).join(''));
      for (const before of pages.slice(0, -1).reverse()) {
        await press(page, 'PageUp');
        expect(await visible(page)).toEqual(before);
      }
    });
  }
});

for (const shape of ['lines', 'names']) {
  for (const view of viewNames) {
    test(`장 제목은 전과 같게 보인다: ${shape}, ${view}`, async ({ page }) => {
      await open(page, view, shape);
      const first = `[data-seg="0"] h2`;
      const shown = await sameAsFlowed(page, first);
      const title = mockBook(shape).segments[0].paragraphs[0].t;
      // 번호 한 줄과 이름이다.
      expect(shown[1]).toMatch(/^제1화 /);
      expect(
        shown
          .slice(2)
          .map((row) => row.split(' ')[0])
          .join(''),
      ).toBe(title.replace('제1화', '').replace(/\s/g, ''));
    });
  }
}
