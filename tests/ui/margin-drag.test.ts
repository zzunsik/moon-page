// 보이는 글을 여백까지 끌면 보이는 글만 골라지는지 본다(#213).
import type { Page } from '@playwright/test';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { openBook, press, spot } from './reading';
import { expect, test } from './screens';

// 추적은 동작마다 DOM을 통째로 적는다. 줄이 수천 개인 문단은 읽는 줄마다 요소가 있어, 느린 러너에서는 끄는 데 드는
// 시간보다 적는 데 더 걸린다(#212). 화면 사진과 동작은 그대로 남긴다.
test.use({ trace: { mode: 'retain-on-failure', snapshots: false } });

interface Point {
  x: number;
  y: number;
}

interface Glyph extends Point {
  text: string;
  column: number;
  top: number;
  bottom: number;
  right: number;
}

/** 화면에 보이는 글자를 차례대로. */
const glyphs = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view')!.getBoundingClientRect();
    const article = document.querySelector('.clip:not(.hidden) article')!;
    const columns = Number(getComputedStyle(article).columnCount);
    const found: Glyph[] = [];
    const range = document.createRange();
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      for (let i = 0; i < node.length; i += 1) {
        if (!node.data[i].trim()) continue;
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const { left, right, top, bottom } = range.getBoundingClientRect();
        const middle = (left + right) / 2;
        if (middle < view.left || middle > view.right) continue;
        const column = Math.floor(((middle - view.left) / view.width) * columns);
        // 글자의 한가운데는 어느 쪽 틈으로 칠지 갈릴 수 있다.
        const [x, y] = [left + (right - left) / 4, (top + bottom) / 2];
        found.push({ text: node.data[i], column, top, bottom, right, x, y });
      }
    }
    return found;
  });

/** 고른 글. 빈칸은 뺀다. 누른 곳보다 앞으로 골랐으면 `back`이다. */
const chosen = (page: Page) =>
  page.evaluate(() => {
    const selection = getSelection()!;
    const range = document.createRange();
    range.setStart(selection.anchorNode!, selection.anchorOffset);
    return {
      text: String(selection).replace(/\s/g, ''),
      back: range.comparePoint(selection.focusNode!, selection.focusOffset) < 0,
    };
  });

const join = (some: readonly Glyph[]) => some.map(({ text }) => text).join('');
const onLine = ({ top, bottom }: Glyph, y: number) => top <= y && y <= bottom;

/** `column`단에서 누를 글자의 번호. 가운데에 가깝고, 모든 단에 같은 높이의 줄이 있는 것이다. */
function pressAt(all: readonly Glyph[], column: number): number {
  const columns = Math.max(...all.map((each) => each.column)) + 1;
  const mine = all.filter((each) => each.column === column);
  const middle = mine[Math.floor(mine.length / 2)];
  const good = mine.filter(
    ({ x, y }) =>
      // 줄의 처음이나 끝이면 옆으로 끌어도 고를 글이 없다.
      mine.some((each) => onLine(each, y) && each.x < x - 40) &&
      mine.some((each) => onLine(each, y) && each.x > x + 40) &&
      Array.from({ length: columns }, (_, i) => i).every((i) =>
        all.some((each) => each.column === i && onLine(each, y)),
      ),
  );
  const far = ({ x, y }: Point) => Math.abs(y - middle.y) * 100 + Math.abs(x - middle.x);
  return all.indexOf(good.reduce((a, b) => (far(b) < far(a) ? b : a)));
}

