// 책을 다시 열거나 장을 옮기면 읽기 프로그램이 보이는 쪽부터 읽게, 그 쪽의 첫 문단이 잠깐 초점을 받는지 본다(#212).
// NVDA의 탐색 모드는 초점을 받은 문단으로 읽는 곳을 옮긴다. 초점은 곧 거두고, 읽기 프로그램을 쓰지 않는
// 사람에게는 아무것도 달라지지 않아야 한다.
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { lastSaved, openBook, press, shows, spot, visible } from './reading';
import { expect, test } from './screens';

const book = mockBook('short');
const starts = book.segments.map(({ start }) => String(start));

interface Watched {
  /** 초점을 받은 문단. `조각:문단`이다. */
  paragraphs: string[];
  /** 문단이 아닌 것이 초점을 받은 차례. */
  others: string[];
  /** 문단이 초점을 갖고 있던 시간(ms). */
  held: number[];
  /** 문단이 초점을 갖고 있는 동안 글이 붙거나 빠진 횟수. */
  shifts: number[];
  /** 초점을 받을 때 화면에 없던 문단. */
  unseen: string[];
  /** 본문에서 초점 테두리가 보인 것. */
  outlines: string[];
  /** 페이지 모드에서 편 쪽. 바뀔 때마다 적는다. 틀이 스크롤된 채면 그 거리도 적는다. */
  spots: string[];
}

/** 화면을 처음 그릴 때부터 초점과 쪽을 지켜본다. 페이지를 열기 전에 부른다. */
const watch = (page: Page) =>
  page.addInitScript(() => {
    const watched: Watched = {
      paragraphs: [],
      others: [],
      held: [],
      shifts: [],
      unseen: [],
      outlines: [],
      spots: [],
    };
    (window as unknown as { watched: Watched }).watched = watched;
    const paragraphOf = (element: Element | null) => element?.closest<HTMLElement>('[data-p]');
    const nameOf = (paragraph: HTMLElement) =>
      `${paragraph.closest<HTMLElement>('[data-seg]')!.dataset.seg}:${paragraph.dataset.p}`;
    const checkOutline = () => {
      const paragraph = paragraphOf(document.activeElement);
      if (!paragraph) return;
      const { outlineStyle, outlineWidth } = getComputedStyle(paragraph);
      if (outlineStyle !== 'none' && outlineWidth !== '0px') {
        watched.outlines.push(`${nameOf(paragraph)} ${outlineStyle} ${outlineWidth}`);
      }
    };
    document.addEventListener(
      'focusin',
      ({ target }) => {
        const paragraph = paragraphOf(target as Element);
        if (!paragraph) {
          watched.others.push((target as Element).localName);
          return;
        }
        watched.paragraphs.push(nameOf(paragraph));
        const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
        const seen = [...paragraph.getClientRects()].some(
          ({ left, right, top, bottom }) =>
            right > view.left && left < view.right && bottom > view.top && top < view.bottom,
        );
        if (!seen) watched.unseen.push(nameOf(paragraph));
        checkOutline();
      },
      true,
    );
    let since = 0;
    document.addEventListener('focusin', () => (since = performance.now()), true);
    document.addEventListener(
      'focusout',
      ({ target }) => {
        if (!paragraphOf(target as Element)) return;
        watched.held.push(performance.now() - since);
        watched.shifts.push(shifts);
        shifts = 0;
      },
      true,
    );
    let shifts = 0;
    new MutationObserver((changes) => {
      const moved = changes.some(({ addedNodes, removedNodes }) =>
        [...addedNodes, ...removedNodes].some((node) => (node as Element).matches?.('[data-seg]')),
      );
      if (moved && paragraphOf(document.activeElement)) shifts += 1;
    }).observe(document, { childList: true, subtree: true });
    const look = () => {
      checkOutline();
      const clip = document.querySelector('.clip:not(.hidden)');
      const article = clip?.querySelector<HTMLElement>('article');
      if (clip && article) {
        const off = Math.round(clip.scrollLeft - parseFloat(article.style.left || '0'));
        const now = `${article.dataset.seg} ${article.style.transform}${off ? ` ${off}px` : ''}`;
        if (watched.spots.at(-1) !== now) watched.spots.push(now);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });

const watched = (page: Page) =>
  page.evaluate(() => (window as unknown as { watched: Watched }).watched);

/** 지금까지 본 것을 지운다. */
const forget = (page: Page) =>
  page.evaluate(() => {
    const { watched } = window as unknown as { watched: Watched };
    for (const list of Object.values(watched) as string[][]) list.length = 0;
  });

/** 초점이 있는 곳. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement!;
    if (active === document.body) return 'body';
    const name = active.getAttribute('aria-label') ?? active.textContent!.trim();
    // 목차에서 지금 읽는 장에 붙는 말은 장을 옮기면 바뀐다.
    const label = name.replace(/\s*읽는 중$/, '');
    return active.localName === 'main' ? 'main' : `${active.localName} ${label}`;
  });

/** 보이는 쪽의 첫 문단. 쪽의 첫 줄이 앞 쪽에서 이어진 것이면 그 문단이다. */
const firstShown = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    const range = document.createRange();
    for (const paragraph of document.querySelectorAll<HTMLElement>(
      '.clip:not(.hidden) [data-p], .scroller [data-p]',
    )) {
      range.selectNodeContents(paragraph);
      const shown = [...range.getClientRects()].some(
        ({ left, right, top, bottom }) =>
          (left + right) / 2 > view.left &&
          (left + right) / 2 < view.right &&
          top >= view.top - 2 &&
          bottom <= view.bottom + 1,
      );
      if (!shown) continue;
      return `${paragraph.closest<HTMLElement>('[data-seg]')!.dataset.seg}:${paragraph.dataset.p}`;
    }
    return '';
  });

