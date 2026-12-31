// NVDA가 여러 줄로 읽는 문단을 줄마다 나눠도(#212) 보이는 것과 고르는 것은 그대로고, 읽는 줄은 늘 화면에 있는지
// 본다. 나누지 않은 문단은 같은 화면에서 줄을 다시 이어 붙여 만든다.
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { readingLines } from '../../src/lib/reader/reading-lines';
import { differentPixels } from './pixels';
import { openBook, press, visible } from './reading';
import { expect, test } from './screens';

const views = {
  쪽: { width: 960, settings: { 'reader.columns': '1' } },
  '두 단': { width: 1500, settings: { 'reader.columns': '2', 'typo.size': 28 } },
  스크롤: { width: 960, settings: { 'reader.mode': 'scroll' } },
} satisfies Record<string, { width: number; settings: Partial<Settings> }>;
type View = keyof typeof views;
const viewNames = Object.keys(views) as View[];

async function open(page: Page, view: View, query: string, settings: Partial<Settings> = {}) {
  await page.setViewportSize({ width: views[view].width, height: 720 });
  await openBook(page, query, { ...views[view].settings, ...settings });
}

/** 나뉜 줄을 이어 붙여 문단의 글을 노드 하나로 만든다. */
const join = (page: Page) =>
  page.evaluate(() => {
    for (const paragraph of document.querySelectorAll('p:has([data-line])')) {
      paragraph.replaceChildren(paragraph.textContent);
    }
  });

type Placed = [glyph: string, ...edges: number[]];

/** `selector`의 글자마다 놓인 자리. 그려지지 않는 글자는 글자만 있다. */
const places = (page: Page, selector: string) =>
  page.evaluate((selector) => {
    const range = document.createRange();
    return [...document.querySelectorAll(selector)].flatMap((paragraph) => {
      const found: Placed[] = [];
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        for (let i = 0; i < node.length; i += 1) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const rects = [...range.getClientRects()].filter(({ width }) => width > 0);
          found.push([
            node.data[i],
            ...rects.flatMap(({ left, top, right }) => [left, top, right]),
          ]);
        }
      }
      return found;
    });
  }, selector);

/** 자리가 달라진 글자. 글을 나누면 Chromium이 자리를 1/64px로 다시 맞춰 그만큼은 달라진다. */
const moved = (before: Placed[], after: Placed[]) =>
  before.length === after.length
    ? before.flatMap(([glyph, ...edges], i) => {
        const [other, ...to] = after[i];
        const same =
          glyph === other &&
          edges.length === to.length &&
          edges.every((edge, k) => Math.abs(edge - to[k]) < 0.1);
        return same ? [] : [`${i} ${glyph} ${edges.join()} → ${other} ${to.join()}`];
      })
    : [`글자 ${before.length}개 → ${after.length}개`];

test('한 줄로 읽는 문단은 그대로 두고, 나머지는 줄마다 접근성 트리에 나온다', async ({ page }) => {
  for (const shape of ['short', 'lines', 'long']) {
    const book = mockBook(shape);
    await open(page, '쪽', `${shape}&at=${book.segments[1].start}`);
    const texts = book.segments[1].paragraphs.filter(({ heading }) => !heading).map(({ t }) => t);
    const article = page.locator('.clip:not(.hidden) article');
    const shown = await article.locator('p').evaluateAll((paragraphs) =>
      paragraphs.map(({ children, textContent }) => ({
        text: textContent,
        lines: [...children].map(({ textContent }) => textContent),
      })),
    );
    const lines = texts.map(readingLines);
    expect(lines.some((each) => each.length > 1)).toBe(true);
    expect(shown).toEqual(
      texts.map((text, i) => ({ text, lines: lines[i].length > 1 ? lines[i] : [] })),
    );

    const client = await page.context().newCDPSession(page);
    const { nodes } = await client.send('Accessibility.getFullAXTree');
    const byId = new Map(nodes.map((node) => [node.nodeId, node]));
    const textOf = (id: string): string => {
      const { role, name, childIds } = byId.get(id)!;
      if (role?.value === 'StaticText') return String(name?.value ?? '');
      return (childIds ?? []).map(textOf).join('');
    };
    const read = nodes
      .filter(({ role, ignored }) => role?.value === 'paragraph' && !ignored)
      .map(({ childIds }) =>
        (childIds ?? []).filter((id) => byId.get(id)?.role?.value === 'generic').map(textOf),
      );
    const oneSpace = (all: string[]) => all.map((text) => text.replace(/\s+/g, ' ').trim());
    const expected = lines.filter((each) => each.length > 1).map(oneSpace);
    expect(read.map(oneSpace)).toEqual(expect.arrayContaining(expected));
    // NVDA가 다시 나누지 않는 길이다.
    expect(Math.max(...read.flat().map(({ length }) => length))).toBeLessThanOrEqual(100);
  }
});