/** 누른 글자에서 여백으로 끌 자리와 골라져야 하는 글. */
async function margins(page: Page, all: readonly Glyph[], from: number) {
  const { x, y, column } = all[from];
  const { left, right, top, bottom, width, height } = await page.evaluate(() => {
    const { left, right, top, bottom } = document.querySelector('.view')!.getBoundingClientRect();
    return { left, right, top, bottom, width: innerWidth, height: innerHeight };
  });
  const last = Math.max(...all.map((each) => each.column));
  const first = (test: (each: Glyph) => boolean) => all.findIndex(test);
  const after = (test: (each: Glyph) => boolean) => all.lastIndexOf(all.filter(test).at(-1)!) + 1;
  const forward = (to: number) => ({ text: join(all.slice(from, to)), back: false });
  const backward = (to: number) => ({ text: join(all.slice(to, from)), back: true });
  const lineEnd = forward(after((each) => each.column === last && onLine(each, y)));
  const lineStart = backward(first((each) => each.column === 0 && onLine(each, y)));
  const columnEnd = forward(after((each) => each.column === column));
  const columnStart = backward(first((each) => each.column === column));
  return [
    { name: '오른쪽', to: { x: (right + width) / 2, y }, expected: lineEnd },
    { name: '왼쪽', to: { x: left / 2, y }, expected: lineStart },
    { name: '아래', to: { x, y: (bottom + height) / 2 }, expected: columnEnd },
    { name: '위', to: { x, y: top / 2 }, expected: columnStart },
    { name: '창 밖 오른쪽', to: { x: width + 60, y }, expected: lineEnd },
    { name: '창 밖 왼쪽', to: { x: -60, y }, expected: lineStart },
    { name: '창 밖 아래', to: { x, y: height + 60 }, expected: columnEnd },
    { name: '창 밖 위', to: { x, y: -60 }, expected: columnStart },
  ];
}

async function drag(page: Page, from: Point, ...path: Point[]) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (const { x, y } of path) await page.mouse.move(x, y, { steps: 4 });
}

const unselect = (page: Page) => page.evaluate(() => getSelection()!.removeAllRanges());

/** 장의 가운데 쪽들을 볼 수 있게 책을 연다. */
async function open(page: Page, columns: '1' | '2', settings: Partial<Settings> = {}) {
  const [width, height, size] = columns === '1' ? [960, 720, 19] : [1500, 800, 28];
  await page.setViewportSize({ width, height });
  await openBook(page, 'short', { 'reader.columns': columns, 'typo.size': size, ...settings });
  await expect(page.locator('.clip:not(.hidden) article')).toHaveCSS('column-count', columns);
}

for (const columns of ['1', '2'] as const) {
  for (const turns of [0, 1]) {
    test(`여백까지 끌면 보이는 글만 골라지고 복사된다: ${columns}단, ${turns + 1}번째 쪽`, async ({
      page,
      context,
    }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await open(page, columns);
      await press(page, 'PageDown', turns);
      const before = await spot(page);
      const all = await glyphs(page);
      for (let column = 0; column < Number(columns); column += 1) {
        const from = pressAt(all, column);
        for (const { name, to, expected } of await margins(page, all, from)) {
          const where = `${column + 1}단에서 ${name}`;
          await drag(page, all[from], to);
          expect.soft(await chosen(page), where).toEqual(expected);
          await page.mouse.up();
          expect.soft(await chosen(page), `${where}, 놓은 뒤`).toEqual(expected);
          await page.keyboard.press('ControlOrMeta+c');
          const copied = await page.evaluate(() => navigator.clipboard.readText());
          expect.soft(copied.replace(/\s/g, ''), `${where}, 복사`).toBe(expected.text);
          await unselect(page);
        }
      }
      expect(await spot(page)).toBe(before);
    });
  }
}

test('여백에 나갔다가 돌아오면 나가지 않은 때와 같은 글이 골라진다', async ({ page }) => {
  await open(page, '1');
  await press(page, 'PageDown');
  const all = await glyphs(page);
  const from = pressAt(all, 0);
  for (const to of [from - 60, from + 60]) {
    await drag(page, all[from], all[to]);
    const straight = await chosen(page);
    await page.mouse.up();
    await unselect(page);
    for (const { name, to: out } of await margins(page, all, from)) {
      await drag(page, all[from], out, all[to]);
      expect.soft(await chosen(page), name).toEqual(straight);
      await page.mouse.up();
      await unselect(page);
    }
  }
});

