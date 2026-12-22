import { expect, openScreen, screens, test } from './screens';

const [start] = screens;
// docs/DESIGN.md 3.1절의 --bg
const light = 'rgb(251, 248, 241)';
const dark = 'rgb(30, 27, 23)';
const sepia = 'rgb(241, 231, 208)';

test('OS의 밝게·어둡게 변화를 바로 따른다', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openScreen(page, start);
  await expect(page.locator('html')).toHaveCSS('background-color', light);

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveCSS('background-color', dark);
});

test('테마를 직접 고르면 OS가 바뀌어도 그대로다', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openScreen(page, start, { theme: 'sepia' });
  await expect(page.locator('html')).toHaveCSS('background-color', sepia);

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveCSS('background-color', sepia);
});