test.describe('나눠도 글자의 자리가 같다', () => {
  for (const view of viewNames) {
    for (const align of ['left', 'justify'] as const) {
      test(`${view}, ${align}`, async ({ page }) => {
        for (const shape of ['long', 'lines', 'short']) {
          const { start } = mockBook(shape).segments[1];
          await open(page, view, `${shape}&at=${start}`, { 'typo.align': align });
          await expect(page.locator(`[data-seg="${start}"] p`).last()).toHaveCSS(
            'text-align',
            align,
          );
          expect(await page.locator(`[data-seg="${start}"] [data-line]`).count()).toBeGreaterThan(
            5,
          );
          const split = await places(page, `[data-seg="${start}"] p`);
          await join(page);
          expect(moved(await places(page, `[data-seg="${start}"] p`), split)).toEqual([]);
        }
      });
    }
  }

  test('줄이 수천 개라 묶은 문단', async ({ page }) => {
    const { start, paragraphs } = mockBook('lines_long').segments[1];
    await open(page, '쪽', `lines_long&at=${start}`);
    const selector = `[data-seg="${start}"] p`;
    const count = paragraphs.flatMap(({ t, heading }) => (heading ? [] : readingLines(t))).length;
    expect(count).toBeGreaterThan(2000);
    await expect(page.locator(`${selector} > span > [data-line]`)).toHaveCount(count);
    const split = await places(page, selector);
    await join(page);
    expect(moved(await places(page, selector), split)).toEqual([]);
  });

  test('합자, 이모지, 조합 문자, 이어진 빈칸', async ({ page }) => {
    await open(page, '쪽', 'short');
    const texts = [
      'office waffle affinity flow final '.repeat(12),
      'ffi'.repeat(80),
      `${'가'.repeat(99)}🌙${'나'.repeat(98)}👨‍👩‍👧${'다'.repeat(50)}`,
      'e\u0301'.repeat(130),
      '\u1112\u1161\u11ab'.repeat(90),
      `하나   \t 둘${'   셋'.repeat(120)}   \n   넷`,
      '\u3000'.repeat(3) + '밤이 깊었다. '.repeat(30),
    ];
    for (const text of texts) {
      const show = (lines: string[]) =>
        page.evaluate((lines) => {
          const paragraph = document.querySelector('.clip:not(.hidden) p')!;
          const line = document.querySelector('[data-line]')!;
          paragraph.replaceChildren(
            ...lines.map((text) => {
              const each = line.cloneNode() as HTMLElement;
              each.textContent = text;
              return lines.length > 1 ? each : text;
            }),
          );
        }, lines);
      const lines = readingLines(text);
      expect(lines.length).toBeGreaterThan(1);
      await show([text]);
      const first = page.locator('.clip:not(.hidden) p').first();
      const [whole, plain] = [await places(page, '.clip:not(.hidden) p'), await first.innerText()];
      const shots = [(await first.screenshot()).toString('base64')];
      await show(lines);
      const what = text.slice(0, 20);
      const split = await places(page, '.clip:not(.hidden) p');
      if (text.startsWith('ffi')) {
        // 합자의 가운데서 나뉘어도 합자로 그린다. 그 너비가 모두 첫 글자의 것이 된다.
        const wide = (all: Placed[]) =>
          all.filter(([glyph, left, , right]) => glyph === 'f' && right - left > 15).length;
        expect.soft([wide(whole), wide(split)]).toEqual([0, 1]);
      } else expect.soft(moved(whole, split), what).toEqual([]);
      // 1/64px가 달라지면 글자 몇 개의 가장자리가 옅게 달라진다.
      shots.push((await first.screenshot()).toString('base64'));
      const { width, height } = (await first.boundingBox())!;
      const different = await page.evaluate(differentPixels, shots);
      expect.soft(different / (width * height), what).toBeLessThan(0.005);
      expect.soft(await first.innerText(), what).toBe(plain);
    }
  });
});