for (const [name, clicks] of [
  ['두 번', 2],
  ['세 번', 3],
] as const) {
  test(`${name} 눌러 끌어도 처음 고른 글이 남고, 여백에서 돌아오면 같은 단위로 골라진다`, async ({
    page,
  }) => {
    await open(page, '1');
    await press(page, 'PageDown');
    const all = await glyphs(page);
    const from = pressAt(all, 0);
    const down = async () => {
      await page.mouse.move(all[from].x, all[from].y);
      for (let count = 1; count <= clicks; count += 1) {
        if (count > 1) await page.mouse.up({ clickCount: count - 1 });
        await page.mouse.down({ clickCount: count });
      }
    };
    const up = async () => {
      await page.mouse.up({ clickCount: clicks });
      await unselect(page);
    };
    await down();
    const { text: picked } = await chosen(page);
    expect(picked).not.toBe('');
    await up();

    const text = join(all);
    for (const { name, to } of await margins(page, all, from)) {
      await down();
      await page.mouse.move(to.x, to.y, { steps: 4 });
      const now = await chosen(page);
      expect.soft(now.text, name).toContain(picked);
      // 세 번 누르면 처음부터 다음 쪽의 글까지 고른 것일 수 있다.
      if (clicks === 2) expect.soft(text, name).toContain(now.text);
      await up();
    }
    for (const far of [-60, -7, 7, 60]) {
      const { x, y } = all[from + far];
      await down();
      await page.mouse.move(x, y, { steps: 4 });
      const straight = (await chosen(page)).text;
      await up();
      for (const { name, to } of await margins(page, all, from)) {
        await down();
        await page.mouse.move(to.x, to.y, { steps: 4 });
        await page.mouse.move(x, y, { steps: 4 });
        expect.soft((await chosen(page)).text, `${name}, ${far}`).toBe(straight);
        await up();
      }
    }
  });
}

for (const [name, clicks] of [
  ['두 번', 2],
  ['세 번', 3],
] as const) {
  // 낱말의 처음, 가운데, 끝을 모두 지난다. 어느 글자가 어디 오는지는 OS마다 다르다.
  test(`${name} 눌러 여백에 나갔다가 앞뒤의 어느 글자로 돌아와도 나가지 않은 때와 같다`, async ({
    page,
  }) => {
    await open(page, '1');
    await press(page, 'PageDown');
    const all = await glyphs(page);
    const from = pressAt(all, 0);
    const [out] = await margins(page, all, from);
    const pick = async (to: Point, through?: Point) => {
      await page.mouse.move(all[from].x, all[from].y);
      for (let count = 1; count <= clicks; count += 1) {
        if (count > 1) await page.mouse.up({ clickCount: count - 1 });
        await page.mouse.down({ clickCount: count });
      }
      if (through) await page.mouse.move(through.x, through.y, { steps: 2 });
      await page.mouse.move(to.x, to.y, { steps: 2 });
      const { text } = await chosen(page);
      await page.mouse.up({ clickCount: clicks });
      await unselect(page);
      return text;
    };
    const [straight, returned]: Record<string, string>[] = [{}, {}];
    for (let far = -20; far <= 20; far += 1) {
      const glyph = all[from + far];
      const name = `${far}번째 ${glyph.text}`;
      straight[name] = await pick(glyph);
      returned[name] = await pick(glyph, out.to);
    }
    expect(returned).toEqual(straight);
  });
}

test('장의 마지막 쪽에서 아래로 끌면 장의 끝까지만 골라진다', async ({ page }) => {
  await open(page, '1');
  const last = page.locator('.clip:not(.hidden) [data-p]').last();
  await page.keyboard.press('End');
  await expect(last).toBeInViewport();
  const all = await glyphs(page);
  const from = all.length - 5;
  const { x } = all[from];
  const size = page.viewportSize()!;
  for (const to of [
    { x, y: size.height - 20 },
    { x: size.width - 10, y: size.height - 10 },
    // 글이 끝난 아래의 빈 곳.
    { x, y: all[from].bottom + 60 },
  ]) {
    await drag(page, all[from], to);
    expect(await chosen(page)).toEqual({ text: join(all.slice(from)), back: false });
    // 문단 사이의 빈 줄이나 다음 장의 빈 줄이 붙지 않는다.
    expect(await page.evaluate(() => String(getSelection()))).not.toMatch(/\n/);
    await page.mouse.up();
    await unselect(page);
  }
});

