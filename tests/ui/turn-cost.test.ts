// 쪽을 넘길 때 글 전체의 스타일을 다시 계산하지 않는지 본다. 다시 계산하면 렌더러 메모리가 는다(#169).
import type { Browser, Page } from '@playwright/test';
import { openBook, press, spot } from './reading';
import { expect, test } from './screens';

/** `run`을 하는 동안 Chromium이 스타일을 다시 계산한 요소의 수. */
async function restyled(browser: Browser, page: Page, run: () => Promise<void>) {
  await browser.startTracing(page, { categories: ['devtools.timeline'] });
  await run();
  const { traceEvents } = JSON.parse((await browser.stopTracing()).toString()) as {
    traceEvents: { name: string; args: { elementCount?: number } }[];
  };
  const counts = traceEvents
    .filter(({ name }) => name === 'UpdateLayoutTree')
    .map(({ args }) => args.elementCount ?? 0);
  return counts.reduce((sum, count) => sum + count, 0);
}

test('쪽을 넘겨도 문단의 스타일을 다시 계산하지 않는다', async ({ browser, page }) => {
  await openBook(page, 'full');
  const paragraphs = await page.locator('.clip:not(.hidden) [data-p]').count();
  expect(paragraphs).toBeGreaterThan(100);
  // 막대가 숨고 앞뒤 조각을 받는 일은 첫 넘기기와 함께 끝낸다.
  await press(page, 'PageDown');
  await page.waitForTimeout(1000);
  const before = await spot(page);

  const counted = await restyled(browser, page, () => press(page, 'PageDown', 4));
  expect(await spot(page)).not.toBe(before);
  // 재지 못했으면 0이다. 넘길 때마다 `<article>`은 다시 계산한다.
  expect(counted).toBeGreaterThanOrEqual(4);
  expect(counted).toBeLessThan(paragraphs);
});