/** 저장한 횟수. */
const saves = (page: Page) =>
  page.evaluate(() => (document.documentElement.dataset.reads ?? '').split('["save"').length - 1);

/** 초점이 오가고도 남을 만큼 기다린다. 느린 러너에서는 쪽을 미는 움직임이 더 늦게 끝나기도 한다. */
async function settle(page: Page) {
  await page.waitForTimeout(700);
  await expect
    .poll(() => page.evaluate(() => document.getAnimations().length), '움직임이 끝났다')
    .toBe(0);
}

/** 잠깐 초점을 받게 하느라 붙인 `tabindex`가 남은 요소의 수. */
const leftovers = (page: Page) => page.locator('[data-p][tabindex], body[tabindex]').count();

/** 보이는 쪽의 첫 문단만 한 번 초점을 받고, 테두리 없이 `body`로 돌아갔는지 본다. */
async function pointsAtPage(page: Page) {
  await expect.poll(async () => (await watched(page)).paragraphs.length).toBeGreaterThan(0);
  await settle(page);
  const { paragraphs, held, outlines } = await watched(page);
  expect(paragraphs).toEqual([await firstShown(page)]);
  // 이보다 짧으면 NVDA에 전해지지 않는다.
  expect(held[0], '초점을 갖고 있던 시간').toBeGreaterThan(50);
  expect(outlines, '초점 테두리').toEqual([]);
  expect(await focused(page), '초점이 돌아간 곳').toBe('body');
  expect(await leftovers(page), '남은 tabindex').toBe(0);
}

/** 서재에도 있는 책을 연다. */
const open = (page: Page, shape = 'short', settings: Partial<Settings> = {}) =>
  openBook(page, `${shape}&library=6&open=3&at=0`, settings);

/** 지금 편 조각. 스크롤 모드에서는 화면 맨 위에 걸친 조각이다. */
const chapterShown = async (page: Page) => (await firstShown(page)).split(':')[0];

/** 장을 옮기는 키를 누르고 그 장이 나올 때까지 기다린다. */
async function toChapter(page: Page, key: 'PageDown' | 'PageUp', start: string) {
  await page.keyboard.press(`Control+${key}`);
  await expect.poll(() => chapterShown(page)).toBe(start);
}

/** 둘째 장의 둘째 화면으로 가고, 저장될 때까지 기다린다. */
async function toSecondPage(page: Page) {
  await toChapter(page, 'PageDown', starts[1]);
  const count = await saves(page);
  await page.keyboard.press('PageDown');
  await expect.poll(() => saves(page)).toBeGreaterThan(count);
  await settle(page);
}

const toLibrary = async (page: Page) => {
  await page.keyboard.press('Control+w');
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
};

async function reopen(page: Page, how: '파일로 열기' | '이어 읽기' = '파일로 열기') {
  await toLibrary(page);
  await forget(page);
  if (how === '이어 읽기') {
    const go = page.getByRole('button', { name: '이어 읽기', exact: true });
    await expect(go).toBeFocused();
    await page.keyboard.press('Enter');
  } else {
    await openAgain(page);
  }
  await expect(page.locator('[data-seg]').first()).toBeAttached();
}

/** 서재에서, 탐색기로 연 것처럼 책을 다시 연다. */
async function openAgain(page: Page) {
  await page.evaluate(() =>
    dispatchEvent(new CustomEvent('app-event', { detail: { type: 'open_requested', book: 3 } })),
  );
  await expect(page.locator('[data-seg]').first()).toBeAttached();
}

/** 서재가 빈 채로 앱을 켠 뒤, 탐색기로 연 것처럼 책을 연다. */
async function openEmptyLibrary(page: Page, query: string, mode: 'page' | 'scroll') {
  const settings = encodeURIComponent(JSON.stringify({ 'reader.mode': mode }));
  await page.goto(`/app.html?shape=short&settings=${settings}${query}`);
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
  await openAgain(page);
}

const layouts = [
  { name: '한 단', width: 960, settings: { 'reader.columns': '1' } },
  { name: '두 단', width: 1500, settings: { 'reader.columns': '2', 'typo.size': 28 } },
  { name: '스크롤 모드', width: 960, settings: { 'reader.mode': 'scroll' } },
] as const satisfies { name: string; width: number; settings: Partial<Settings> }[];

test.beforeEach(({ page }) => watch(page));