test('고른 글을 눌러 여백으로 끌면 선택은 그대로다', async ({ page }) => {
  await open(page, '1');
  await press(page, 'PageDown');
  const all = await glyphs(page);
  const from = pressAt(all, 0);
  for (const { name, to } of await margins(page, all, from)) {
    await drag(page, all[from], all[from + 8]);
    await page.mouse.up();
    const before = await chosen(page);
    await page.mouse.move(all[from + 3].x, all[from + 3].y);
    await page.mouse.down();
    // macOS는 잠깐 누르고 있어야 글을 옮긴다.
    await page.waitForTimeout(250);
    await page.mouse.move(to.x, to.y, { steps: 4 });
    expect.soft(await chosen(page), name).toEqual(before);
    await page.mouse.up();
    await unselect(page);
  }
});

test('여백으로 끄는 동안 보이지 않는 글이 한 번도 그려지지 않는다', async ({ page }) => {
  await open(page, '1');
  await press(page, 'PageDown');
  const all = await glyphs(page);
  const from = pressAt(all, 0);
  // 그리기 직전, 다른 requestAnimationFrame이 모두 돈 뒤에 선택을 적는다.
  await page.evaluate(() => {
    const seen = ((window as unknown as { seen: string[] }).seen = []) as string[];
    const watched = document.body.appendChild(document.createElement('div'));
    watched.style.cssText = 'position: fixed; width: 1px; height: 1px';
    new ResizeObserver(() => seen.push(String(getSelection()).replace(/\s/g, ''))).observe(watched);
    const next = () => {
      watched.style.width = `${(parseFloat(watched.style.width) % 9) + 1}px`;
      requestAnimationFrame(next);
    };
    next();
  });
  for (const { to } of await margins(page, all, from)) {
    await page.mouse.move(all[from].x, all[from].y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();
    await unselect(page);
  }
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  const text = join(all);
  expect(seen.filter((each) => each !== '').length).toBeGreaterThan(20);
  expect(seen.filter((each) => !text.includes(each))).toEqual([]);
});

test('여백에서 놓은 뒤 Shift+방향키로 쪽 끝을 넘겨 고를 수 있다', async ({ page }) => {
  await open(page, '1');
  const all = await glyphs(page);
  const from = pressAt(all, 0);
  const bottom = (await margins(page, all, from)).find(({ name }) => name === '아래')!;
  await drag(page, all[from], bottom.to);
  await page.mouse.up();
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('Shift+ArrowRight');
  const { text, back } = await chosen(page);
  expect(back).toBe(false);
  expect(text.startsWith(bottom.expected.text)).toBe(true);
  expect(text.length).toBeGreaterThan(bottom.expected.text.length);
});

/** 고른 글의 방향과 글. 빈칸은 하나로 친다. */
const picked = (page: Page) =>
  page.evaluate(() => {
    const selection = getSelection()!;
    const range = document.createRange();
    range.setStart(selection.anchorNode!, selection.anchorOffset);
    const back = range.comparePoint(selection.focusNode!, selection.focusOffset) < 0;
    const text = String(selection).replace(/\s+/g, ' ').trim();
    return `${text === '' ? '·' : back ? '←' : '→'} ${text}`;
  });

for (const { name, columns, book, settings } of [
  { name: '1단', columns: '1', book: 'short', settings: {} },
  { name: '2단', columns: '2', book: 'short', settings: {} },
  {
    name: '1단, 줄 간격과 문단 간격을 가장 넓게',
    columns: '1',
    book: 'short',
    settings: { 'typo.line_height': 2.4, 'typo.paragraph_spacing': 1 },
  },
  {
    name: '2단, 줄 간격과 문단 간격을 가장 넓게',
    columns: '2',
    book: 'short',
    settings: { 'typo.line_height': 2.4, 'typo.paragraph_spacing': 1 },
  },
  {
    name: '문단 안에서 줄을 바꾼 글',
    columns: '1',
    book: 'lines',
    settings: { 'typo.paragraph_spacing': 1 },
  },
  {
    // 화면 배율이 125%나 150%면 포인터의 자리에 소수가 붙는다.
    name: '줄 간격을 가장 좁게, 0.2px씩',
    columns: '1',
    book: 'lines',
    settings: { 'typo.line_height': 1.4 },
  },
] as const) {
  for (const [turns, column] of [
    [0, 0],
    [1, 0],
    ...(columns === '2' ? [[0, 1] as const, [1, 1] as const] : []),
  ] as const) {
    test(`글 안의 줄 끝과 바로 옆 여백에서 같은 글이 골라진다: ${name}, ${turns + 1}번째 쪽 ${column + 1}번째 단`, async ({
      page,
    }) => {
      const [width, height, size] = columns === '1' ? [960, 720, 19] : [1500, 800, 28];
      await page.setViewportSize({ width, height });
      await openBook(page, book, {
        'reader.columns': columns,
        'typo.size': size,
        ...settings,
      });
      await press(page, 'PageDown', turns);
      const all = await glyphs(page);
      const box = await page.evaluate(() => {
        const { left, right } = document.querySelector('.view')!.getBoundingClientRect();
        return { left, right };
      });
      const from = pressAt(all, column);
      const y = Math.round(all[from].y);
      const [far, step] = name.includes('0.2px') ? [15, 0.2] : [name.includes('넓게') ? 70 : 40, 1];
      // 줄과 줄 사이를 모두 지난다. 문단 사이의 빈 곳은 아래 시험에서 본다.
      const points = await page.evaluate(
        ({ y, far, step, left, right }) => {
          const found: { side: string; text: number; margin: number; y: number }[] = [];
          for (let i = 0; i <= (2 * far) / step; i += 1)
            for (const [side, text, margin] of [
              ['왼쪽', left + 1, left - 24],
              ['오른쪽', right - 1, right + 24],
            ] as const) {
              const at = y + Math.round((i * step - far) * 10) / 10;
              if (document.elementFromPoint(text, at)?.closest('[data-p]'))
                found.push({ side, text, margin, y: at });
            }
          return found;
        },
        { y, far, step, ...box },
      );
      expect(points.length).toBeGreaterThan(50);
      const walk = async (where: 'text' | 'margin') => {
        const found: Record<string, string> = {};
        await drag(page, all[from]);
        for (const point of points) {
          await page.mouse.move(point[where], point.y);
          found[`${point.side} ${(point.y - y).toFixed(1)}`] = await picked(page);
        }
        await page.mouse.up();
        await unselect(page);
        return found;
      };
      const outside = await walk('margin');
      // 글 안에서 고르는 것은 앱이 끼어들지 못하게 하고 브라우저에 맡긴다.
      await page.evaluate(() => {
        addEventListener('mousedown', (event) => event.stopImmediatePropagation(), true);
      });
      expect(outside).toEqual(await walk('text'));
    });
  }
}

test('문단 사이의 빈 곳과 같은 높이의 여백에서는 가까운 줄까지 골라진다', async ({ page }) => {
  await open(page, '1', { 'typo.line_height': 2.4, 'typo.paragraph_spacing': 1 });
  await press(page, 'PageDown');
  const all = await glyphs(page);
  const { left, right, gaps } = await page.evaluate(() => {
    const { left, right } = document.querySelector('.view')!.getBoundingClientRect();
    const boxes = [...document.querySelectorAll('.clip:not(.hidden) [data-p]')]
      .flatMap((paragraph) => [...paragraph.getClientRects()])
      .filter((box) => box.left >= left && box.right <= right + 1);
    const gaps = boxes.slice(1).map((box, i) => ({ top: boxes[i].bottom, bottom: box.top }));
    return { left, right, gaps };
  });
  expect(gaps.length).toBeGreaterThan(3);
  for (const { top, bottom } of gaps) {
    for (const [near, y, line] of [
      ['위', top + 3, top - 20],
      ['아래', bottom - 3, bottom + 20],
    ] as const) {
      const row = all.filter((each) => onLine(each, line));
      const from = all.indexOf(row[Math.floor(row.length / 2)]);
      await drag(page, all[from], { x: left - 24, y });
      expect
        .soft(await chosen(page), `${near} 줄, 왼쪽`)
        .toEqual({ text: join(all.slice(all.indexOf(row[0]), from)), back: true });
      await page.mouse.move(right + 24, y);
      expect
        .soft(await chosen(page), `${near} 줄, 오른쪽`)
        .toEqual({ text: join(all.slice(from, all.indexOf(row.at(-1)!) + 1)), back: false });
      await page.mouse.up();
      await unselect(page);
    }
  }
});

for (const line_height of [1.85, 2.4]) {
  test(`옆 여백으로 끌다 위아래로 조금 벗어나도 뒤집히지 않는다: 줄 간격 ${line_height}`, async ({
    page,
  }) => {
    await open(page, '1', { 'typo.line_height': line_height, 'typo.paragraph_spacing': 1 });
    for (const turns of [0, 1]) {
      await press(page, 'PageDown', turns);
      const all = await glyphs(page);
      const from = pressAt(all, 0);
      const list = await margins(page, all, from);
      // 줄이 차지하는 높이의 절반에서 1px 모자란 만큼이다.
      const most = Math.floor((19 * line_height) / 2) - 1;
      for (const { name, to, expected } of list) {
        if (!/왼쪽|오른쪽/.test(name)) continue;
        await drag(page, all[from]);
        for (let off = -most; off <= most; off += 1) {
          await page.mouse.move(to.x, to.y + off);
          expect.soft(await chosen(page), `${name}, ${off}px`).toEqual(expected);
        }
        await page.mouse.up();
        await unselect(page);
      }
    }
  });
}

for (const [name, clicks] of [
  ['두 번', 2],
  ['세 번', 3],
] as const) {
  test(`${name} 눌러 여백에 나갔다가 다른 문단의 처음이나 끝으로 돌아와도 나가지 않은 때와 같다`, async ({
    page,
  }) => {
    await open(page, '1');
    await press(page, 'PageDown');
    const all = await glyphs(page);
    const from = pressAt(all, 0);
    const [out] = await margins(page, all, from);
    // 문단마다 첫 글자와 마지막 글자의 왼쪽과 오른쪽 절반.
    const spots = await page.evaluate(() => {
      const view = document.querySelector('.view')!.getBoundingClientRect();
      const found: Point[] = [];
      for (const paragraph of document.querySelectorAll('.clip:not(.hidden) [data-p]')) {
        const node = paragraph.lastChild;
        if (!(node instanceof Text)) continue;
        for (const at of [0, node.length - 1]) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          const { left, width, top, height } = range.getBoundingClientRect();
          if (left < view.left || left > view.right) continue;
          for (const part of [0.2, 0.8])
            found.push({ x: left + width * part, y: top + height / 2 });
        }
      }
      return found;
    });
    expect(spots.length).toBeGreaterThan(12);
    const pick = async (to: Point, through?: Point) => {
      await page.mouse.move(all[from].x, all[from].y);
      for (let count = 1; count <= clicks; count += 1) {
        if (count > 1) await page.mouse.up({ clickCount: count - 1 });
        await page.mouse.down({ clickCount: count });
      }
      if (through) await page.mouse.move(through.x, through.y, { steps: 2 });
      await page.mouse.move(to.x, to.y, { steps: 2 });
      const { text } = await chosen(page);
      await page.mouse.up({ clickCount: clicks });
      await unselect(page);
      return text;
    };
    const [straight, returned]: string[][] = [[], []];
    for (const each of spots) {
      straight.push(await pick(each));
      returned.push(await pick(each, out.to));
    }
    expect(returned).toEqual(straight);
  });
}

