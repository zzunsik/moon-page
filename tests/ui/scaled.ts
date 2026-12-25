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
      await resizeWindow(page, 960, 720);
      await use(page);
    } finally {
      await browser.close();
    }
  },
});

/**
 * 화면이 `width`×`height`가 되게 창의 크기를 바꾼다. `setViewportSize`는 배율을 1로 되돌리므로 쓰지 않는다.
 * Edge는 headless에서도 창에 제목 줄과 주소창이 있다. 그 크기는 배율 때문에 1px씩 달라져, 맞을 때까지 다시
 * 재어 더한다(#185).
 */
export async function resizeWindow(page: Page, width: number, height: number): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const { windowId } = await session.send('Browser.getWindowForTarget');
  const inner = () =>
    page.evaluate(async () => {
      for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
      return [innerWidth, innerHeight];
    });
  // 배율에 따라 브라우저가 알려 주는 창의 크기가 정한 것보다 1px 크기도 하다. 정한 뒤에는 정한 값을 쓴다.
  let { bounds: asked } = await session.send('Browser.getWindowBounds', { windowId });
  const off = ([w, h]: number[]) => Math.hypot(w - width, h - height);
  await expect
    .poll(async () => {
      const [w, h] = await inner();
      if (off([w, h]) < 2) return off([w, h]);
      asked = { width: width + asked.width! - w, height: height + asked.height! - h };
      await session.send('Browser.setWindowBounds', { windowId, bounds: asked });
      return off(await inner());
    })
    .toBeLessThan(2);
  await session.detach();
}
