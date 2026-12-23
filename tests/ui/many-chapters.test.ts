// 장이 수천 개인 책의 목차(#32).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import { expect, test } from './screens';

// 추적이 동작마다 화면을 떠내면 보이지 않아 그리지 않은 줄까지 모두 배치한다. 앱은 60ms에 여는 목차가 4초 걸린다.
test.use({ trace: { mode: 'retain-on-failure', snapshots: false } });
// 서랍이 본문을 덮지 않는 창이다.
test.use({ viewport: { width: 1280, height: 720 } });

async function openBook(page: Page, query: string) {
  await page.goto(`/app.html?book=${query}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}

const drawer = (page: Page) => page.getByRole('complementary', { name: '달빛 정류장' });
// 역할로 찾으면 모든 줄의 이름을 계산하느라 한 번에 몇 초가 걸린다.
const row = (page: Page, name: RegExp) => page.locator('aside li button').filter({ hasText: name });
const current = (page: Page) => page.locator('ol [aria-current="true"] span');
const savedByte = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.shelf!).positions[1] as number);

test('장이 5,000개여도 읽는 장이 보이게 열리고, Tab 한 번에 목록을 지난다', async ({ page }) => {
  const { toc } = mockBook('many');
  await openBook(page, `many&at=${toc.items[3210].byte}`);
  await page.keyboard.press('Control+t');
  const now = row(page, /^제3211화.*읽는 중$/);
  await expect(now).toBeFocused();
  await expect(now).toBeInViewport({ ratio: 1 });
  await expect(drawer(page)).toContainText('장 5,000개 · 자동으로 찾음');

  await page.keyboard.press('ArrowDown');
  await expect(row(page, /^제3212화/)).toBeFocused();
  await page.keyboard.press('End');
  await expect(row(page, /^제5000화/)).toBeFocused();
  await expect(row(page, /^제5000화/)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Home');
  await expect(row(page, /^제1화/)).toBeInViewport({ ratio: 1 });

  // 목록을 나가면 목록의 다음 줄이 아니라 본문이다. 다시 들어오면 있던 줄이다.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+Tab');
  await expect(drawer(page).getByRole('tab', { name: '목차' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(row(page, /^제2화/)).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement!.closest('aside'))).toBeNull();

  await row(page, /^제2화/).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => savedByte(page)).toBe(toc.items[1].byte);
  await expect(current(page)).toHaveText(toc.items[1].title);
});

test('글자가 200%인 채로 목차를 열어도 읽는 장이 보인다', async ({ page }) => {
  for (const [book, chapter] of [
    ['serial', 20],
    ['many', 3210],
  ] as const) {
    await openBook(page, `${book}&at=${mockBook(book).toc.items[chapter].byte}`);
    await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    await page.keyboard.press('Control+t');
    const now = row(page, new RegExp(`^제${chapter + 1}화.*읽는 중$`));
    await expect(now).toBeFocused();
    await expect(now).toBeInViewport({ ratio: 1 });
  }
});