test('문단의 마지막 줄에서 여백으로 끌어도 끝에 줄바꿈이 붙지 않는다', async ({ page }) => {
  await open(page, '1', { 'typo.paragraph_spacing': 1 });
  await press(page, 'PageDown');
  const { right, ends } = await page.evaluate(() => {
    const view = document.querySelector('.view')!.getBoundingClientRect();
    const ends: { x: number; y: number; gap: number; text: string }[] = [];
    for (const paragraph of document.querySelectorAll('.clip:not(.hidden) [data-p]')) {
      const node = paragraph.lastChild;
      if (!(node instanceof Text)) continue;
      const range = document.createRange();
      range.setStart(node, node.length - 3);
      range.setEnd(node, node.length - 2);
      const { left, width, top, bottom } = range.getBoundingClientRect();
      if (left < view.left || left > view.right) continue;
      const box = [...paragraph.getClientRects()].at(-1)!;
      const text = node.data.slice(-3);
      ends.push({ x: left + width / 4, y: (top + bottom) / 2, gap: box.bottom + 5, text });
    }
    return { right: view.right, ends };
  });
  expect(ends.length).toBeGreaterThan(3);
  for (const { x, y, gap, text } of ends) {
    // 같은 줄, 그리고 문단 사이의 빈 곳에서 이 문단에 가까운 쪽.
    for (const to of [
      { x: right + 24, y },
      { x: right + 24, y: gap },
      { x: right - 4, y: gap },
    ]) {
      await drag(page, { x, y }, to);
      expect.soft(await page.evaluate(() => String(getSelection()))).toBe(text);
      await page.mouse.up();
      await unselect(page);
    }
  }
});

