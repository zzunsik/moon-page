// 화면에 보이는 쪽과 저장한 자리가 같은지, 닫거나 끈 뒤 다시 열어 본다(#31).
import type { Page } from '@playwright/test';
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
  const b = await page
    .locator(`[data-seg="${at.seg}"] [data-p="${at.para}"]`)
    .getAttribute('data-b');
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
    await page.setViewportSize({ width: 1700, height: 720 });
    await open(page, 'short');
    await page.keyboard.press('Control+f');
    await page.getByRole('textbox', { name: '찾을 말' }).fill('붉은 실');
    await page.keyboard.press('Enter');
    await expect(page.locator('aside li button').first()).toBeVisible();
    await page.keyboard.press('Escape');
    let moved = 0;
    for (let i = 1; i <= 6; i += 1) {
      await page.keyboard.press('F3');
      await expect(page.locator('.notice')).toContainText(` ${i}번째`);
      await settled(page);
      const at = (await lastSaved(page)) ?? { seg: 0, para: 0, ch: 0 };
      const before = await saves(page);
      await page.setViewportSize({ width: 800, height: 720 });
      await settled(page);
      if (await shows(page, at)) {
        await page.setViewportSize({ width: 1700, height: 720 });
        await settled(page);
        continue;
      }
      moved += 1;
      expect(await saves(page), '창만 줄여서는 저장하지 않는다').toBe(before);
      const seen = await spot(page);
      await leave(page);
      expect(await spot(page)).toBe(seen);
      break;
    }
    expect(moved, '저장한 자리가 화면에 없는 결과가 있다').toBe(1);
  });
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
