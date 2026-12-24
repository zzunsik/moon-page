import { expect, openScreen, screens, test } from './screens';

const [start, components] = screens;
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

test('OS가 어둡게여도 직접 고른 밝게가 이긴다', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openScreen(page, start, { theme: 'light' });
  await expect(page.locator('html')).toHaveCSS('background-color', light);
});

for (const [colorScheme, background] of [
  ['light', light],
  ['dark', dark],
] as const) {
  test(`스크립트가 돌기 전에는 바탕을 비워 창에 칠한 색이 보인다: ${colorScheme}`, async ({
    page,
  }) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/*.js', async (route) => {
      await held;
      await route.continue();
    });
    await page.emulateMedia({ colorScheme });
    // app.html은 앱을 동적으로 불러 스타일도 스크립트 뒤에 온다. 앱의 index.html처럼 스타일을 먼저 받는 페이지로 본다.
    await page.goto(components.path, { waitUntil: 'commit' });

    const html = page.locator('html');
    await expect(html).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    // 어둡게면 브라우저가 칠한 색 대신 자기의 어두운 색을 그린다.
    await expect(html).toHaveCSS('color-scheme', 'light');
    expect(await html.getAttribute('data-theme'), '스크립트가 아직 돌지 않았다').toBeNull();

    release();
    await expect(html).toHaveAttribute('data-theme', colorScheme);
    await expect(html).toHaveCSS('background-color', background);
  });
}