test('글 밖을 지나 다시 글로 들어가도 어디서 눌렀든 누른 곳부터 골라진다', async ({ page }) => {
  await open(page, '2');
  await press(page, 'PageDown');
  const all = await glyphs(page);
  const middle = all[pressAt(all, 0)];
  const line = all.filter((each) => each.column === 0 && onLine(each, middle.y));
  const target = pressAt(all, 1);
  const { view, gap } = await page.evaluate(() => {
    const { left, right } = document.querySelector('.view')!.getBoundingClientRect();
    return { view: { left, right }, gap: (left + right) / 2 };
  });
  // 글자마다, 그리고 줄 끝의 빈 곳에서 누른다.
  const end = line.at(-1)!;
  const starts = [
    ...line.map((glyph) => ({ x: glyph.x, y: glyph.y, from: all.indexOf(glyph) })),
    { x: gap - 75, y: end.y, from: all.indexOf(end) + 1 },
  ];
  for (const { x, y, from } of starts) {
    for (const [name, out, to] of [
      ['단 사이를 지나 둘째 단', { x: gap, y }, target],
      ['왼쪽 여백에서 첫째 단의 위', { x: view.left / 2, y }, 3],
      ['오른쪽 여백에서 둘째 단', { x: view.right + 20, y }, target],
    ] as const) {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(out.x, out.y);
      await page.mouse.move(all[to].x, all[to].y);
      const expected =
        to < from
          ? { text: join(all.slice(to, from)), back: true }
          : { text: join(all.slice(from, to)), back: false };
      expect.soft(await chosen(page), `${from}번째 글자, ${name}`).toEqual(expected);
      await page.mouse.up();
      await unselect(page);
    }
  }
});

