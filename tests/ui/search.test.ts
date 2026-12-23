// 책 안 검색(#40): 결과 목록, 다음·이전, 강조, 원래 자리로, 취소, 한글 조합.
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import { expect, test } from './screens';

async function openBook(page: Page, query: string, mode: 'page' | 'scroll' = 'page') {
  const saved = encodeURIComponent(JSON.stringify({ 'reader.mode': mode }));
  await page.goto(`/app.html?book=${query}&settings=${saved}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}
const field = (page: Page) => page.getByRole('textbox', { name: '찾을 말' });
const rows = (page: Page) => page.locator('aside li button');
const picked = (page: Page) => page.locator('aside li button[aria-current]');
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
const calls = (page: Page, name: string) =>
  page.evaluate(
    (name) =>
      (JSON.parse(document.documentElement.dataset.calls ?? '[]') as [string, unknown][]).filter(
        ([call]) => call === name,
      ),
    name,
  );

/** 강조한 글과, 그 글이 본문 칸 안에 다 보이는지. */
const highlighted = (page: Page) =>
  page.evaluate(() => {
    const ranges = [...(CSS.highlights.get('found') ?? [])] as Range[];
    const box = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    return ranges.map((range) => {
      const { left, right, top, bottom, width } = range.getBoundingClientRect();
      const inside =
        left >= box.left && right <= box.right && top >= box.top && bottom <= box.bottom;
      return [range.toString(), range.startContainer.isConnected && width > 0 && inside];
    });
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

  test('책을 닫고 다시 열어도 앞의 결과가 오지 않는다', async ({ page }) => {
    await openBook(page, 'full&search_waits=2');
    await find(page, '밤');
    await expect(page.getByText('찾는 중… 50개')).toBeVisible();
    await page.keyboard.press('Control+w');
    await expect(page.locator('[data-seg]')).toHaveCount(0);
    await send(page, 'search-go');
    await expect.poll(() => calls(page, 'search_cancel')).toHaveLength(1);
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