interface Point {
  x: number;
  y: number;
}

/** 화면에서 줄이 나뉜 곳마다 앞의 `around`자와 뒤의 `around`자. */
const borders = (page: Page, around: number) =>
  page.evaluate((around) => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    const range = document.createRange();
    const found: Point[][] = [];
    for (const line of document.querySelectorAll(
      '.clip:not(.hidden) [data-line], .scroller [data-line]',
    )) {
      const [before, after] = [line.previousSibling?.firstChild, line.firstChild] as Text[];
      if (!before) continue;
      const at = (node: Text, from: number, to: number) =>
        Array.from({ length: to - from }, (_, i) => i + from).flatMap((i) => {
          if (!node.data[i]?.trim()) return [];
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const { left, right, top, bottom } = range.getBoundingClientRect();
          return [{ x: left + (right - left) / 4, y: (top + bottom) / 2 }];
        });
      const near = [
        ...at(before, Math.max(0, before.length - around), before.length),
        ...at(after, 0, around),
      ];
      const inside = near.every(
        ({ x, y }) => x > view.left && x < view.right && y > view.top + 5 && y < view.bottom - 5,
      );
      if (inside && near.length > around) found.push(near);
    }
    return found;
  }, around);

test.describe('줄이 나뉜 곳을 걸쳐 골라도 나누지 않은 때와 같다', () => {
  for (const view of viewNames) {
    for (const [name, shape] of [
      ['낱말 사이', 'long'],
      ['줄바꿈', 'lines'],
      ['낱말 가운데', 'long'],
    ]) {
      // 쪽을 나눈 화면에서 한 시험이 모두 누르면 Windows에서 30초를 넘기도 한다(#282).
      for (const times of view === '스크롤' ? [[1, 2, 3]] : [[1], [2], [3]]) {
        test(`${view}, ${name}, ${times.join('·')}번 누르기`, async ({ page }) => {
          const { start } = mockBook(shape).segments[1];
          await open(page, view, `${shape}&at=${start}`);
          if (name === '낱말 가운데') {
            // 100자 넘게 빈칸이 없으면 NVDA는 낱말 가운데서 줄을 나눈다. 그때처럼 나뉜 곳을 한 낱말로 잇는다.
            await page.locator('[data-line]').evaluateAll((lines) => {
              for (const line of lines) line.textContent = line.textContent.replace(/..$/, '밤밤');
            });
          }
          // 누른 곳이 화면의 가장자리여도 쪽을 넘기지 않게 한다.
          await page.evaluate(() =>
            addEventListener('click', (event) => event.stopPropagation(), true),
          );
          const all = await borders(page, 6);
          expect(all.length).toBeGreaterThan(0);
          const box = (await page.locator('.view, .scroller').boundingBox())!;
          const out = { x: box.x + box.width + 20, y: box.y + box.height / 2 };

          /** 누른 횟수와 지나는 자리마다 고른 글. */
          const choose = async () => {
            const chosen: Record<string, string> = {};
            for (const [i, near] of all.slice(0, 3).entries()) {
              const [from, to] = [near[0], near.at(-1)!];
              for (const clicks of times) {
                for (const [name, path] of Object.entries({
                  누르기만: [],
                  뒤로: [to],
                  '여백에 나갔다가 뒤로': [out, to],
                  '여백에 나갔다가 바로 앞으로': [out, near[Math.floor(near.length / 2) - 1]],
                  '여백에 나갔다가 바로 뒤로': [out, near[Math.floor(near.length / 2)]],
                })) {
                  if (view === '스크롤' && path.length > 1) continue;
                  for (const [side, start] of [
                    ['앞', from],
                    ['뒤', to],
                  ] as const) {
                    await page.evaluate(() => getSelection()!.removeAllRanges());
                    await page.mouse.move(start.x, start.y);
                    for (let count = 1; count <= clicks; count += 1) {
                      if (count > 1) await page.mouse.up({ clickCount: count - 1 });
                      await page.mouse.down({ clickCount: count });
                    }
                    for (const { x, y } of path) await page.mouse.move(x, y, { steps: 3 });
                    await page.mouse.up({ clickCount: clicks });
                    chosen[`${i} ${side}에서 ${clicks}번 ${name}`] = await page.evaluate(() => {
                      let copied = '';
                      const listen = () => (copied = String(getSelection()));
                      addEventListener('copy', listen, { once: true });
                      document.execCommand('copy');
                      return copied;
                    });
                  }
                }
              }
            }
            return chosen;
          };
          const split = await choose();
          await join(page);
          const whole = await choose();
          expect(Object.values(whole).filter(Boolean).length).toBeGreaterThan(6);
          expect(split).toEqual(whole);
        });
      }
    }
  }
});