/** 고른 글. 줄 끝에 붙는 빈칸과 줄바꿈의 개수만 가리지 않는다. */
const words = (page: Page) =>
  page.evaluate(() => String(getSelection()).replace(/\s+/g, ' ').trim());

for (const [name, book, turns] of [
  ['문단에 줄바꿈이 없는 책', 'short', [0]],
  ['문단 안에서 줄을 바꾼 책', 'lines', [0, 1]],
  ['들여쓰기로 문단을 나눈 책', 'lines_indent', [1]],
  ['줄이 아주 많은 문단', 'lines_long', [1]],
  ['제목이 여러 줄인 책', 'names', [0]],
  ['제목이 쪽 중간에 오는 책', 'fresh_sections&indexing', [0]],
  ['부로 나뉜 책', 'parts', [1]],
] as const) {
  for (const clicks of [1, 2, 3]) {
    test(`${clicks}번 눌러 여백에 나갔다가 돌아와도 나가지 않은 때와 같다: ${name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 960, height: 720 });
      await openBook(page, book, { 'typo.size': 19 });
      // `lines_long`의 긴 문단은 가운데 장에 있다.
      if (book === 'lines_long') await page.keyboard.press('Control+PageDown');
      for (const turn of turns) {
        if (turn > 0) await press(page, 'PageDown');
        const all = await glyphs(page);
        const rows = [...new Set(all.map(({ y }) => Math.round(y)))].map((y) =>
          all.filter((each) => Math.round(each.y) === y),
        );
        expect(rows.length).toBeGreaterThan(8);
        const right = await page.evaluate(
          () => document.querySelector('.view')!.getBoundingClientRect().right,
        );
        // 줄마다 처음, 가운데, 끝의 글자와 끝 글자의 오른쪽 절반, 줄 끝의 빈 곳.
        const spots = rows.flatMap((row): Point[] => {
          const last = row.at(-1)!;
          const { y } = last;
          return [
            row[0],
            row[row.length >> 1],
            last,
            { x: last.right - 1, y },
            { x: right - 1, y },
          ];
        });
        // 첫 줄에서 누르면 뒤로, 마지막 줄에서 누르면 앞으로 고른다.
        for (const row of [rows[0], rows.at(-1)!]) {
          const from = row[row.length >> 1];
          const walk = async (through: boolean) => {
            await page.mouse.move(from.x, from.y);
            for (let count = 1; count <= clicks; count += 1) {
              if (count > 1) await page.mouse.up({ clickCount: count - 1 });
              await page.mouse.down({ clickCount: count });
            }
            const found: string[] = [];
            for (const to of spots) {
              if (through) await page.mouse.move(right + 24, from.y);
              await page.mouse.move(to.x, to.y);
              found.push(await words(page));
            }
            await page.mouse.up({ clickCount: clicks });
            await unselect(page);
            return found;
          };
          const straight = await walk(false);
          expect(new Set(straight).size).toBeGreaterThan(5);
          expect(await walk(true), `${turn + 1}번째 쪽, "${from.text}"에서`).toEqual(straight);
        }
      }
    });
  }
}

test('두 번 눌러 끌다 단의 마지막 줄 끝이나 그 아래로 돌아오면 그 줄까지 골라진다', async ({
  page,
}) => {
  // 마지막 줄이 "11번째"의 11과 번째 사이에서 빈칸 없이 접힌다.
  await page.setViewportSize({ width: 1000, height: 700 });
  await openBook(page, 'short.zwsp', {
    'reader.columns': '2',
    'typo.size': 14,
    'typo.align': 'left',
  });
  const all = await glyphs(page);
  const first = all.filter((each) => each.column === 0);
  const last = first.at(-1)!;
  const from = first[first.length >> 1];
  const pick = async (...path: Point[]) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ clickCount: 1 });
    await page.mouse.up({ clickCount: 1 });
    await page.mouse.down({ clickCount: 2 });
    for (const { x, y } of path) await page.mouse.move(x, y);
    const text = await words(page);
    await page.mouse.up({ clickCount: 2 });
    await unselect(page);
    return text;
  };
  expect(last.text).toBe('1');
  for (const y of [last.y, last.bottom + 15]) {
    const end = { x: last.right + 2, y };
    const returned = await pick({ x: 985, y: from.y }, end);
    expect(returned).toMatch(/남았다\. 11$/);
    // 줄 아래에서는 OS마다 다르다. macOS의 Chromium은 다음 줄의 "번째"까지 고른다.
    if (y === last.y || process.platform === 'win32') expect(returned).toBe(await pick(end));
  }
});
