// 책 안 검색(#40): 결과 목록, 다음·이전, 강조, 원래 자리로, 취소, 한글 조합.
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import { focusReturned } from './reading';
import { answer, expect, test } from './screens';

// 서랍이 본문을 덮지 않고 비키는 너비다.
test.use({ viewport: { width: 1200, height: 640 } });

async function openBook(page: Page, query: string, mode: 'page' | 'scroll' = 'page') {
  const saved = encodeURIComponent(JSON.stringify({ 'reader.mode': mode }));
  await page.goto(`/app.html?book=${query}&settings=${saved}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}
const field = (page: Page) => page.getByRole('textbox', { name: '찾을 말' });
const rows = (page: Page) => page.locator('aside li button');
const picked = (page: Page) => page.locator('aside li button[aria-current]');
const mark = (page: Page) =>
  page.getByRole('toolbar').getByRole('button', { name: '북마크', exact: true });
const back = (page: Page) => page.getByRole('button', { name: '원래 자리로' });
async function find(page: Page, query: string) {
  await page.keyboard.press('Control+f');
  await field(page).fill(query);
  await page.keyboard.press('Enter');
}
const send = (page: Page, name: string, detail?: unknown) =>
  page.evaluate(([name, detail]) => dispatchEvent(new CustomEvent(name as string, { detail })), [
    name,
    detail,
  ] as const);
const savedByte = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.shelf!).positions[1] as number);
const marks = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.shelf!).bookmarks[1] as number[]);
const calls = (page: Page, name: string) =>
  page.evaluate(
    (name) =>
      (JSON.parse(document.documentElement.dataset.calls ?? '[]') as [string, unknown][]).filter(
        ([call]) => call === name,
      ),
    name,
  );

/** 강조한 글과, 그 글이 본문 칸 안에 다 보이는지. */
const highlighted = (page: Page, inside = '.view, .scroller') =>
  page.evaluate((selector) => {
    const ranges = [...(CSS.highlights.get('found') ?? [])] as Range[];
    const box = document.querySelector(selector)!.getBoundingClientRect();
    return ranges.map((range) => {
      const { left, right, top, bottom, width } = range.getBoundingClientRect();
      const inside =
        left >= box.left && right <= box.right && top >= box.top && bottom <= box.bottom;
      return [
        range.toString(),
        range.startContainer.parentElement?.checkVisibility({ visibilityProperty: true }) &&
          width > 0 &&
          inside,
      ];
    });
  }, inside);

const nextFrame = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );

/** 화면에 펼친 쪽이나 스크롤한 자리. */
const topOf = (page: Page) =>
  page.evaluate(() => {
    const scroller = document.querySelector('.scroller');
    const article = document.querySelector<HTMLElement>('.clip:not(.hidden) article');
    return scroller ? scroller.scrollTop : `${article!.dataset.seg} ${article!.style.transform}`;
  });

const short = mockBook('short');
const lamps = [...short.find('붉은 실')];

for (const mode of ['page', 'scroll'] as const) {
  test(`결과를 골라 옮기면 찾은 글이 강조되고 한 번에 돌아온다: ${mode}`, async ({ page }) => {
    await openBook(page, 'short&at=5000', mode);
    const start = await savedByte(page);
    await find(page, '붉은 실');
    await expect(page.getByText(`${lamps.length}개를 찾았습니다.`)).toBeVisible();
    await expect(rows(page).first()).toContainText('제1화 1번째 정류장');
    await expect(rows(page).first().locator('strong')).toHaveText('붉은 실');

    // 다음·이전을 여러 번 눌러도 돌아갈 자리는 하나다.
    await page.keyboard.press('Shift+F3');
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('Shift+F3');
    for (let i = 0; i < 2; i += 1) await page.keyboard.press('F3');
    const last = lamps.filter(({ byte }) => byte <= start).length - 1;
    await expect(picked(page)).toHaveCount(1);
    await expect(picked(page).locator('xpath=..')).toHaveAttribute(
      'aria-posinset',
      String(last - 4 + 2 + 1),
    );
    await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);

    await back(page).click();
    await expect.poll(() => savedByte(page)).toBe(start);
    await expect(back(page)).toHaveCount(0);
  });
}

/** 새 말로 찾거나 칸을 비운다. */
const clears = {
  '새로 찾기': async (page: Page) => {
    await field(page).fill('없는 말');
    await page.keyboard.press('Enter');
    await expect(page.getByText('찾은 곳이 없습니다.')).toBeVisible();
  },
  '칸 비우기': async (page: Page) => {
    await field(page).fill('');
    await expect(rows(page)).toHaveCount(0);
  },
};

for (const mode of ['page', 'scroll'] as const) {
  for (const [name, clear] of Object.entries(clears)) {
    test(`앞에서 찾은 글의 강조를 지운다: ${name}, ${mode}`, async ({ page }) => {
      await openBook(page, 'short', mode);
      await find(page, '붉은 실');
      await expect(rows(page).first()).toBeVisible();
      await page.keyboard.press('F3');
      await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);
      await clear(page);
      await expect.poll(() => highlighted(page)).toEqual([]);
    });

    test(`결과로 옮기는 중이면 그만둔다: ${name}, ${mode}`, async ({ page }) => {
      await openBook(page, 'short&save_ms=go', mode);
      await find(page, '붉은 실');
      await expect(rows(page).first()).toBeVisible();
      // 화면에 없는 결과라 위치를 저장한 뒤에 옮긴다. 저장이 늦은 동안 지운다.
      await page.keyboard.press('PageDown');
      await page.locator('main').focus();
      await page.keyboard.press('PageDown');
      const seen = await topOf(page);
      // 스크롤은 다음 프레임에 알려진다. 그 전에 옮기면 저장할 것이 없어 바로 옮겨진다.
      await nextFrame(page);
      await page.keyboard.press('Shift+F3');
      await expect(picked(page)).toHaveCount(1);
      await clear(page);
      await answer(page, 'save_ms');
      await page.waitForTimeout(1000);
      expect(await highlighted(page)).toEqual([]);
      // 글꼴이 늦게 오면 스크롤을 줄에 다시 맞춘다. 결과로 옮겼으면 몇 화면이 달라진다.
      if (typeof seen === 'number') {
        expect(Math.abs(Number(await topOf(page)) - seen)).toBeLessThan(60);
      } else expect(await topOf(page)).toBe(seen);
      await expect(back(page)).toHaveCount(0);

      // 그만둔 뒤에도 다시 찾아 옮길 수 있다.
      await find(page, '붉은 실');
      await expect(rows(page).first()).toBeVisible();
      await page.keyboard.press('Shift+F3');
      await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);
    });
  }
}

test('모든 결과를 차례로 지나며 강조가 목록과 맞는다', async ({ page }) => {
  await openBook(page, 'short');
  await find(page, '붉은 실');
  for (const [i] of lamps.entries()) {
    await page.keyboard.press('F3');
    await expect(picked(page).locator('xpath=..')).toHaveAttribute('aria-posinset', String(i + 1));
    await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);
  }
  await page.keyboard.press('F3');
  await expect(picked(page).locator('xpath=..')).toHaveAttribute(
    'aria-posinset',
    String(lamps.length),
  );
});

for (const mode of ['page', 'scroll'] as const) {
  test.describe(`북마크와 섞어 쓰기: ${mode}`, () => {
    const far = short.segments[2].paragraphs[3].b;

    test('검색 결과로 옮긴 자리에 북마크를 넣고 지워도 강조와 돌아갈 자리는 그대로다', async ({
      page,
    }) => {
      await openBook(page, `short&at=5000&marks=${far}`, mode);
      const start = await savedByte(page);
      await find(page, '붉은 실');
      await expect(rows(page).first()).toBeVisible();
      // 가장 가까운 결과는 이미 보일 수 있어 화면이 바뀔 때까지 앞으로 간다.
      for (let i = 0; i < 4; i += 1) await page.keyboard.press('Shift+F3');
      await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);
      await expect.poll(() => savedByte(page)).not.toBe(start);
      const here = await savedByte(page);
      expect(lamps.map(({ byte }) => byte)).toContain(here);

      await page.keyboard.press('Control+b');
      await expect(mark(page)).toHaveAttribute('aria-pressed', 'true');
      // 찾은 글이 아니라 그 화면의 맨 위 글자에 들어간다.
      const [added, ...others] = (await marks(page)).filter((byte) => byte !== far);
      expect(others).toEqual([]);
      expect(added).toBeLessThanOrEqual(here);
      expect(await highlighted(page)).toEqual([['붉은 실', true]]);
      await page.keyboard.press('Control+b');
      await expect(mark(page)).toHaveAttribute('aria-pressed', 'false');
      expect(await marks(page)).toEqual([far]);
      expect(await highlighted(page)).toEqual([['붉은 실', true]]);

      await back(page).click();
      await expect.poll(() => savedByte(page)).toBe(start);
      await expect(back(page)).toHaveCount(0);
    });

    test('북마크로 옮긴 뒤에도 다음 결과를 강조하고, 떠난 차례의 거꾸로 돌아온다', async ({
      page,
    }) => {
      // 가장 가까운 결과가 처음부터 보이지는 않는 높이다.
      await page.setViewportSize({ width: 1200, height: 520 });
      await openBook(page, `short&at=5000&marks=${far}`, mode);
      const seen = [await savedByte(page)];
      const moved = async () => {
        await expect.poll(() => savedByte(page)).not.toBe(seen.at(-1));
        seen.push(await savedByte(page));
      };
      const pickMark = async () => {
        const go = page.locator('aside .go');
        // 북마크 탭이 열려 있을 때 누르면 닫힌다.
        if ((await go.count()) === 0) await page.keyboard.press('Control+Shift+b');
        await go.click();
        await expect.poll(() => savedByte(page)).toBe(far);
      };

      await find(page, '붉은 실');
      await expect(rows(page).first()).toBeVisible();
      await page.keyboard.press('Shift+F3');
      await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);
      await moved();
      await pickMark();
      await moved();
      // 고른 결과의 다음부터 이어 간다. 여러 번 옮겨도 이번에 떠난 자리 하나만 쌓는다.
      await page.keyboard.press('Shift+F3');
      await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);
      await page.keyboard.press('Shift+F3');
      await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);
      await moved();
      await pickMark();

      for (const byte of [...seen].reverse()) {
        await page.keyboard.press('Alt+ArrowLeft');
        await expect.poll(() => savedByte(page)).toBe(byte);
      }
      await expect(back(page)).toHaveCount(0);
    });
  });
}

test('돌아온 뒤 다시 옮기면 새로 떠난 자리로 돌아온다', async ({ page }) => {
  await openBook(page, 'short');
  await find(page, '붉은 실');
  await expect(rows(page).first()).toBeVisible();
  await page.keyboard.press('Shift+F3');
  await expect(back(page)).toBeVisible();
  await back(page).click();
  await expect.poll(() => savedByte(page)).toBe(0);
  await page.keyboard.press('F3');
  await page.keyboard.press('Shift+F3');
  await expect(back(page)).toHaveCount(1);
  await back(page).click();
  await expect(back(page)).toHaveCount(0);
});

test('서랍을 닫아도 F3으로 옮기고, 찾은 것이 없으면 검색 탭을 연다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('F3');
  await expect(field(page)).toBeFocused();
  await find(page, '붉은 실');
  await expect(rows(page).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
  await page.keyboard.press('F3');
  await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);
  await expect(page.locator('.notice')).toHaveText(`결과 ${lamps.length}개 가운데 1번째`);

  // 다시 열면 검색어와 결과가 남아 있고 고른 줄이 보인다.
  await page.keyboard.press('Control+f');
  await expect(field(page)).toHaveValue('붉은 실');
  await expect(picked(page)).toBeInViewport();
});

test('목차 탭이 열려 있거나 탭에 초점이 있어도 Ctrl+F는 검색 칸으로 간다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('Control+t');
  await page.getByRole('tab', { name: '목차' }).focus();
  await page.keyboard.press('Control+f');
  await expect(field(page)).toBeFocused();
  // 화살표로 탭을 고르는 중에는 초점을 빼앗지 않는다.
  await page.getByRole('tab', { name: '검색' }).focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: '검색' })).toBeFocused();
});

test('색인이 끝나기 전에는 장 이름만 준비 중이고, 끝나면 저절로 채운다', async ({ page }) => {
  await openBook(page, 'short&indexing');
  await find(page, '붉은 실');
  await expect(rows(page).first()).toContainText('준비 중');
  await page.keyboard.press('F3');
  await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);
  await send(page, 'book-event', { type: 'index_ready', chapters: 3 });
  await expect(rows(page).first()).toContainText('제1화 1번째 정류장');
});

test.describe('검색하는 동안', () => {
  test('쪽을 넘기고, 취소하면 찾은 것은 남는다', async ({ page }) => {
    await openBook(page, 'full&search_waits=3');
    await find(page, '밤');
    await expect(page.getByText('찾는 중… 100개')).toBeVisible();
    await rows(page).first().focus();
    await page.mouse.click(900, 360);
    await page.keyboard.press('PageDown');
    await expect.poll(() => savedByte(page)).toBeGreaterThan(0);

    await page.getByRole('button', { name: '취소' }).click();
    await expect(
      page.getByText('끝까지 찾지 않았습니다. 지금까지 100개를 찾았습니다.'),
    ).toBeVisible();
    await expect
      .poll(() => calls(page, 'search_cancel'))
      .toEqual([['search_cancel', { search: 1 }]]);
    await send(page, 'search-go');
    await expect(rows(page).first()).toHaveAttribute('tabindex', '0');
    await expect(page.locator('aside li').first()).toHaveAttribute('aria-setsize', '100');
  });

  test('새로 찾으면 앞의 결과가 섞이지 않는다', async ({ page }) => {
    await openBook(page, 'full&search_waits=2');
    await find(page, '밤');
    await expect(page.getByText('찾는 중… 50개')).toBeVisible();
    await field(page).fill('붉은');
    await page.keyboard.press('Enter');
    await expect(page.getByText('찾는 중… 50개')).toBeVisible();
    await send(page, 'search-go');
    await expect(page.getByText('찾는 중… 100개')).toBeVisible();
    const words = new Set(await rows(page).locator('strong').allInnerTexts());
    expect([...words]).toEqual(['붉은']);
    expect(await calls(page, 'search_cancel')).toEqual([['search_cancel', { search: 1 }]]);
  });

  test('책을 닫고 다시 열면 앞의 검색어, 결과, 강조가 없다', async ({ page }) => {
    // 서재에서 다시 여는 책도 같은 모양이다.
    await openBook(page, 'full&library=2&search_waits=2');
    await find(page, '밤');
    await expect(page.getByText('찾는 중… 50개')).toBeVisible();
    await page.keyboard.press('F3');
    await expect.poll(() => highlighted(page)).toEqual([['밤', true]]);
    await page.keyboard.press('Control+w');
    await expect(page.locator('[data-seg]')).toHaveCount(0);
    await expect.poll(() => calls(page, 'search_cancel')).toHaveLength(1);
    expect(await highlighted(page, 'body')).toEqual([]);

    await page.getByRole('button', { name: '이어 읽기', exact: true }).click();
    await expect(page.locator('[data-seg]').first()).toBeAttached();
    await page.keyboard.press('Control+f');
    await send(page, 'search-go');
    await expect(field(page)).toHaveValue('');
    await page.waitForTimeout(100);
    await expect(rows(page)).toHaveCount(0);
    expect(await highlighted(page)).toEqual([]);
  });

  test('앞의 요청이 늦게 도착해도 나중에 누른 검색이 남는다', async ({ page }) => {
    await openBook(page, 'short&search_late&search_waits=1');
    await find(page, '밤');
    await expect(page.getByText('찾는 중… 0개')).toBeVisible();
    await field(page).fill('붉은 실');
    await page.keyboard.press('Enter');
    await expect.poll(() => calls(page, 'search_start')).toHaveLength(2);
    // 둘째가 도는 동안 첫째가 도착한다.
    await send(page, 'search-arrive');
    await expect.poll(() => calls(page, 'search_cancel')).toHaveLength(1);
    await send(page, 'search-go');
    await expect(page.getByText(`${lamps.length}개를 찾았습니다.`)).toBeVisible();
  });

  test('파일이 바뀌면 까닭을 알리고 찾은 것은 남는다', async ({ page }) => {
    await openBook(page, 'full&search_waits=2');
    await find(page, '밤');
    await expect(page.getByText('찾는 중… 50개')).toBeVisible();
    await send(page, 'replace-file');
    await send(page, 'search-go');
    await expect(
      page.getByRole('dialog', { name: '읽는 동안 파일이 바뀌었습니다.' }),
    ).toBeVisible();
    await expect(page.locator('aside li').first()).toHaveAttribute('aria-setsize', '50');
  });
});

test('만 개가 넘으면 보이는 줄만 그리고, 화살표와 End로 끝까지 간다', async ({ page }) => {
  await openBook(page, 'full');
  await find(page, '이');
  await expect(page.getByText('10,000개를 찾았습니다.')).toBeVisible();
  await expect(page.getByText('결과가 너무 많습니다.')).toBeVisible();
  expect(await rows(page).count()).toBeLessThan(40);

  await page.keyboard.press('ArrowDown');
  await expect(rows(page).first()).toBeFocused();
  await page.keyboard.press('End');
  const focused = page.locator('aside li:has(button:focus)');
  await expect(focused).toHaveAttribute('aria-posinset', '10000');
  await expect(focused).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowUp');
  await expect(focused).toHaveAttribute('aria-posinset', '9999');
  expect(await rows(page).count()).toBeLessThan(40);
  await page.keyboard.press('Enter');
  await expect(picked(page).locator('xpath=..')).toHaveAttribute('aria-posinset', '9999');
  await expect.poll(() => highlighted(page)).toEqual([['이', true]]);
});

test('받지 않는 검색어는 칸 아래에 알리고, 고치면 사라진다', async ({ page }) => {
  await openBook(page, 'short');
  await find(page, '   ');
  await expect(field(page)).toHaveAccessibleDescription('찾을 말을 입력하세요.');
  await expect(field(page)).toBeFocused();
  // 이모지는 하나가 한 자다.
  await field(page).fill('🌙'.repeat(1_000));
  await page.keyboard.press('Enter');
  await expect(page.getByText('찾은 곳이 없습니다.')).toBeVisible();
  await field(page).fill('🌙'.repeat(1_001));
  await page.keyboard.press('Enter');
  await expect(field(page)).toHaveAccessibleDescription('검색어는 1,000자까지 쓸 수 있습니다.');
  await field(page).fill('붉은');
  await expect(field(page)).toHaveAccessibleDescription('');
});

test('한글을 조합하는 중의 Enter로는 찾지 않는다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('Control+f');
  await field(page).fill('붉은');
  // 실제 키라야 폼의 암묵적 제출까지 일어난다. 조합 중이라는 표시만 바꾼다.
  await page.evaluate(() => {
    Object.defineProperty(KeyboardEvent.prototype, 'isComposing', {
      configurable: true,
      get: () => true,
    });
  });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  expect(await calls(page, 'search_start')).toEqual([]);
  await page.evaluate(() => {
    Object.defineProperty(KeyboardEvent.prototype, 'isComposing', {
      configurable: true,
      get: () => false,
    });
  });
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page, 'search_start')).toEqual([['search_start', '붉은']]);
});

test('작은 창에서 결과를 고르면 서랍이 닫히고 본문을 바로 넘길 수 있다', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await openBook(page, 'short');
  await find(page, '붉은 실');
  await rows(page).nth(3).click();
  await expect(field(page)).toHaveCount(0);
  await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);
  const at = await savedByte(page);
  await page.keyboard.press('PageDown');
  await expect.poll(() => savedByte(page)).toBeGreaterThan(at);
});

for (const mode of ['page', 'scroll'] as const) {
  test.describe(`다음 파일 카드가 나와 있을 때: ${mode}`, () => {
    const card = (page: Page) => page.getByRole('region', { name: '다음 파일 이어 읽기' });
    const last = short.segments.at(-1)!.paragraphs.at(-1)!;
    const savedIn = (page: Page, book: number) =>
      page.evaluate(
        (book) => JSON.parse(document.documentElement.dataset.shelf!).positions[book] as number,
        book,
      );

    /** 작품의 첫 책을 끝까지 읽어 카드를 띄운다. */
    async function openCard(page: Page, query = '') {
      await openBook(page, `short&open=7&works&at=${last.b}${query}`, mode);
      if (mode === 'page') await page.keyboard.press('PageDown');
      await expect(card(page)).toBeVisible();
    }

    test('마지막 쪽에 있는 결과를 골라도 본문이 보이고 강조된다', async ({ page }) => {
      await openCard(page);
      const word = last.t.slice(-8);
      await find(page, word);
      await expect(rows(page).last()).toBeVisible();
      await expect(card(page)).toBeVisible();
      await page.keyboard.press('Shift+F3');
      await expect.poll(() => highlighted(page)).toEqual([[word, true]]);
      await expect(page.locator('[data-seg]:visible').first()).toBeVisible();
      if (mode === 'page') await expect(card(page)).toHaveCount(0);
      await expect(back(page)).toHaveCount(0);
    });

    test('앞쪽 결과로 옮기면 카드가 닫히고, 원래 자리로 책의 끝에 돌아온다', async ({ page }) => {
      await openCard(page);
      const end = await savedIn(page, 7);
      await find(page, '붉은 실');
      await rows(page).first().click();
      await expect.poll(() => savedIn(page, 7)).toBe(lamps[0].byte);
      await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);
      if (mode === 'page') await expect(card(page)).toHaveCount(0);
      await focusReturned(page);
      await page.keyboard.press('Alt+ArrowLeft');
      await expect.poll(() => savedIn(page, 7)).toBe(end);
    });

    test('다음 파일로 넘어가면 앞 책의 검색어, 결과, 강조가 없다', async ({ page }) => {
      await openCard(page, '&search_waits=1');
      await find(page, '붉은 실');
      await send(page, 'search-go');
      await page.keyboard.press('Shift+F3');
      await expect.poll(() => highlighted(page)).toHaveLength(1);
      // 앞 책의 검색이 도는 채로 넘어간다.
      await field(page).fill('밤');
      await page.keyboard.press('Enter');
      await expect(page.getByText('찾는 중… 0개')).toBeVisible();
      await page.keyboard.press('Control+End');
      if (mode === 'page') {
        await page.locator('main').focus();
        await page.keyboard.press('PageDown');
      }
      await card(page).getByRole('button', { name: '이어 읽기' }).click();

      await expect.poll(async () => (await calls(page, 'reader_open')).length).toBe(2);
      await expect(page.locator('[data-seg]').first()).toBeAttached();
      await send(page, 'search-go');
      await expect(field(page)).toHaveCount(0);
      expect(await highlighted(page)).toEqual([]);
      await page.keyboard.press('F3');
      await expect(field(page)).toHaveValue('');
      await expect(rows(page)).toHaveCount(0);
      await expect(back(page)).toHaveCount(0);

      // 새 책에서 찾은 것은 새 책에서 옮긴다.
      await find(page, '붉은 실');
      await expect.poll(() => calls(page, 'search_start')).toHaveLength(3);
      await send(page, 'search-go');
      await expect(page.getByText(`${lamps.length}개를 찾았습니다.`)).toBeVisible();
      const before = await savedIn(page, 7);
      await rows(page).last().click();
      await expect.poll(() => highlighted(page)).toEqual([['붉은 실', true]]);
      expect(await savedIn(page, 7)).toBe(before);
    });
  });
}

test('다음 파일을 묻는 동안 보이는 결과를 고르면 카드가 가리지 않는다', async ({ page }) => {
  await openBook(page, 'short&open=7&works&at=999999&next_ms=700');
  const word = short.segments.at(-1)!.paragraphs.at(-1)!.t.slice(-8);
  await find(page, word);
  await expect(rows(page).last()).toBeVisible();
  await page.locator('main').focus();
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Shift+F3');
  await expect.poll(() => highlighted(page)).toEqual([[word, true]]);
  await page.waitForTimeout(1000);
  await expect(page.getByRole('region', { name: '다음 파일 이어 읽기' })).toHaveCount(0);
});