test('문단을 통째로 복사해도 줄이 나뉜 곳에 줄바꿈이나 빈칸이 들어가지 않는다', async ({
  page,
}) => {
  for (const shape of ['long', 'lines']) {
    await open(page, '쪽', `${shape}&at=${mockBook(shape).segments[1].start}`);
    const copy = () =>
      page.evaluate(() => {
        getSelection()!.selectAllChildren(document.querySelector('.clip:not(.hidden) article')!);
        const plain = String(getSelection());
        const html = document.createElement('div');
        html.append(getSelection()!.getRangeAt(0).cloneContents());
        return [plain, html.textContent];
      });
    const split = await copy();
    await join(page);
    expect(split).toEqual(await copy());
  }
});

for (const view of viewNames) {
  test(`줄이 나뉜 곳에 걸친 글을 찾으면 그 글에 표시한다: ${view}`, async ({ page }) => {
    const book = mockBook('short');
    const { t } = book.segments[1].paragraphs.find(({ t }) => readingLines(t).length > 1)!;
    const [first, second] = readingLines(t);
    const query = (first.slice(-50) + second.slice(0, 15)).trim();
    await open(page, view, 'short');
    await page.keyboard.press('Control+f');
    await page.getByRole('textbox').fill(query);
    await page.keyboard.press('Enter');
    await expect(page.getByText(/^\d+개를 찾았습니다\.$/)).toBeVisible();
    await page.keyboard.press('F3');
    const marked = () =>
      page.evaluate(() => [...(CSS.highlights.get('found') ?? [])].map((range) => String(range)));
    await expect.poll(async () => (await marked()).length).toBeGreaterThan(0);
    expect(new Set(await marked())).toEqual(new Set([query]));
    const [node, next] = await page.evaluate(() => {
      const [range] = CSS.highlights.get('found')! as unknown as Iterable<Range>;
      return [range.startContainer, range.endContainer].map((node) => node.textContent);
    });
    expect([node, next]).toEqual([first, second]);
  });
}

/**
 * NVDA처럼 줄을 하나씩 읽는다. 줄이 틀 안에 다 보이지 않으면 가운데가 틀의 가운데에 오게 스크롤한다. 읽은 뒤에 줄의
 * 시작이나 끝이 화면에 없던 줄과, 보이던 줄인데 쪽이 바뀐 줄을 준다.
 */
