// 본문 정렬의 기본값은 왼쪽이다(#223, docs/DESIGN.md 4.2절). Rust의 기본값은 moon-library의 시험이 본다.
import type { Page } from '@playwright/test';
import { change, lastSaved, openBook, press, shows, visible } from './reading';
import { expect, test } from './screens';

test.use({ viewport: { width: 1280, height: 800 } });

/** 본문 문단이 놓인 정렬. 모든 문단이 같아야 한다. */
const aligned = (page: Page) =>
  page
    .locator('main [data-p]:not(h1, h2, h3)')
    .evaluateAll((all) => [...new Set(all.map((each) => getComputedStyle(each).textAlign))]);
const choice = (page: Page, name: '왼쪽' | '양쪽') =>
  page.getByRole('radio', { name, exact: true });
/** 페이지 모드에서는 지금 쪽에 든 글, 스크롤 모드에서는 스크롤할 수 있는 길이. 줄바꿈이 달라지면 바뀐다. */
const extent = async (page: Page, mode: 'page' | 'scroll') =>
  mode === 'page'
    ? (await visible(page)).text
    : page.locator('.scroller').evaluate((element) => element.scrollHeight);
const saved = (page: Page) => page.locator('html').getAttribute('data-saved');

for (const mode of ['page', 'scroll'] as const) {
  test(`정렬을 고른 적이 없으면 본문은 왼쪽, 장 제목은 가운데다: ${mode}`, async ({ page }) => {
    await openBook(page, 'short', { 'reader.mode': mode });
    expect(await aligned(page)).toEqual(['left']);
    await expect(page.locator('main h2').first()).toHaveCSS('text-align', 'center');
  });

  test(`읽는 중에 정렬을 바꿔도 읽던 글자가 남고 글의 길이가 같다: ${mode}`, async ({ page }) => {
    await openBook(page, 'short', { 'reader.mode': mode });
    if (mode === 'page') await press(page, 'PageDown', 2);
    else await page.keyboard.press('PageDown');
    await expect.poll(() => lastSaved(page)).toBeDefined();
    await page.waitForTimeout(400);
    const at = (await lastSaved(page))!;
    const before = await extent(page, mode);
    for (const align of ['justify', 'left'] as const) {
      await change(page, { 'typo.align': align });
      await expect.poll(() => aligned(page)).toEqual([align]);
      await expect.poll(() => shows(page, at), { message: align }).toBe(true);
      await expect.poll(() => extent(page, mode), { message: align }).toBe(before);
    }
    expect(await lastSaved(page)).toEqual(at);
  });
}

test('양쪽을 고르면 바로 보이고, 기본값으로 되돌리면 왼쪽이다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('Control+,');
  await expect(choice(page, '왼쪽')).toBeChecked();

  await choice(page, '양쪽').check();
  await expect.poll(() => aligned(page)).toEqual(['justify']);
  await expect.poll(() => saved(page)).toBe('{"typo.align":"justify"}');

  await page.getByRole('button', { name: '기본값으로 되돌리기' }).click();
  await expect(choice(page, '왼쪽')).toBeChecked();
  await expect.poll(() => aligned(page)).toEqual(['left']);
});

test('양쪽을 골라 둔 사용자에게는 양쪽으로 보인다', async ({ page }) => {
  await openBook(page, 'short', { 'typo.align': 'justify' });
  expect(await aligned(page)).toEqual(['justify']);
  await page.keyboard.press('Control+,');
  await expect(choice(page, '양쪽')).toBeChecked();
});

test('설정을 읽지 못한 채로 책을 열어도 왼쪽이다', async ({ page }) => {
  await openBook(page, 'short&settings_get=internal');
  expect(await aligned(page)).toEqual(['left']);
});