test.describe('보이는 쪽의 첫 문단이 잠깐 초점을 받는다', () => {
  for (const { name, width, settings } of layouts) {
    for (const how of ['파일로 열기', '이어 읽기'] as const) {
      test(`읽던 책을 다시 열 때: ${name}, ${how}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 720 });
        await open(page, 'short', settings);
        await toSecondPage(page);
        const { text } = await visible(page);
        const [count, saved] = [await saves(page), await lastSaved(page)];

        await reopen(page, how);
        await pointsAtPage(page);
        // 읽던 화면이 그대로 나오고, 새로 저장하지 않는다.
        expect(await saves(page)).toBe(count);
        expect(await lastSaved(page)).toEqual(saved);
        if (name === '스크롤 모드') {
          // 맨 위에 걸쳐 잘린 줄은 다시 열면 빠진다. 온전히 보이던 첫 줄은 그대로 첫 줄이다.
          expect(await firstShown(page)).toBe(`${saved!.seg}:${saved!.para}`);
        } else {
          expect((await visible(page)).text).toBe(text);
          expect((await watched(page)).spots).toHaveLength(1);
        }
      });
    }

    test(`장을 앞뒤로 옮길 때: ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 720 });
      await open(page, 'short', settings);
      await settle(page);
      for (const [key, start] of [
        ['PageDown', starts[1]],
        ['PageDown', starts[2]],
        ['PageUp', starts[1]],
      ] as const) {
        await forget(page);
        await toChapter(page, key, start);
        await pointsAtPage(page);
        expect(await shows(page, (await lastSaved(page))!), '저장한 자리가 화면에 있다').toBe(true);
      }
    });
  }

  for (const mode of ['page', 'scroll'] as const) {
    test(`초점이 본문에 있는 채로 장을 옮길 때: ${mode}`, async ({ page }) => {
      await open(page, 'short', { 'reader.mode': mode });
      await settle(page);
      await page.locator('main').focus();
      await forget(page);
      await toChapter(page, 'PageDown', starts[1]);
      await pointsAtPage(page);
    });
  }

  test('앱을 켜며 읽던 책을 열 때', async ({ page }) => {
    const { b } = book.segments[1].paragraphs[14];
    await openBook(page, `short&at=${b}`);
    await pointsAtPage(page);
    expect(await shows(page, { seg: Number(starts[1]), para: 14, ch: 0 })).toBe(true);
  });

  for (const columns of ['1', '2'] as const) {
    test(`앞 쪽에서 이어지는 긴 문단으로 시작하는 쪽을 다시 열 때: ${columns}단`, async ({
      page,
    }) => {
      const long = mockBook('long');
      await page.setViewportSize({ width: columns === '1' ? 960 : 1500, height: 720 });
      await open(page, 'long', { 'reader.columns': columns, 'typo.size': 28 });
      await toChapter(page, 'PageDown', String(long.segments[1].start));
      await press(page, 'PageDown', 2);
      const at = await spot(page);
      const saved = (await lastSaved(page))!;
      expect(saved.ch, '쪽이 문단의 중간에서 시작한다').toBeGreaterThan(0);
      const { text } = await visible(page);

      await reopen(page);
      await pointsAtPage(page);
      expect((await watched(page)).paragraphs).toEqual([`${saved.seg}:${saved.para}`]);
      // 문단이 시작하는 앞 쪽으로 돌아가지 않는다.
      expect((await watched(page)).spots).toEqual([at]);
      expect((await visible(page)).text).toBe(text);
      expect(await lastSaved(page)).toEqual(saved);
    });
  }
});

test('창의 크기를 바꾼 뒤 다시 열면 읽던 글자가 아니라 보이는 쪽의 첫 문단이 초점을 받는다', async ({
  page,
}) => {
  await open(page, 'short', { 'reader.columns': '1' });
  await toSecondPage(page);
  const saved = (await lastSaved(page))!;
  await toLibrary(page);
  await page.setViewportSize({ width: 1300, height: 900 });
  await forget(page);
  await openAgain(page);
  await pointsAtPage(page);
  expect((await watched(page)).paragraphs, '읽던 문단은 쪽의 중간에 있다').not.toEqual([
    `${saved.seg}:${saved.para}`,
  ]);
  expect(await shows(page, saved)).toBe(true);
  expect(await lastSaved(page)).toEqual(saved);
});

test.describe('줄이 여러 개인 문단(#239)의 중간에서 시작하는 쪽을 다시 열 때', () => {
  for (const { name, width, settings } of layouts) {
    test(name, async ({ page }) => {
      const lines = mockBook('lines');
      await page.setViewportSize({ width, height: 720 });
      await open(page, 'lines', settings);
      await toChapter(page, 'PageDown', String(lines.segments[1].start));
      const inside = async () => {
        const { seg, para, ch } = (await lastSaved(page))!;
        const segment = lines.segments.find(({ start }) => start === seg)!;
        return segment.paragraphs[para].t.slice(0, ch).includes('\n');
      };
      for (let i = 0; i < 12 && !(await inside()); i += 1) {
        const count = await saves(page);
        await page.keyboard.press('PageDown');
        await expect.poll(() => saves(page)).toBeGreaterThan(count);
        await settle(page);
      }
      expect(await inside(), '문단의 둘째 줄 뒤에서 시작한다').toBe(true);
      const saved = (await lastSaved(page))!;
      const count = await saves(page);

      await reopen(page);
      await pointsAtPage(page);
      expect((await watched(page)).paragraphs).toEqual([`${saved.seg}:${saved.para}`]);
      expect(await shows(page, saved)).toBe(true);
      expect(await saves(page)).toBe(count);
      if (name !== '스크롤 모드') expect((await watched(page)).spots).toHaveLength(1);
    });
  }
});