const readAll = (page: Page, back: boolean) =>
  page.evaluate(async (back) => {
    const lines = () => [
      ...document.querySelectorAll(
        '.clip:not(.hidden) :is([data-line], [data-p]:not(:has([data-line])))',
      ),
    ];
    const count = lines().length;
    const missed: string[] = [];
    let turns = 0;
    for (let i = 0; i < count; i += 1) {
      const line = lines()[back ? count - 1 - i : i];
      const clip = line.closest('.clip')!;
      const article = line.closest('article')!;
      const view = clip.parentElement!.getBoundingClientRect();
      const seen = () =>
        [...line.getClientRects()].some(({ left }) => left >= view.left - 1 && left < view.right);
      const [before, at] = [seen(), article.style.transform];
      const { left, right } = line.getBoundingClientRect();
      if (left < view.left - 12 || right > view.right + 12)
        clip.scrollLeft += (left + right - view.left - view.right) / 2;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const turned = article.style.transform !== at;
      if (turned) turns += 1;
      if (!seen()) missed.push(`${i} 안 보임: ${line.textContent}`);
      if (before && turned) missed.push(`${i} 보이는데 넘김: ${line.textContent}`);
    }
    return { missed, turns };
  }, back);

for (const shape of ['long', 'lines', 'short']) {
  test(`한 줄씩 읽으면 읽는 줄이 늘 화면에 있고, 보이는 줄에서는 쪽이 바뀌지 않는다: ${shape}`, async ({
    page,
  }) => {
    test.slow();
    const { start } = mockBook(shape).segments[1];
    for (const [width, height, columns, size] of [
      [960, 720, '1', 19],
      [1500, 800, '2', 28],
      // 줄 하나가 세 단에 걸치기도 한다.
      [801, 540, '2', 32],
    ] as const) {
      await page.setViewportSize({ width, height });
      await openBook(page, `${shape}&at=${start}`, {
        'reader.columns': columns,
        'typo.size': size,
      });
      for (const back of [false, true]) {
        const { missed, turns } = await readAll(page, back);
        expect.soft(missed, `${width}×${height}, ${back ? '↑' : '↓'}`).toEqual([]);
        expect(turns).toBeGreaterThan(0);
      }
    }
  });
}

/** 화면의 첫 글자가 든 줄. 문단의 첫 줄이 아니면 `inside`다. */
const topLine = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    const range = document.createRange();
    const root = document.querySelector('.view .clip:not(.hidden), .scroller')!;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const line = node.parentElement!.closest('[data-line], [data-p]');
      for (let i = 0; line && i < node.length; i += 1) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const { left, right, top, width } = range.getBoundingClientRect();
        if (!width || right <= view.left || left >= view.right || top < view.top - 2) continue;
        const paragraph = line.closest('[data-p]')!;
        return {
          text: line.textContent,
          inside: line !== paragraph && line !== paragraph.querySelector('[data-line]'),
          starts: line.previousSibling?.textContent?.endsWith('\n') ?? false,
          seg: line.closest<HTMLElement>('[data-seg]')!.dataset.seg,
        };
      }
    }
    throw new Error('화면에 글자가 없다');
  });

/**
 * 접근성 트리에서 `line`의 바로 앞과 바로 뒤에 블록의 경계가 있는지. NVDA는 `display`가 `inline`이 아닌 것을 블록으로
 * 보고, 블록 앞뒤에서 줄을 나눈다(gecko_ia2.cpp, storage.cpp).
 */
