import type { Page } from '@playwright/test';
import { sharpness } from './pixels';
import { openBook, visible } from './reading';
import { scaledTest } from './scaled';
import { expect, openScreen, screens, settled, test } from './screens';

// 화면 배율 100~250%에서 글자와 아이콘이 흐리지 않고, 읽는 중에 배율이 바뀌어도 자리를 지킨다(NF-ENV-05).
// 실제 앱의 배율은 연기 시험(tests/smoke/accessibility.test.mjs)이 러너에서 되는 175%까지 본다.

/** 옆 픽셀로 넘어가며 밝기가 이만큼 바뀌는 곳이 있으면 또렷하다. 2.5배로 늘린 그림은 0.4쯤이다. */
const SHARP = 0.6;

const named = (name: string) => screens.find((screen) => screen.name === name)!;

for (const scale of [1, 1.5, 2.5]) {
  scaledTest.describe(`화면 배율 ${scale * 100}%`, () => {
    scaledTest.use({ scale });

    scaledTest('글자와 아이콘이 또렷하고 가로로 넘치지 않는다', async ({ page }) => {
      const look = async (name: string, locators: ReturnType<Page['locator']>[]) => {
        await openScreen(page, named(name), { theme: 'light' });
        // 막대는 투명한 채로 미끄러져 들어온다. 그동안 찍으면 아이콘 자리가 비어 있다.
        await settled(page);
        for (const locator of locators) {
          const png = (await locator.first().screenshot()).toString('base64');
          expect(await page.evaluate(sharpness, png), String(locator)).toBeGreaterThan(SHARP);
        }
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, '창 너비를 넘은 px').toBe(0);
      };
      await look('library', [
        page.getByRole('button', { name: '설정' }).locator('svg'),
        page.getByRole('heading', { name: '서재', exact: true }),
        page.locator('.cover .title'),
      ]);
      await look('reader-bar', [
        page.getByRole('button', { name: '검색' }).locator('svg'),
        page.locator('[data-p]'),
      ]);
    });
  });
}

scaledTest.describe('배율에 맞춰 그리지 않은 그림', () => {
  scaledTest.use({ scale: 2.5 });

  scaledTest('작은 그림을 늘려 그린 것은 흐리다', async ({ page }) => {
    await openScreen(page, named('library'), { theme: 'light' });
    await page.evaluate(() => {
      const canvas = document.body.appendChild(document.createElement('canvas'));
      Object.assign(canvas, { id: 'blurred', width: 60, height: 24 });
      const context = canvas.getContext('2d')!;
      context.fillStyle = 'white';
      context.fillRect(0, 0, 60, 24);
      context.fillStyle = 'black';
      context.font = '16px sans-serif';
      context.fillText('서재', 4, 18);
    });
    const png = (await page.locator('#blurred').screenshot()).toString('base64');
    expect(await page.evaluate(sharpness, png)).toBeLessThan(SHARP);
  });
});

test('읽는 중에 배율이 바뀌어도 읽던 쪽을 지키고 글이 잘리지 않는다', async ({ page }) => {
  await openBook(page, 'short');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('PageDown');
  const before = await visible(page);
  expect(before.text.length).toBeGreaterThan(20);

  const session = await page.context().newCDPSession(page);
  // 다른 배율의 모니터로 옮기면 CSS 크기는 거의 그대로다. 175%는 러너의 화면에 맞춰 창이 줄어든 크기다.
  for (const [deviceScaleFactor, width, height] of [
    [1.5, 962, 721],
    [2.5, 960, 720],
    [1.75, 963, 539],
    [1, 960, 720],
  ]) {
    await session.send('Emulation.setDeviceMetricsOverride', {
      ...{ deviceScaleFactor, width, height },
      mobile: false,
    });
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(deviceScaleFactor);
    await expect
      .poll(
        async () => {
          const { text, cut } = await visible(page);
          return { kept: text.includes(before.text.slice(0, 12)), cut };
        },
        `배율 ${deviceScaleFactor * 100}%`,
      )
      .toEqual({ kept: true, cut: '' });
  }
  // 175%의 화면에도 읽던 글이 들어 있어, 위의 확인은 다시 나누기 전에도 통과한다.
  await expect.poll(() => visible(page)).toEqual(before);
});