/** 화면의 가운데에 가장 가까운 낱말. */
const word = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    const [midX, midY] = [(view.left + view.right) / 2, (view.top + view.bottom) / 2];
    const found: { text: string; x: number; y: number }[] = [];
    const range = document.createRange();
    for (const paragraph of document.querySelectorAll(
      '.clip:not(.hidden) [data-p], .scroller [data-p]',
    )) {
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        for (const { 0: text, index } of node.data.matchAll(/[가-힣]{2,}/g)) {
          range.setStart(node, index);
          range.setEnd(node, index + text.length);
          const rects = range.getClientRects();
          if (rects.length > 1) continue;
          const [{ left, right, top, bottom }] = rects;
          if (left < view.left || right > view.right) continue;
          if (top < view.top || bottom > view.bottom) continue;
          found.push({ text, x: (left + right) / 2, y: (top + bottom) / 2 });
        }
      }
    }
    const far = ({ x, y }: { x: number; y: number }) => Math.hypot(x - midX, y - midY);
    return found.reduce((a, b) => (far(b) < far(a) ? b : a));
  });

test.describe('초점이 다른 곳에 있으면 빼앗지 않는다', () => {
  // 서랍이 본문을 덮지 않는 너비다.
  test.use({ viewport: { width: 1500, height: 720 } });

  for (const { name, keys } of [
    { name: '목차 서랍', keys: ['Control+t'] },
    { name: '찾기 칸', keys: ['Control+f'] },
    { name: '막대', keys: ['Enter'] },
  ]) {
    test(`장을 옮길 때: ${name}`, async ({ page }) => {
      await open(page);
      await settle(page);
      for (const key of keys) await page.keyboard.press(key);
      await expect.poll(() => focused(page)).not.toBe('body');
      await settle(page);
      const at = await focused(page);
      expect(at).not.toBe('main');
      await forget(page);
      await toChapter(page, 'PageDown', starts[1]);
      await settle(page);
      expect((await watched(page)).paragraphs).toEqual([]);
      expect(await focused(page)).toBe(at);
    });
  }

  test('장을 옮기자마자 찾기 칸을 열어도 초점은 찾기 칸에 남는다', async ({ page }) => {
    await open(page);
    await settle(page);
    // 새 장이 붙은 바로 그 프레임에 연다. 문단에서 초점을 거두는 일보다 먼저다.
    await page.evaluate(async (start) => {
      const send = (key: string, code = key) =>
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            code,
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      send('PageDown');
      while (!document.querySelector(`.clip:not(.hidden) [data-seg="${start}"]`)) {
        await new Promise((done) => setTimeout(done));
      }
      send('f', 'KeyF');
    }, starts[1]);
    const field = page.locator('aside input');
    await expect(field).toBeFocused();
    await settle(page);
    await expect(field).toBeFocused();
  });

  test('책이 열릴 때: 대화 상자', async ({ page }) => {
    await page.goto('/app.html?book=short&open_ms=1000&error=io');
    await expect(page.locator('dialog[open]')).toBeVisible();
    await expect.poll(() => focused(page)).toMatch(/^button /);
    const at = await focused(page);
    await expect(page.locator('[data-seg]').first()).toBeAttached();
    await settle(page);
    expect((await watched(page)).paragraphs).toEqual([]);
    expect(await focused(page)).toBe(at);
  });

  test('책이 처음 열릴 때: 첫 실행 안내', async ({ page }) => {
    await openBook(page, 'short&guide');
    const close = page.getByRole('dialog').getByRole('button');
    await expect(close).toBeFocused();
    await settle(page);
    await expect(close).toBeFocused();
  });

  test('장 색인이 끝나 본문을 다시 그릴 때: 다음 파일 카드', async ({ page }) => {
    await openBook(page, 'short&unsplit&indexing&open=7&works&at=0');
    await page.keyboard.press('Control+End');
    await expect.poll(() => saves(page)).toBeGreaterThan(0);
    await page.keyboard.press('PageDown');
    const go = page.getByRole('button', { name: '이어 읽기', exact: true });
    await expect(go).toBeFocused();
    await settle(page);
    await forget(page);
    const article = await page.locator('[data-seg]').first().elementHandle();
    await page.evaluate(() =>
      dispatchEvent(
        new CustomEvent('book-event', { detail: { type: 'index_ready', toc_kind: 'chapters' } }),
      ),
    );
    await expect
      .poll(() => article!.evaluate((each) => each.isConnected), '본문을 다시 그렸다')
      .toBe(false);
    await settle(page);
    expect((await watched(page)).paragraphs).toEqual([]);
    await expect(go).toBeFocused();
  });
});