async function blockEdges(page: Page, line: string): Promise<{ before: boolean; after: boolean }> {
  const client = await page.context().newCDPSession(page);
  const { nodes } = await client.send('Accessibility.getFullAXTree');
  await client.send('DOM.getDocument');
  const edges = { before: false, after: false };
  for (const { ignored, role, backendDOMNodeId } of nodes) {
    if (ignored || role?.value !== 'generic') continue;
    const { object } = await client.send('DOM.resolveNode', { backendNodeId: backendDOMNodeId });
    const { result } = await client.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      returnByValue: true,
      arguments: [{ value: line }],
      functionDeclaration: `function (text) {
        if (!(this instanceof Element) || !this.closest('[data-p]')) return [false, false];
        if (getComputedStyle(this).display === 'inline') return [false, false];
        const line = [...document.querySelectorAll('[data-line]')].find((each) => each.textContent === text);
        const around = this.contains(line);
        return [around || this.nextElementSibling === line, around || this.previousElementSibling === line];
      }`,
    });
    const [before, after] = result.value as [boolean, boolean];
    edges.before ||= before;
    edges.after ||= after;
  }
  return edges;
}

test.describe('긴 문단의 중간에서 다시 열면 화면의 첫 글자가 든 줄이 초점을 받는다', () => {
  test.beforeEach(({ page }) =>
    page.addInitScript(() => {
      const focused: string[] = [];
      Object.assign(window, { focused });
      document.addEventListener(
        'focusin',
        ({ target }) => {
          const line = target as HTMLElement;
          const outline = getComputedStyle(line).outlineStyle;
          if (line.closest('[data-p]')) focused.push(`${line.textContent} ${outline}`);
        },
        true,
      );
    }),
  );

  for (const view of viewNames) {
    for (const shape of ['long', 'lines']) {
      test(`${view}, ${shape}`, async ({ page }) => {
        const book = mockBook(shape);
        const index = book.segments[1].paragraphs.findIndex(({ t }) => readingLines(t).length > 3);
        const { b, t } = book.segments[1].paragraphs[index];
        const lines = readingLines(t);
        // 셋째 줄의 가운데에서 읽던 책이다.
        const ch = lines[0].length + lines[1].length + 5;
        const at = b + Buffer.byteLength(t.slice(0, ch));
        await open(page, view, `${shape}&library=6&open=3&at=${at}`);
        // 페이지 모드에서는 문단의 중간에서 시작하는 쪽까지 넘긴다.
        for (let i = 0; i < 6 && !(await topLine(page)).inside; i += 1) {
          await press(page, 'PageDown');
        }
        await page.keyboard.press('Control+w');
        await expect(page.locator('[data-seg]')).toHaveCount(0);
        await page.evaluate(
          () => ((window as unknown as { focused: string[] }).focused.length = 0),
        );
        await page.evaluate(() => {
          const detail = { type: 'open_requested', book: 3 };
          dispatchEvent(new CustomEvent('app-event', { detail }));
        });
        await expect(page.locator('[data-seg]').first()).toBeAttached();
        const focused = () =>
          page.evaluate(() => (window as unknown as { focused: string[] }).focused);
        await expect.poll(async () => (await focused()).length).toBe(1);
        await expect
          .poll(() => page.evaluate(() => document.activeElement!.localName))
          .toBe('body');
        const top = await topLine(page);
        expect(top.inside, '문단의 첫 줄이 아니다').toBe(true);
        expect(await focused()).toEqual([`${top.text} none`]);
        expect(await page.locator('[data-line][tabindex]').count()).toBe(0);
        // 파일에서 줄을 바꾼 곳은 언제나 NVDA의 줄이 나뉘는 곳이다.
        expect(await blockEdges(page, top.text)).toEqual({
          before: !top.starts,
          after: !top.text.endsWith('\n'),
        });
        const drawn = await places(page, `[data-seg="${top.seg}"] p`);
        await join(page);
        expect(moved(await places(page, `[data-seg="${top.seg}"] p`), drawn)).toEqual([]);
      });
    }
  }
});

