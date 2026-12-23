// 전체 화면(#31).
import type { Page } from '@playwright/test';
import { lastSaved, openBook, press, shows } from './reading';
import { expect, test } from './screens';

/** 앱에 전체 화면을 켜거나 끄라고 부른 차례. */
const asked = (page: Page) =>
  page.evaluate(() =>
    (JSON.parse(document.documentElement.dataset.calls ?? '[]') as [string, unknown][])
      .filter(([name]) => name === 'window_set_fullscreen')
      .map(([, on]) => on),
  );
const bar = (page: Page) => page.getByRole('toolbar', { name: '도구 막대' });

test('F11로 켜고 끈다. 누르고 있어도 한 번만 바꾼다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('F11');
  await expect.poll(() => asked(page)).toEqual([true]);
  await page.keyboard.down('F11');
  await page.keyboard.down('F11');
  await page.keyboard.up('F11');
  await expect.poll(() => asked(page)).toEqual([true, false]);
  await page.keyboard.press('Control+F11');
  await page.keyboard.press('Shift+F11');
  expect(await asked(page)).toEqual([true, false]);
});

test('막대 맨 오른쪽 단추로 켜고 끈다. 이름이 할 일을 알린다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('Enter');
  const last = bar(page).getByRole('button').last();
  await expect(last).toHaveAccessibleName('전체 화면');
  await expect(last).toHaveAttribute('title', '전체 화면 F11');
  await last.click();
  await expect(last).toHaveAccessibleName('전체 화면 끝내기');
  await last.click();
  await expect(last).toHaveAccessibleName('전체 화면');
  expect(await asked(page)).toEqual([true, false]);
});

test('Esc는 패널, 막대, 전체 화면 순으로 하나씩 닫는다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('F11');
  await page.keyboard.press('Control+t');
  await expect(page.locator('.side')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.locator('.side')).toHaveCount(0);
  await expect(bar(page)).toBeVisible();
  expect(await asked(page)).toEqual([true]);
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  expect(await asked(page)).toEqual([true]);
  await page.keyboard.press('Escape');
  await expect.poll(() => asked(page)).toEqual([true, false]);
  // 보통 창에서는 아무 일도 없다.
  await page.keyboard.press('Escape');
  expect(await asked(page)).toEqual([true, false]);
});

test('첫 실행 안내도 전체 화면보다 먼저 닫는다', async ({ page }) => {
  await openBook(page, 'short&guide');
  await expect(page.getByRole('button', { name: '알겠습니다' })).toBeVisible();
  await page.keyboard.press('F11');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '알겠습니다' })).toHaveCount(0);
  expect(await asked(page)).toEqual([true]);
  await page.keyboard.press('Escape');
  await expect.poll(() => asked(page)).toEqual([true, false]);
});

test('전체 화면에서 서재로 나가도 F11과 Esc로 나올 수 있다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('F11');
  await page.keyboard.press('Control+w');
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
  // 패널이 열려 있으면 패널만 닫는다.
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: '보기 설정' })).toBeHidden();
  expect(await asked(page)).toEqual([true]);
  await page.keyboard.press('Escape');
  await expect.poll(() => asked(page)).toEqual([true, false]);
  await page.keyboard.press('F11');
  await page.keyboard.press('F11');
  await expect.poll(() => asked(page)).toEqual([true, false, true, false]);
});

test('작품으로 묶을 책을 고르는 중의 Esc는 고르기만 끝낸다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await page.getByRole('button', { name: '달빛 정류장 책 정보' }).click();
  await page.keyboard.press('F11');
  await page.getByRole('button', { name: '작품으로 묶기', exact: true }).click();
  const picking = page.getByRole('group', { name: '작품으로 묶기' });
  await expect(picking).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(picking).toHaveCount(0);
  expect(await asked(page)).toEqual([true]);
  await page.keyboard.press('Escape');
  await expect.poll(() => asked(page)).toEqual([true, false]);
});

test('오류 대화 상자의 Esc는 대화 상자만 닫는다', async ({ page }) => {
  await page.goto('/app.html?error=io&later');
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
  await page.keyboard.press('F11');
  await page.evaluate(() => dispatchEvent(new Event('show-error')));
  await expect(page.getByRole('alertdialog').or(page.getByRole('dialog'))).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect(await asked(page)).toEqual([true]);
});

test('바꾸지 못하면 알리고, 다시 누르면 다시 켠다', async ({ page }) => {
  await openBook(page, 'short&window_set_fullscreen=internal');
  await page.keyboard.press('F11');
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.keyboard.press('F11');
  await expect.poll(() => asked(page)).toEqual([true, true]);
});

test('전체 화면을 켜고 꺼도 읽던 글자가 남고, 넓은 모니터에서는 2단이 된다', async ({ page }) => {
  await openBook(page, 'short');
  await press(page, 'PageDown', 6);
  const at = (await lastSaved(page))!;
  // 목은 창 크기를 바꾸지 않으므로 앱이 바꾼 것처럼 바꾼다.
  for (const [width, height, columns] of [
    [1920, 1080, 2],
    [960, 720, 1],
    [1920, 1080, 2],
  ]) {
    await page.keyboard.press('F11');
    await page.setViewportSize({ width, height });
    await expect.poll(() => shows(page, at), { message: `${width}px` }).toBe(true);
    await expect(page.locator('.clip:not(.hidden) article')).toHaveCSS(
      'column-count',
      String(columns),
    );
  }
  expect(await lastSaved(page)).toEqual(at);
});