test.describe('다시 연 뒤에도 전과 같다', () => {
  for (const mode of ['page', 'scroll'] as const) {
    test(`Tab과 Shift+Tab의 순서: ${mode}`, async ({ page }) => {
      await open(page, 'short', { 'reader.mode': mode });
      await toSecondPage(page);
      await reopen(page);
      await settle(page);
      const at = await visible(page);
      const body = mode === 'scroll' ? ['div 본문'] : [];
      // 막대가 숨어 있으면 스크롤 모드의 본문에만 멈춘다.
      if (mode === 'scroll') {
        await page.keyboard.press('Tab');
        expect(await focusedRegion(page)).toBe(body[0]);
        await toLibrary(page);
        await openAgain(page);
        await settle(page);
      }
      // 막대가 나와 있으면 막대부터다.
      await page.mouse.move(700, 3);
      await expect(page.getByRole('toolbar')).toBeVisible();
      const order: string[] = [];
      for (let i = 0; i <= body.length; i += 1) {
        await page.keyboard.press('Tab');
        order.push(await focusedRegion(page));
      }
      expect(order).toEqual(['button 서재', ...body]);
      if (mode === 'scroll') {
        await page.keyboard.press('Shift+Tab');
        expect(await focusedRegion(page)).toBe('button 서재');
      }
      expect((await visible(page)).text).toBe(at.text);
    });

    test(`마우스로 누르고 고르기: ${mode}`, async ({ page }) => {
      await open(page, 'short', { 'reader.mode': mode });
      await toSecondPage(page);
      const saved = await lastSaved(page);
      await reopen(page);
      await settle(page);
      const { text } = await visible(page);
      await forget(page);
      // 잠깐 초점을 받았던 첫 문단과, 화면 가운데의 낱말.
      const [seg, para] = (await firstShown(page)).split(':');
      const places = [await wordIn(page, seg, para), await word(page)];
      for (const { text: wanted, x, y } of places) {
        await page.mouse.dblclick(x, y);
        expect(await page.evaluate(() => String(getSelection()).trim())).toBe(wanted);
        // 문단이 누르는 것으로 초점을 받지 않는다.
        expect((await watched(page)).paragraphs).toEqual([]);
        expect(await focusedRegion(page)).toBe(mode === 'page' ? 'main' : 'div 본문');
      }
      expect((await visible(page)).text).toBe(text);
      expect(await lastSaved(page)).toEqual(saved);
    });
  }

  test('넘기는 키', async ({ page }) => {
    await open(page);
    await toSecondPage(page);
    const second = await spot(page);
    await reopen(page);
    expect(await spot(page)).toBe(second);
    for (const [next, prev] of [
      ['PageDown', 'PageUp'],
      ['Space', 'Shift+Space'],
      ['ArrowRight', 'ArrowLeft'],
    ]) {
      await page.keyboard.press(next);
      await expect.poll(() => spot(page)).not.toBe(second);
      expect(await shows(page, (await lastSaved(page))!)).toBe(true);
      await page.keyboard.press(prev);
      await expect.poll(() => spot(page)).toBe(second);
    }
    // Enter는 막대를 부른다.
    await page.keyboard.press('Enter');
    await expect.poll(() => focusedRegion(page)).toBe('div 도구 막대');
  });
});

/** 스크롤 모드의 본문은 이름이 길어 글 대신 이름으로 적는다. 단추의 단축키 표시는 뺀다. */
const focusedRegion = async (page: Page) =>
  (await focused(page)).replace(/^(button 서재|div 본문).*$/, '$1');

test.describe('스크롤 모드에서는 앞뒤 글을 다 붙인 뒤에 초점을 준다', () => {
  // 초점을 준 뒤에 위에 글이 붙으면 NVDA가 초점을 받은 문단이 아니라 새로 붙은 장의 제목으로 간다.
  for (const ms of [0, 5, 40, 150]) {
    for (const how of ['파일로 열기', '이어 읽기', '장 옮기기'] as const) {
      test(`${how}, 조각이 ${ms}ms 늦게 옴`, async ({ page }) => {
        await open(page, `short&slow=${ms}`, { 'reader.mode': 'scroll' });
        await toSecondPage(page);
        if (how === '장 옮기기') {
          await page.mouse.click(480, 400);
          await forget(page);
          await toChapter(page, 'PageDown', starts[2]);
        } else {
          await reopen(page, how);
        }
        await pointsAtPage(page);
        expect((await watched(page)).shifts).toEqual([0]);
      });
    }
  }
});

