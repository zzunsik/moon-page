// 화면에 보이는 쪽과 저장한 자리가 같은지, 닫거나 끈 뒤 다시 열어 본다(#31).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { change, lastSaved, openBook, press, shows, spot, visible } from './reading';
import { expect, test } from './screens';

/** 서재에도 있는 책을 처음부터 연다. */
const open = (page: Page, query: string, settings: Partial<Settings> = {}) =>
  openBook(page, `${query}&library=6&open=3&at=0`, settings);

const send = (page: Page, name: string, detail?: unknown) =>
  page.evaluate(([name, detail]) => dispatchEvent(new CustomEvent(name as string, { detail })), [
    name,
    detail,
  ] as const);

/** 화면 맨 위의 온전한 줄이 시작하는 글자. 문단의 원본 위치와 문단 안 위치다. */
const firstSeen = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    const range = document.createRange();
    for (const paragraph of document.querySelectorAll<HTMLElement>('[data-p]')) {
      if (paragraph.closest('.clip.hidden:not(.leaving)')) continue;
      if (getComputedStyle(paragraph.closest('.clip') ?? paragraph).visibility === 'hidden')
        continue;
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      let before = 0;
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        for (let i = 0; i < node.length; i += 1) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const [rect] = range.getClientRects();
          if (!rect?.width) continue;
          const middle = (rect.left + rect.right) / 2;
          if (middle < view.left || middle > view.right || rect.top < view.top - 2) continue;
          return `${paragraph.dataset.b} ${before + i}`;
        }
        before += node.length;
      }
    }
    return null;
  });

/** 마지막으로 저장한 자리를 `firstSeen`처럼 적은 것. */
const savedPlace = async (page: Page) => {
  const at = await lastSaved(page);
  if (!at) return null;
  const paragraph = page.locator(`[data-seg="${at.seg}"] [data-p="${at.para}"]`);
  // 저장한 조각이 이미 화면에서 멀어 빠졌을 수도 있다.
  if ((await paragraph.count()) === 0) return `조각 ${at.seg}`;
  const b = await paragraph.getAttribute('data-b');
  return `${b} ${at.ch}`;
};

/** 자리를 저장한 횟수. */
const saves = (page: Page) =>
  page.evaluate(() => (document.documentElement.dataset.reads ?? '').split('["save"').length - 1);

const chapter = async (page: Page) => (await visible(page)).text.slice(0, 3);
const settled = (page: Page) => page.waitForTimeout(450);
const reopen = async (page: Page) => {
  await send(page, 'app-event', { type: 'open_requested', book: 3 });
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await settled(page);
};

/** 책을 떠났다가 다시 연다. 대화 상자가 떠 있으면 먼저 닫는다. */
const exits: Record<string, (page: Page) => Promise<void>> = {
  '서재로 가기': async (page) => {
    await closeDialog(page);
    await page.keyboard.press('Control+w');
    await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
    await reopen(page);
  },
  '다른 파일 열기': async (page) => {
    await send(page, 'app-event', { type: 'open_requested', book: 4 });
    await expect(page.locator('html')).toHaveAttribute('data-reads', /\["open",4\]/);
    await closeDialog(page);
    await reopen(page);
  },
  '앱 끄기': async (page) => {
    await send(page, 'app-event', { type: 'close_requested' });
    await expect(page.locator('html')).toHaveAttribute('data-reads', /close_ready/);
    const byte = await page.evaluate(
      () => JSON.parse(document.documentElement.dataset.shelf!).positions[3] as number,
    );
    const url = new URL(page.url());
    url.searchParams.set('at', String(byte));
    await page.goto(url.href);
    await expect(page.locator('[data-seg]').first()).toBeAttached();
    await page.evaluate(() => document.fonts.ready);
    await settled(page);
  },
};

async function closeDialog(page: Page) {
  await send(page, 'app-event', { type: 'file_drag', over: false });
  if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}

/** 본문을 덮거나 못 쓰게 하는 것. */
const covers: Record<string, (page: Page) => Promise<void>> = {
  '설정 시트': (page) => page.keyboard.press('Control+,'),
  '목차 서랍': (page) => page.keyboard.press('Control+t'),
  '대화 상자': async (page) => {
    await send(page, 'show-error');
    await expect(page.locator('dialog[open]')).toBeVisible();
  },
  '끌어다 놓기 안내': async (page) => {
    await send(page, 'app-event', { type: 'file_drag', over: true });
  },
};