test('문단의 첫 줄에서 다시 열면 그 줄의 끝에서만 NVDA의 줄이 나뉜다', async ({ page }) => {
  const [line, next] = readingLines(mockBook('long').segments[2].paragraphs[0].t);
  expect(next).toBeTruthy();
  await open(page, '쪽', `long&library=6&open=3&at=${mockBook('long').segments[2].start}`);
  await expect.poll(() => blockEdges(page, line)).toEqual({ before: false, after: true });
});

for (const view of viewNames) {
  test(`본문을 새로 그리자마자 고른 글이, 그 줄이 초점을 받아도 그대로다: ${view}`, async ({
    page,
  }) => {
    const { b, t } = mockBook('long').segments[2].paragraphs[0];
    const at = b + Buffer.byteLength(t.slice(0, 1200));
    await open(page, view, `long&library=6&open=3&at=${at}`);
    for (let i = 0; i < 6 && !(await topLine(page)).inside; i += 1) await press(page, 'PageDown');
    const { text } = await topLine(page);
    await page.keyboard.press('Control+w');
    await expect(page.locator('[data-seg]')).toHaveCount(0);
    const [chosen, after] = await page.evaluate(async (text) => {
      const focused = new Promise<void>((done) =>
        document.addEventListener('focusin', ({ target }) => {
          if ((target as Element).matches('[data-line]')) done();
        }),
      );
      const drawn = new Promise<Element>((done) => {
        new MutationObserver((_, observer) => {
          const line = [...document.querySelectorAll('[data-line]')].find(
            (each) => each.textContent === text,
          );
          if (!line) return;
          observer.disconnect();
          done(line);
        }).observe(document.body, { childList: true, subtree: true });
      });
      dispatchEvent(new CustomEvent('app-event', { detail: { type: 'open_requested', book: 3 } }));
      const node = (await drawn).firstChild!;
      getSelection()!.setBaseAndExtent(node, 5, node, 25);
      const chosen = String(getSelection());
      await focused;
      return [chosen, String(getSelection())];
    }, text);
    expect(chosen).toBe(text.slice(5, 25));
    expect(after).toBe(chosen);
  });

  test(`초점이 본문에 없을 때 문단 중간의 첫 줄에 있는 글을 찾아가도 표시가 남는다: ${view}`, async ({
    page,
  }) => {
    // 문단의 중간에서 시작하고 첫 줄에 번호가 보이는 쪽을 먼저 찾는다.
    const { b, t } = mockBook('long').segments[2].paragraphs[0];
    const at = b + Buffer.byteLength(t.slice(0, 1200));
    await open(page, view, `long&at=${at}`);
    const inTopLine = async () => {
      const { text, inside } = await topLine(page);
      const number = (await visible(page)).text.match(/(\d+)번째밤이었다/)?.[1];
      const wanted = `${number}번째 밤이었다`;
      return inside && text.includes(wanted) ? wanted : null;
    };
    let wanted = await inTopLine();
    for (let i = 0; i < 6 && !wanted; i += 1) {
      await press(page, 'PageDown');
      wanted = await inTopLine();
    }
    if (!wanted) throw new Error('맞는 쪽이 없다');

    await open(page, view, 'long');
    await page.evaluate(() => {
      const focused: string[] = [];
      Object.assign(window, { focused });
      document.addEventListener('focusin', ({ target }) => {
        const line = target as HTMLElement;
        if (line.matches('[data-line]')) focused.push(line.textContent);
      });
    });
    await page.keyboard.press('Control+f');
    await page.getByRole('textbox').fill(wanted);
    await page.keyboard.press('Enter');
    await expect(page.getByText('1개를 찾았습니다.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => document.activeElement!.localName)).toBe('body');
    await page.keyboard.press('F3');
    const focused = () => page.evaluate(() => (window as unknown as { focused: string[] }).focused);
    await expect.poll(async () => (await focused()).length).toBe(1);
    expect((await focused())[0]).toContain(wanted);
    const marked = await page.evaluate(() =>
      [...(CSS.highlights.get('found') ?? [])].map((range) => String(range)),
    );
    expect(marked).toEqual([wanted]);
  });
}