test.describe('초점을 거둔 뒤의 Tab은 초점을 주기 전에 시작하던 자리에서 시작한다', () => {
  // 띠는 본문보다 앞에 있어, 문서의 처음에서 시작하면 띠의 단추가 먼저 초점을 받는다.
  const bands = [
    { band: '띠 없음', query: '', first: null, last: 'body' },
    { band: '업데이트 질문', query: '&ask_update', first: '확인하기', last: '확인하지 않기' },
    { band: '새 버전', query: '&update=9.9.9', first: '내려받기 페이지 열기', last: '닫기' },
    { band: '비정상 종료', query: '&recovered', first: '문제 보고서 복사', last: '닫기' },
  ];
  const button = (name: string) => (name === 'body' ? name : `button ${name}`);

  async function showBar(page: Page) {
    const { x, y } = (await page.getByRole('main').boundingBox())!;
    await page.mouse.move(x + 700, y + 3);
    await expect(page.getByRole('toolbar')).toBeVisible();
  }

  /** 문단이 초점을 받았다가 거두어졌는지 본다. */
  async function released(page: Page) {
    await expect.poll(async () => (await watched(page)).held.length).toBe(1);
    expect(await focused(page)).toBe('body');
    // Tab을 누르기 전에 다른 요소가 초점을 받으면 화면 읽기 프로그램에 전해진다.
    expect((await watched(page)).others, '문단 말고 초점을 받은 것').toEqual(['body']);
    expect(await leftovers(page)).toBe(0);
  }

  // 기대값은 초점을 주지 않던 때(#212 전)의 결과다.
  for (const { band, query, first, last } of bands) {
    for (const mode of ['page', 'scroll'] as const) {
      const reading = mode === 'page' ? 'body' : 'div 본문';
      for (const bar of [false, true]) {
        for (const how of ['파일로 열기', '이어 읽기', '장 옮기기'] as const) {
          for (const { key, to } of [
            { key: 'Tab', to: bar ? 'button 서재' : reading },
            { key: 'Shift+Tab', to: button(last) },
          ]) {
            const name = [band, mode, bar ? '막대 보임' : '막대 숨음', how, key].join(', ');
            test(name, async ({ page }) => {
              await open(page, `short${query}`, { 'reader.mode': mode });
              await settle(page);
              if (how === '장 옮기기') {
                await forget(page);
                await toChapter(page, 'PageDown', starts[1]);
              } else {
                await reopen(page, how);
              }
              await released(page);
              if (bar) await showBar(page);
              await page.keyboard.press(key);
              expect(await focusedRegion(page)).toBe(to);
            });
          }
        }
      }
      if (first === null) continue;
      for (const { key, to } of [
        { key: 'Tab', to: button(first) },
        { key: 'Shift+Tab', to: 'body' },
      ]) {
        test(`${band}, ${mode}, 띠의 글을 누른 뒤 장 옮기기, ${key}`, async ({ page }) => {
          await open(page, `short${query}`, { 'reader.mode': mode });
          await settle(page);
          await page.getByRole('status').getByRole('paragraph').first().click();
          await forget(page);
          await toChapter(page, 'PageDown', starts[1]);
          await released(page);
          await page.keyboard.press(key);
          expect(await focusedRegion(page)).toBe(to);
        });
      }
    }
  }

  // 브라우저에 시작할 자리가 없으면 Tab은 문서의 처음에서, Shift+Tab은 끝에서 시작한다.
  const leaves = [
    { name: '쪽 모드', query: '', mode: 'page', bar: false, tab: 'body', back: 'body' },
    {
      name: '스크롤 모드',
      query: '',
      mode: 'scroll',
      bar: false,
      tab: 'div 본문',
      back: 'div 본문',
    },
    {
      name: '쪽 모드, 막대',
      query: '',
      mode: 'page',
      bar: true,
      tab: 'button 서재',
      back: 'button 서재',
    },
    {
      name: '스크롤 모드, 막대',
      query: '',
      mode: 'scroll',
      bar: true,
      tab: 'button 서재',
      back: 'div 본문',
    },
    {
      name: '쪽 모드, 띠',
      query: '&ask_update',
      mode: 'page',
      bar: false,
      tab: 'button 확인하기',
      back: 'button 확인하지 않기',
    },
    {
      name: '스크롤 모드, 띠',
      query: '&ask_update',
      mode: 'scroll',
      bar: false,
      tab: 'button 확인하기',
      back: 'div 본문',
    },
    {
      name: '쪽 모드, 띠와 막대',
      query: '&ask_update',
      mode: 'page',
      bar: true,
      tab: 'button 확인하기',
      back: 'button 서재',
    },
  ] as const;

  /** 책을 연 채로 앱을 켠다. 아직 아무것도 초점을 받거나 눌리지 않았다. */
  const start = (page: Page, query: string, mode: 'page' | 'scroll') =>
    openBook(page, `short&at=0${query}`, { 'reader.mode': mode });

  for (const { name, query, mode, bar, tab, back } of leaves) {
    for (const [key, to] of [
      ['Tab', tab],
      ['Shift+Tab', back],
    ] as const) {
      for (const first of ['책 파일로 켬', '빈 서재에서 엶', '장 옮기기'] as const) {
        test(`아무것도 누르지 않고 ${first}, ${name}, ${key}`, async ({ page }) => {
          if (first === '빈 서재에서 엶') {
            await openEmptyLibrary(page, query, mode);
          } else {
            await start(page, query, mode);
          }
          await released(page);
          if (first === '장 옮기기') {
            await forget(page);
            await toChapter(page, 'PageDown', starts[1]);
            await released(page);
          }
          if (bar) await showBar(page);
          await page.keyboard.press(key);
          expect(await focusedRegion(page)).toBe(to);
        });
      }
    }
  }

  test.describe('Tab으로 문서 밖에 나갔다가 장을 옮긴 뒤', () => {
    const move = async (page: Page) => {
      expect(await focused(page), '문서 밖으로 나감').toBe('body');
      await forget(page);
      await toChapter(page, 'PageDown', starts[1]);
      await released(page);
    };

    for (const [key, to] of [
      ['Tab', 'button 확인하기'],
      ['Shift+Tab', 'button 서재'],
    ] as const) {
      test(`띠와 막대의 끝을 지남, ${key}`, async ({ page }) => {
        await start(page, '&ask_update', 'page');
        await released(page);
        await showBar(page);
        for (let i = 0; i < 20; i += 1) {
          await page.keyboard.press('Tab');
          if ((await focused(page)) === 'body') break;
        }
        await move(page);
        await showBar(page);
        await page.keyboard.press(key);
        expect(await focusedRegion(page)).toBe(to);
      });
    }

    test('스크롤 모드의 본문을 지남', async ({ page }) => {
      await start(page, '', 'scroll');
      await released(page);
      await page.mouse.click(480, 400);
      await page.keyboard.press('Tab');
      await move(page);
      await showBar(page);
      await page.keyboard.press('Tab');
      expect(await focusedRegion(page)).toBe('button 서재');
    });

    test('옆에 붙은 목차 서랍을 지남', async ({ page }) => {
      await page.setViewportSize({ width: 1500, height: 720 });
      await start(page, '', 'page');
      await released(page);
      await page.keyboard.press('Control+t');
      await expect.poll(() => focused(page)).not.toBe('body');
      for (let i = 0; i < 20 && (await focused(page)) !== 'body'; i += 1) {
        await page.keyboard.press('Tab');
      }
      await forget(page);
      await page.keyboard.press('Escape');
      // 서랍을 닫아도 보이는 첫 문단이 초점을 받는다(#216).
      await released(page);
      await move(page);
      await showBar(page);
      await page.keyboard.press('Tab');
      expect(await focusedRegion(page)).toBe('button 서재');
    });
  });
});