for (const [cover, show] of Object.entries(covers)) {
  for (const [exit, leave] of Object.entries(exits)) {
    test(`조각을 기다리는 중에 본문이 덮여도 넘어간 쪽을 저장한다: ${cover}, ${exit}`, async ({
      page,
    }) => {
      await open(page, 'tiny&slow=150&error=io&later');
      for (let i = 0; i < 4; i += 1) await page.keyboard.press('PageDown');
      await show(page);
      await expect.poll(() => chapter(page)).toBe('제5화');
      await settled(page);
      const seen = await firstSeen(page);
      expect(await savedPlace(page)).toBe(seen);
      await leave(page);
      expect(await firstSeen(page)).toBe(seen);
    });
  }

  test(`스크롤이 멈추기 전에 본문이 덮여도 보던 줄을 저장한다: ${cover}`, async ({ page }) => {
    await open(page, 'short&error=io&later', { 'reader.mode': 'scroll' });
    await page.keyboard.press('PageDown');
    await show(page);
    await settled(page);
    const seen = await firstSeen(page);
    expect(await savedPlace(page)).toBe(seen);
    await exits['서재로 가기'](page);
    expect(await firstSeen(page)).toBe(seen);
  });
}

for (const mode of ['page', 'scroll'] as const) {
  test(`막대가 첫 줄을 가려도 그 줄을 저장하고 북마크를 넣는다: ${mode}`, async ({ page }) => {
    // 글자를 200%로 키우면 막대가 좁은 여백보다 높다.
    await open(page, 'short', { 'reader.mode': mode, 'typo.margin': 'narrow' });
    await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('toolbar')).toBeVisible();
    await page.locator('main').focus();
    await page.keyboard.press('PageDown');
    await settled(page);
    const seen = await firstSeen(page);
    expect(await savedPlace(page)).toBe(seen);
    await page.keyboard.press('Control+b');
    await expect
      .poll(() =>
        page.evaluate(() => {
          const { positions, bookmarks } = JSON.parse(document.documentElement.dataset.shelf!);
          return [bookmarks[3]?.at(-1), positions[3]];
        }),
      )
      .toEqual(Array(2).fill(expect.any(Number)));
    const [mark, at] = await page.evaluate(() => {
      const { positions, bookmarks } = JSON.parse(document.documentElement.dataset.shelf!);
      return [bookmarks[3].at(-1), positions[3]];
    });
    expect(mark).toBe(at);
  });
}

test('넘기자마자 그리기 전에 떠나도 넘어간 쪽이 열린다', async ({ page }) => {
  await open(page, 'tiny');
  await press(page, 'PageDown', 2);
  // 다음 장을 미리 받아 두어 기다리지 않고 넘어간다.
  await expect(page.locator('.clip')).toHaveCount(3);
  await page.evaluate(() => {
    for (const init of [{ key: 'PageDown' }, { key: 'w', code: 'KeyW', ctrlKey: true }]) {
      const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
      document.querySelector('main')!.dispatchEvent(event);
    }
  });
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
  await reopen(page);
  expect(await chapter(page)).toBe('제4화');
});

for (const [exit, leave] of Object.entries(exits)) {
  test(`쪽이 밀리는 중에 떠나도 넘어간 쪽이 열린다: ${exit}`, async ({ page }) => {
    await open(page, 'tiny', { 'reader.turn_animation': true });
    await press(page, 'PageDown', 3);
    expect(await page.evaluate(() => document.getAnimations().length)).toBeGreaterThan(0);
    await leave(page);
    expect(await chapter(page)).toBe('제4화');
  });

  test(`2단에서 고른 결과를 보이던 창을 줄이고 떠나도 보던 쪽이 열린다: ${exit}`, async ({
    page,
  }) => {
    await showFoundOnly(page);
    const seen = await spot(page);
    await leave(page);
    expect(await spot(page)).toBe(seen);
  });
}

/** 2단에서 고른 결과를 보이던 창을 줄여, 고른 결과는 보이고 저장한 자리는 화면 밖에 있게 한다. */
async function showFoundOnly(page: Page) {
  await page.setViewportSize({ width: 1700, height: 720 });
  await open(page, 'short');
  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: '찾을 말' }).fill('붉은 실');
  await page.keyboard.press('Enter');
  await expect(page.locator('aside li button').first()).toBeVisible();
  await page.keyboard.press('Escape');
  for (let i = 1; i <= 6; i += 1) {
    await page.keyboard.press('F3');
    await expect(page.locator('.notice')).toContainText(` ${i}번째`);
    await settled(page);
    const at = (await lastSaved(page)) ?? { seg: 0, para: 0, ch: 0 };
    const before = await saves(page);
    await page.setViewportSize({ width: 800, height: 720 });
    await settled(page);
    expect(await saves(page), '창만 줄여서는 저장하지 않는다').toBe(before);
    if (!(await shows(page, at))) return;
    await page.setViewportSize({ width: 1700, height: 720 });
    await settled(page);
  }
  throw new Error('저장한 자리가 화면에 없는 결과가 없다');
}

