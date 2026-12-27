import type { Page } from '@playwright/test';
import { expect, test } from './screens';

// docs/DESIGN.md 3.1절의 --bg
const light = 'rgb(251, 248, 241)';
const dark = 'rgb(30, 27, 23)';
const sepia = 'rgb(241, 231, 208)';

const html = (page: Page) => page.locator('html');

/** 창에 미리 칠한 색. 어느 테마의 색도 아니어야 화면이 무엇을 덮었는지 알 수 있다. */
const painted = '18,52,86';

/** Rust가 웹뷰의 바탕색을 정하는 것(src-tauri/src/backdrop.rs)과 같은 일을 한다. */
async function paint(page: Page) {
  const [r, g, b] = painted.split(',').map(Number);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r, g, b, a: 1 } });
}

/** 지금 화면에 있는 색을 모두 준다. */
async function colors(page: Page) {
  const shot = await page.screenshot();
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    const found = new Set<string>();
    for (let i = 0; i < data.length; i += 4) found.add(data.subarray(i, i + 3).join());
    return [...found];
  }, shot.toString('base64'));
}

/** 시계를 멈춘 채 연다. 설정은 `settings-go`를 보낼 때까지 오지 않는다. */
async function openWaiting(page: Page, query: string) {
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1_000);
  await page.goto(`/app.html?${query}&settings_waits`);
  await expect(html(page)).toHaveAttribute('data-settings-waits');
  await paint(page);
}
/** 첫 화면을 그렸다고 Rust에 알린 때의 테마. 알리지 않았으면 `null`이다. */
const told = (page: Page) => html(page).getAttribute('data-page-shown');
const sendSettings = (page: Page) => page.evaluate(() => dispatchEvent(new Event('settings-go')));

for (const colorScheme of ['light', 'dark'] as const) {
  test(`테마를 알기 전에는 창에 칠한 색만 보인다: OS ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openWaiting(page, 'theme=sepia');
    expect(await colors(page)).toEqual([painted]);
    expect(await told(page), '빈 화면을 그린 것은 알리지 않는다').toBeNull();
    await expect(page.locator('h1'), '보이지 않는 내용은 없다').toHaveCount(0);

    await sendSettings(page);
    await expect(html(page)).toHaveCSS('background-color', sepia);
    await expect.poll(() => told(page)).toBe('sepia');
    const shown = await colors(page);
    expect(shown).toContain('241,231,208');
    expect(shown, '글자가 보인다').toContain('59,47,34');
    expect(shown).not.toContain(painted);
  });
}

test('설정이 오지 않으면 0.5초 뒤에 OS를 따라 보이고, 늦게라도 오면 고른 테마다', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openWaiting(page, 'theme=sepia');
  await page.clock.runFor(499);
  expect(await colors(page)).toEqual([painted]);
  expect(await told(page)).toBeNull();

  await page.clock.runFor(1);
  await expect(html(page)).toHaveCSS('background-color', dark);
  expect(await colors(page)).not.toContain(painted);
  await expect.poll(() => told(page)).toBe('dark');

  await sendSettings(page);
  await expect(html(page)).toHaveCSS('background-color', sepia);
});

test('설정을 읽지 못하면 기다리지 않고 보이고, 초점이 오류 대화 상자에 있다', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openWaiting(page, 'settings_get=db_corrupt');
  await sendSettings(page);
  await expect(html(page)).toHaveCSS('background-color', light);
  await expect.poll(() => told(page)).toBe('light');
  await expect(page.getByRole('button', { name: '데이터 폴더 열기' })).toBeFocused();
});

test('대비 테마에서는 테마를 알기 전에도 시스템 바탕색이다', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'light' });
  await openWaiting(page, 'theme=sepia');
  expect(await colors(page)).toEqual(['255,255,255']);
  expect(await told(page)).toBeNull();
});

test('켤 때 받은 알림의 띠는 알리는 영역이 생긴 뒤에 나온다', async ({ page }) => {
  // 영역과 띠가 함께 생기면 화면 읽기 프로그램이 읽지 않는다.
  await page.addInitScript(() => {
    new MutationObserver((records) => {
      for (const { target, addedNodes } of records) {
        if (![...addedNodes].some((node) => node.textContent?.includes('예기치 않게'))) continue;
        const inside = target instanceof Element && target.closest('[role="status"]') !== null;
        document.documentElement.dataset.band ??= inside ? '영역이 먼저' : '함께';
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await openWaiting(page, 'recovered');
  await sendSettings(page);
  await expect(page.getByText('예기치 않게 종료되었습니다.')).toBeVisible();
  expect(await html(page).getAttribute('data-band')).toBe('영역이 먼저');
});
