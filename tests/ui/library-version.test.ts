// 서재에는 버전을 적지 않고 앱 정보에만 적는다(#224, docs/DESIGN.md 7.6절).
import type { Page } from '@playwright/test';
import { expect, libraryShown, test } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** 화면에 앱 이름이나 버전에 관한 글이 없다. 늦게 나오는 것까지 본다. */
async function noVersion(page: Page) {
  await page.waitForTimeout(300);
  expect(await page.locator('body').innerText()).not.toMatch(/버전|Moon Page|9\.8\.7/);
}

test('빈 서재에는 버전이 없고 안내가 가운데에 있다', async ({ page }) => {
  await page.goto('/app.html');
  await expect(page.getByRole('heading', { name: '아직 서재에 책이 없습니다' })).toBeVisible();
  await noVersion(page);
  // 안내의 위와 아래에 남은 자리가 같다. 본문의 안쪽 여백은 뺀다.
  const [above, below] = await page.evaluate(() => {
    const main = document.querySelector('main')!;
    const { paddingTop, paddingBottom } = getComputedStyle(main);
    const { top, bottom } = main.getBoundingClientRect();
    const rects = [...main.querySelectorAll('svg, h2, p, button')].map((each) =>
      each.getBoundingClientRect(),
    );
    const first = Math.min(...rects.map((rect) => rect.top));
    const last = Math.max(...rects.map((rect) => rect.bottom));
    return [first - top - parseFloat(paddingTop), bottom - parseFloat(paddingBottom) - last];
  });
  expect(above).toBeGreaterThan(0);
  expect(Math.abs(above - below)).toBeLessThanOrEqual(8);
});

for (const count of [6, 400]) {
  test(`책 ${count}권인 서재의 맨 아래에 버전이 없고 여백만 남는다`, async ({ page }) => {
    await page.goto(`/app.html?library=${count}`);
    await libraryShown(page);
    await noVersion(page);
    const last = page.locator(`main li[aria-posinset="${count}"], main li:last-child`).last();
    // 화면 근처의 칸만 그리므로 끝까지 가려면 여러 번 내려야 할 수 있다(#132).
    await expect(async () => {
      await page.evaluate(() => {
        for (const each of document.querySelectorAll('main, .body, html')) {
          each.scrollTop = each.scrollHeight;
        }
      });
      await expect(last).toBeInViewport({ ratio: 1, timeout: 200 });
    }).toPass({ timeout: 10_000 });
    await noVersion(page);
    const gap = await last.evaluate((element) => {
      const main = element.closest('main')!;
      const end = Math.min(main.getBoundingClientRect().bottom, innerHeight);
      const bottoms = [...main.querySelectorAll('li')].map(
        (each) => each.getBoundingClientRect().bottom,
      );
      return Math.round(end - Math.max(...bottoms));
    });
    expect(gap).toBe(32);
  });
}

test('서재를 불러오는 중에도 버전이 없다', async ({ page }) => {
  await page.goto('/app.html?library=6&library_waits');
  await expect(page.getByText('서재를 불러오는 중입니다.')).toBeVisible();
  await noVersion(page);
  await page.evaluate(() => dispatchEvent(new Event('library-go')));
  await expect(page.getByText('모든 책')).toBeVisible();
  await noVersion(page);
});

test('서재를 불러오지 못해도 버전이 없다', async ({ page }) => {
  await page.goto('/app.html?library_list=db_locked');
  await expect(page.getByText('서재를 불러오지 못했습니다.')).toBeVisible();
  await noVersion(page);
});

test('앱 정보를 읽지 못해도 서재는 아무 말이 없다', async ({ page }) => {
  await page.goto('/app.html?app_info=internal');
  await libraryShown(page);
  await noVersion(page);
});

test('버전은 설정의 앱 정보에서 앱 이름 옆에 보인다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await libraryShown(page);
  await button(page, '설정').click();
  await button(page, '앱 정보').click();
  const about = page.getByRole('dialog', { name: '앱 정보' });
  await expect(about.getByRole('term')).toHaveText(['Moon Page', 'WebView2']);
  await expect(about.getByRole('definition')).toHaveText(['9.8.7', '120.0.0.0']);
});