/** 그 문단에서 화면에 있는 첫 낱말. */
const wordIn = (page: Page, seg: string, para: string) =>
  page.evaluate(
    ([seg, para]) => {
      const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
      const range = document.createRange();
      const paragraph = document.querySelector(`[data-seg="${seg}"] [data-p="${para}"]`)!;
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        for (const { 0: text, index } of node.data.matchAll(/[가-힣]{2,}/g)) {
          range.setStart(node, index);
          range.setEnd(node, index + text.length);
          const rects = range.getClientRects();
          const [{ left, right, top, bottom }] = rects;
          if (rects.length > 1 || left < view.left || right > view.right) continue;
          if (top < view.top || bottom > view.bottom) continue;
          return { text, x: (left + right) / 2, y: (top + bottom) / 2 };
        }
      }
      throw new Error('화면에 낱말이 없다');
    },
    [seg, para],
  );

test.describe('문단이 초점을 갖고 있는 동안 독자가 먼저 움직여도 거둔 뒤와 같다', () => {
  /** 다시 열고, 문단이 초점을 받은 때에 시계를 멈춘다. 러너가 느려도 0.1초가 지나지 않는다. */
  async function stopWhileHeld(page: Page) {
    await toLibrary(page);
    // 화면의 시계는 앞서 멈춘 만큼 실제보다 앞서 있다.
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 10_000);
    await openAgain(page);
    const held = () => page.evaluate(() => document.activeElement!.matches('[data-p]'));
    for (let i = 0; i < 100 && !(await held()); i += 1) await page.clock.runFor(10);
    expect(await held(), '문단이 초점을 갖고 있다').toBe(true);
  }

  const outcome = async (page: Page) => ({
    focus: await focused(page),
    // 서재로 나갔으면 본문이 없다.
    text: (await page.locator('.view, .scroller').count()) > 0 && (await visible(page)).text,
    saved: await lastSaved(page),
    selected: await page.evaluate(() => String(getSelection())),
    dialogs: await page.locator('dialog[open]').count(),
    leftovers: await leftovers(page),
  });

  const keys = (...names: string[]) => ({
    name: names.join(' '),
    act: async (page: Page) => {
      for (const name of names) await page.keyboard.press(name);
    },
  });
  const drag = async (page: Page) => {
    await page.mouse.move(300, 200);
    await page.mouse.down();
    await page.mouse.move(500, 300, { steps: 5 });
    await page.mouse.up();
  };
  const pressFirst = async (page: Page) => {
    const [seg, para] = (await firstShown(page)).split(':');
    const { x, y } = await wordIn(page, seg, para);
    await page.mouse.click(x, y);
  };
  const actions = [
    keys('Tab'),
    keys('Shift+Tab'),
    ...['PageDown', 'PageUp', 'Space', 'ArrowDown', 'ArrowRight', 'End'].map((key) => keys(key)),
    ...['Control+PageDown', 'Control+End', 'Control+a', 'Enter', 'Escape'].map((key) => keys(key)),
    ...['Control+f', 'Control+t', 'Control+,', 'Control+w', 'F1'].map((key) => keys(key)),
    keys('F1', 'Escape'),
    keys('Control+f', 'Escape'),
    { name: '누르기', act: (page: Page) => page.mouse.click(480, 300) },
    { name: '초점을 받은 문단 누르기', act: pressFirst },
    { name: '두 번 누르기', act: (page: Page) => page.mouse.dblclick(480, 300) },
    { name: '끌기', act: drag },
    { name: '휠', act: (page: Page) => page.mouse.wheel(0, 100) },
  ];

  for (const mode of ['page', 'scroll'] as const) {
    for (const { name, act } of actions) {
      test(`${name}: ${mode}`, async ({ page }) => {
        await page.clock.install();
        await open(page, 'short', { 'reader.mode': mode });
        await toSecondPage(page);
        await page.mouse.move(480, 300);

        await stopWhileHeld(page);
        await page.clock.resume();
        await settle(page);
        expect(await focused(page)).toBe('body');
        const start = await outcome(page);
        await act(page);
        await settle(page);
        const later = await outcome(page);

        // 같은 자리에서 다시 시작한다.
        await openBook(page, 'short&library=6&open=3&at=0', { 'reader.mode': mode });
        await toSecondPage(page);
        await page.mouse.move(480, 300);
        await stopWhileHeld(page);
        expect((await outcome(page)).text).toBe(start.text);
        await act(page);
        await page.clock.resume();
        await settle(page);
        expect(await outcome(page)).toEqual(later);
      });
    }

    test(`막대가 보일 때 누른 Tab은 막대부터 간다: ${mode}`, async ({ page }) => {
      await page.clock.install();
      await open(page, 'short', { 'reader.mode': mode });
      await toSecondPage(page);
      await stopWhileHeld(page);
      // 마우스를 움직이는 것만으로는 초점을 거두지 않는다.
      await page.mouse.move(700, 3);
      await expect(page.getByRole('toolbar')).toBeVisible();
      expect(await focused(page)).toMatch(/^(p|h2) /);
      await page.keyboard.press('Tab');
      expect(await focusedRegion(page)).toBe('button 서재');
      await page.clock.resume();
      await settle(page);
      expect(await focusedRegion(page)).toBe('button 서재');
      expect(await leftovers(page)).toBe(0);
    });
  }
});

