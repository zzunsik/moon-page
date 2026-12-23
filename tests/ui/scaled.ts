import type { Page } from '@playwright/test';
import { expect, test } from './screens';

/**
 * 화면 배율을 `scale`로 띄운 브라우저의 `page`를 준다. 배율이 125%나 150%이면 브라우저가 정수로 알려 주는
 * 높이와 실제 높이가 달라진다. Playwright의 `deviceScaleFactor`로는 이 차이가 나지 않는다(#108).
 */
export const scaledTest = test.extend<{ scale: number }>({
  scale: [1.25, { option: true }],
  page: async ({ playwright, baseURL, scale }, use) => {
    const browser = await playwright.chromium.launch({
      args: [`--force-device-scale-factor=${scale}`, '--window-size=960,720'],
    });
    try {
      // 창의 배율을 그대로 쓰게, 시험 설정의 deviceScaleFactor를 지운다.
      const page = await browser.newPage({ baseURL, viewport: null, deviceScaleFactor: undefined });
      expect(await page.evaluate(() => devicePixelRatio), '화면 배율').toBe(scale);
      await use(page);
    } finally {
      await browser.close();
    }
  },
});

/** 창의 크기를 바꾼다. `setViewportSize`는 배율을 1로 되돌리므로 쓰지 않는다. */
export async function resizeWindow(page: Page, width: number, height: number): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const { windowId } = await session.send('Browser.getWindowForTarget');
  await session.send('Browser.setWindowBounds', { windowId, bounds: { width, height } });
  await session.detach();
  await expect
    .poll(() =>
      page.evaluate(([w, h]) => Math.hypot(innerWidth - w, innerHeight - h), [width, height]),
    )
    .toBeLessThan(2);
}
