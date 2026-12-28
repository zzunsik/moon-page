// 보이는 글을 여백까지 끌면 보이는 글만 골라지는지 본다(#213).
import type { Page } from '@playwright/test';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { openBook, press, spot } from './reading';
import { expect, test } from './screens';

interface Point {
  x: number;
  y: number;
}

interface Glyph extends Point {
  text: string;
  column: number;
  top: number;
  bottom: number;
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
        found.push({ text: node.data[i], column, top, bottom, x, y });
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