test.describe('이어서 넘겨도 초점과 쪽이 튀지 않는다', () => {
  /** 쪽마다 한 번씩만 지나고, 화면에 없는 문단은 초점을 받지 않는다. */
  async function calm(page: Page) {
    const { spots, unseen, outlines } = await watched(page);
    expect(spots, '지나온 쪽').toEqual([...new Set(spots)]);
    expect(unseen, '화면에 없는데 초점을 받은 문단').toEqual([]);
    expect(outlines).toEqual([]);
    expect(await focused(page)).toBe('body');
    expect(await shows(page, (await lastSaved(page))!), '저장한 자리가 화면에 있다').toBe(true);
    return spots;
  }

  test('장을 두 번 이어 옮길 때', async ({ page }) => {
    await open(page);
    await settle(page);
    await forget(page);
    await page.keyboard.press('Control+PageDown');
    await page.keyboard.press('Control+PageDown');
    await expect.poll(() => chapterShown(page)).toBe(starts[2]);
    await settle(page);
    expect((await calm(page)).at(-1)).toBe(`${starts[2]} translateX(0px)`);
    expect((await watched(page)).paragraphs.at(-1)).toBe(`${starts[2]}:0`);
  });

  for (const animated of [false, true]) {
    test(`장을 옮기거나 다시 연 바로 그 순간부터 쪽을 넘길 때: 애니메이션 ${animated}`, async ({
      page,
    }) => {
      await open(page, 'short', { 'reader.turn_animation': animated });
      await settle(page);
      /** 그 장이 붙자마자, 초점이 있는 곳에서 PgDn을 두 번 누른다. */
      const turnAtOnce = (start: string) =>
        page.evaluate(async (start) => {
          const wanted = `.clip:not(.hidden) [data-seg="${start}"]`;
          while (!document.querySelector(wanted)) await new Promise((done) => setTimeout(done));
          for (let i = 0; i < 2; i += 1) {
            const init = { key: 'PageDown', bubbles: true, cancelable: true };
            document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', init));
            await new Promise((done) => setTimeout(done, 30));
          }
        }, start);
      const first = await spot(page);
      const step = await page.evaluate(() => {
        const article = document.querySelector('.clip:not(.hidden) article')!;
        return (
          document.querySelector('.view')!.clientWidth +
          parseFloat(getComputedStyle(article).columnGap)
        );
      });
      const pageAt = (chapter: number, at: number) =>
        `${starts[chapter]} translateX(${-at * step}px)`;
      expect(first).toBe(pageAt(0, 0));

      await forget(page);
      const turning = turnAtOnce(starts[1]);
      await page.keyboard.press('Control+PageDown');
      await turning;
      await settle(page);
      expect((await calm(page)).at(-1)).toBe(pageAt(1, 2));

      await toLibrary(page);
      await forget(page);
      const again = turnAtOnce(starts[1]);
      await page.evaluate(() =>
        dispatchEvent(
          new CustomEvent('app-event', { detail: { type: 'open_requested', book: 3 } }),
        ),
      );
      await again;
      await settle(page);
      const last = (await calm(page)).at(-1);
      expect([pageAt(1, 4), pageAt(2, 0), pageAt(2, 1)]).toContain(last);
    });
  }

  test('넘김 애니메이션 중에 장을 옮길 때', async ({ page }) => {
    await open(page, 'short', { 'reader.turn_animation': true });
    await settle(page);
    await forget(page);
    await page.evaluate(async () => {
      const send = (ctrlKey: boolean) =>
        document
          .querySelector('main')!
          .dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', ctrlKey, bubbles: true }));
      send(false);
      while (document.getAnimations().length === 0) await new Promise((done) => setTimeout(done));
      send(true);
    });
    await expect.poll(() => chapterShown(page)).toBe(starts[1]);
    await settle(page);
    expect((await calm(page)).at(-1)).toBe(`${starts[1]} translateX(0px)`);
    expect((await watched(page)).paragraphs).toEqual([`${starts[1]}:0`]);
  });
});