test('다음 파일 카드가 나온 채로 서재로 가도 마지막 쪽이 열린다', async ({ page }) => {
  await openBook(page, 'short&library=6&works&open=7&at=0');
  await page.keyboard.press('Control+End');
  await settled(page);
  const seen = await firstSeen(page);
  await page.keyboard.press('PageDown');
  await expect(page.getByRole('button', { name: '이어 읽기' })).toBeVisible();
  await page.keyboard.press('Control+w');
  await send(page, 'app-event', { type: 'open_requested', book: 7 });
  await expect(page.locator('.view')).toBeVisible();
  await settled(page);
  expect(await firstSeen(page)).toBe(seen);
});

for (const [name, setUp, size, act] of [
  [
    '전체 화면으로 창이 커짐',
    {},
    960,
    async (page: Page) => {
      await page.keyboard.press('F11');
      await page.setViewportSize({ width: 1920, height: 1080 });
    },
  ],
  [
    '2단에서 1단',
    { 'reader.columns': '2' },
    1700,
    (page: Page) => change(page, { 'reader.columns': '1' }),
  ],
  [
    '1단에서 2단',
    { 'reader.columns': '1' },
    1700,
    (page: Page) => change(page, { 'reader.columns': '2' }),
  ],
  ['스크롤 모드로', {}, 960, (page: Page) => page.keyboard.press('Control+m')],
] as [string, Partial<Settings>, number, (page: Page) => Promise<void>][]) {
  test(`조각을 기다리는 중에 바뀌어도 보던 자리가 열린다: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: size, height: 720 });
    await open(page, 'short&slow=200', setUp);
    // 첫 장의 끝까지 가서 다음 장을 기다리게 한다.
    for (let i = 0; i < 9; i += 1) await page.keyboard.press('PageDown');
    await act(page);
    await page.waitForTimeout(1500);
    const at = (await lastSaved(page))!;
    expect(await shows(page, at)).toBe(true);
    await exits['서재로 가기'](page);
    expect(await shows(page, at)).toBe(true);
  });
}

for (const [exit, leave] of Object.entries(exits)) {
  test(`스크롤 모드에서 장의 끝으로 가 위쪽 글을 기다리는 중에 떠나도 보던 자리가 열린다: ${exit}`, async ({
    page,
  }) => {
    // 장 하나가 화면보다 길어 끝으로 가면 장의 뒷부분이 보인다.
    await open(page, 'short&slow=1000', { 'reader.mode': 'scroll' });
    await page.keyboard.press('End');
    await settled(page);
    const seen = await firstSeen(page);
    expect(seen).not.toBe('0 0');
    await leave(page);
    // 다음 장이 붙으면 저장한 글자를 맨 위에 둘 수 있게 된다.
    await expect(page.locator('[data-seg]')).not.toHaveCount(1);
    await settled(page);
    expect(await firstSeen(page)).toBe(seen);
  });
}

test('장의 끝으로 간 뒤 모드를 바꿔도 보던 자리에서 이어진다', async ({ page }) => {
  await open(page, 'short');
  await page.keyboard.press('End');
  await settled(page);
  await press(page, 'PageDown', 2);
  const seen = await firstSeen(page);
  await page.keyboard.press('Control+m');
  await settled(page);
  expect(await firstSeen(page)).toBe(seen);
});

const shelf = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(document.documentElement.dataset.shelf!) as {
        positions: Record<number, number>;
        overrides: Record<number, { encoding?: string; unwrap?: boolean }>;
      },
  );
const unwrap = (page: Page) => page.getByRole('switch', { name: '끊긴 줄 이어 붙이기' });

test.describe('인코딩과 줄 잇기', () => {
  test('조각을 기다리는 중에 인코딩 고르기 창을 열어도 넘어간 쪽을 저장한다', async ({ page }) => {
    await open(page, 'tiny&slow=150&detected=EUC-KR');
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('PageDown');
    await page.getByRole('button', { name: '인코딩 바꾸기', exact: true }).click();
    await expect(page.locator('dialog[open]')).toBeVisible();
    const fifth = mockBook('tiny').segments[4].start;
    await expect.poll(() => spot(page)).toContain(`${fifth} `);
    await settled(page);
    const seen = await firstSeen(page);
    expect(await savedPlace(page)).toBe(seen);
    await exits['서재로 가기'](page);
    expect(await firstSeen(page)).toBe(seen);
  });

  /** 두 쪽을 더 넘기고 조각을 기다리는 중에 줄 잇기를 끈다. 다 바꾸기 전에 조각이 와서 넘어간다. */
  async function turnWhileChanging(page: Page) {
    const go = async (to: string) => {
      await expect
        .poll(async () => {
          await send(page, 'segment-go');
          return chapter(page);
        })
        .toBe(to);
    };
    await page.keyboard.press('PageDown');
    await go('제2화');
    for (let i = 0; i < 2; i += 1) await page.keyboard.press('PageDown');
    await page.keyboard.press('Control+,');
    await unwrap(page).click();
    await expect(page.locator('html')).toHaveAttribute('data-calls', /reader_set_unwrap/);
    expect(await chapter(page)).toBe('제2화');
    await go('제4화');
  }

  for (const [exit, leave] of Object.entries(exits)) {
    test(`바꾸지 못하면 그동안 넘어간 쪽을 저장한다: ${exit}`, async ({ page }) => {
      await open(page, 'tiny&hold&change_ms=2000&reader_set_unwrap=io');
      await turnWhileChanging(page);
      await expect(page.getByText('파일을 읽지 못했습니다.')).toBeVisible();
      const seen = await firstSeen(page);
      expect(await savedPlace(page)).toBe(seen);
      await leave(page);
      expect(await firstSeen(page)).toBe(seen);
    });

    test(`바꾸는 동안 넘어간 쪽은 버리고 저장한 자리를 보인다: ${exit}`, async ({ page }) => {
      await open(page, 'tiny&hold&change_ms=2000');
      await turnWhileChanging(page);
      await expect.poll(async () => (await shelf(page)).overrides[3]).toEqual({ unwrap: false });
      await expect.poll(() => chapter(page)).toBe('제2화');
      expect((await shelf(page)).positions[3]).toBe(mockBook('tiny').segments[1].start);
      await leave(page);
      expect(await chapter(page)).toBe('제2화');
    });
  }

  test('2단에서 고른 결과를 보이던 창을 줄이고 줄 잇기를 바꿔도 보던 쪽이 나온다', async ({
    page,
  }) => {
    await showFoundOnly(page);
    const seen = (await firstSeen(page))!;
    await page.keyboard.press('Control+,');
    await unwrap(page).click();
    await expect.poll(async () => (await shelf(page)).overrides[3]).toEqual({ unwrap: false });
    const [b, ch] = seen.split(' ').map(Number);
    const paragraph = mockBook('short')
      .segments.flatMap(({ paragraphs }) => paragraphs)
      .find((each) => each.b === b)!;
    const byte = b + new TextEncoder().encode(paragraph.t.slice(0, ch)).length;
    expect((await shelf(page)).positions[3]).toBe(byte);
  });

  test('배너가 뜨거나 사라져도 2단의 글이 잘리지 않고 저장한 자리가 그대로 보인다', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1700, height: 720 });
    await open(page, 'short&detected=EUC-KR');
    await press(page, 'PageDown', 2);
    const at = (await lastSaved(page))!;
    const heights: number[] = [];
    const look = async (message: string) => {
      const { cut, columns } = await visible(page);
      expect({ cut, columns }, message).toEqual({ cut: '', columns: 2 });
      expect(await shows(page, at), message).toBe(true);
      const view = (await page.locator('.view').boundingBox())!;
      // 아래 여백은 배너가 있어도 같다(DESIGN.md 7.1절).
      expect(Math.abs(720 - 76 - view.y - view.height), message).toBeLessThanOrEqual(1);
      heights.push(view.height);
    };
    await look('배너가 있을 때');
    await page.getByRole('status').getByRole('button', { name: '닫기' }).click();
    await expect(page.getByText('글자가 깨져 보이나요?')).toBeHidden();
    await settled(page);
    await look('배너를 닫은 뒤');
    expect(heights[1]).toBeGreaterThan(heights[0]);
    expect(await lastSaved(page)).toEqual(at);
  });
});

/**
 * 화면에 있는 첫 글자. 그려진 글자가 없는 화면이면 맨 위의 문단이다. `firstSeen`처럼 적는다.
 * 앱처럼 이분 탐색하지 않고 처음부터 모두 본다.
 */
const firstOnScreen = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    const onScreen = ({ left, right, top, bottom }: DOMRect) => {
      const middle = (left + right) / 2;
      return (
        middle > view.left &&
        middle < view.right &&
        top >= view.top - 2 &&
        top < view.bottom &&
        bottom > view.top
      );
    };
    const range = document.createRange();
    let blank: string | null = null;
    for (const paragraph of document.querySelectorAll<HTMLElement>('[data-p]')) {
      if (paragraph.closest('.clip.hidden:not(.leaving)')) continue;
      if (getComputedStyle(paragraph.closest('.clip') ?? paragraph).visibility === 'hidden')
        continue;
      const { b } = paragraph.dataset;
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      let before = 0;
      let drawn = false;
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        for (let i = 0; i < node.length; i += 1) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const [rect] = range.getClientRects();
          if (!rect?.width) continue;
          drawn = true;
          if (onScreen(rect)) return `${b} ${before + i}`;
        }
        before += node.length;
      }
      if (!drawn && onScreen(paragraph.getClientRects()[0])) blank ??= `${b} 0`;
    }
    return blank;
  });

const views: ['1단' | '2단' | '스크롤', number, Partial<Settings>][] = [
  ['1단', 960, { 'reader.columns': '1' }],
  ['2단', 1700, { 'reader.columns': '2' }],
  ['스크롤', 960, { 'reader.mode': 'scroll' }],
];

for (const [name, width, settings] of views) {
  test.describe(`그려지지 않는 문단이 섞인 책: ${name}`, () => {
    test.use({ viewport: { width, height: 720 } });

    // 셋째는 넘기는 횟수다. 책의 끝을 넘지 않게 정한다.
    for (const [where, book, turns] of [
      ['문단 사이', 'short.mixed', { '1단': 8, '2단': 8, 스크롤: 8 }],
      ['높이가 없는 문단', 'short.space', { '1단': 5, '2단': 5, 스크롤: 5 }],
      ['조각의 처음과 끝', 'parts.edges', { '1단': 9, '2단': 9, 스크롤: 9 }],
      ['장 제목 뒤와 장의 끝', 'short.edges', { '1단': 6, '2단': 6, 스크롤: 6 }],
      ['조각 전체', 'short.whole', { '1단': 9, '2단': 4, 스크롤: 8 }],
      ['여러 쪽에 걸친 문단 사이', 'long.mixed', { '1단': 8, '2단': 6, 스크롤: 8 }],
    ] as const) {
      test(`넘길 때마다 화면의 첫 글자를 저장하고 다시 열면 그대로다: ${where}`, async ({
        page,
      }) => {
        test.setTimeout(90_000);
        await open(page, book, settings);
        for (let i = 1; i <= turns[name]; i += 1) {
          const before = await firstOnScreen(page);
          await page.keyboard.press('PageDown');
          await expect.poll(() => firstOnScreen(page), `${i}번째`).not.toBe(before);
          await settled(page);
          const seen = await firstOnScreen(page);
          expect(await savedPlace(page), `${i}번째에 저장한 자리`).toBe(seen);
          await exits['서재로 가기'](page);
          expect(await firstOnScreen(page), `${i}번째에 다시 연 자리`).toBe(seen);
        }
      });
    }

    for (const book of ['short.mixed', 'parts.edges']) {
      test(`북마크를 화면의 첫 글자에 넣고, 창 너비를 바꿔도 읽던 자리가 남는다: ${book}`, async ({
        page,
      }) => {
        await open(page, book, settings);
        for (let i = 0; i < 2; i += 1) {
          await page.keyboard.press('PageDown');
          await settled(page);
        }
        const seen = await firstOnScreen(page);
        await page.keyboard.press('Control+b');
        await expect(
          page.getByRole('toolbar').getByRole('button', { name: '북마크', exact: true }),
        ).toHaveAttribute('aria-pressed', 'true');
        const [b, ch] = seen!.split(' ').map(Number);
        const { t } = mockBook(book)
          .segments.flatMap(({ paragraphs }) => paragraphs)
          .find((each) => each.b === b)!;
        const byte = b + new TextEncoder().encode(t.slice(0, ch)).length;
        const kept = await page.evaluate(() => {
          const { positions, bookmarks } = JSON.parse(document.documentElement.dataset.shelf!);
          return { position: positions[3], bookmarks: bookmarks[3] };
        });
        expect(kept).toEqual({ position: byte, bookmarks: [byte] });

        await page.setViewportSize({ width: width - 1, height: 720 });
        await settled(page);
        expect(await firstOnScreen(page), '1px 줄임').toBe(seen);
        await page.setViewportSize({ width: 800, height: 720 });
        await settled(page);
        await page.setViewportSize({ width, height: 720 });
        await settled(page);
        expect(await firstOnScreen(page), '줄였다가 되돌림').toBe(seen);
      });
    }
  });
}
