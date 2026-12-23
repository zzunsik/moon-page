import type { Page } from '@playwright/test';
import { expect, layOutAgain, openScreen, screens, test } from './screens';

// 스크린샷은 화면을 다시 배치한 뒤에 찍어, 처음 배치만 틀린 것을 보지 못한다(docs/testing.md).
// 처음 배치와 다시 배치한 것의 자리가 같은지 여기서 본다. 색은 자리와 상관없어 테마는 하나만 본다.

/** 보이는 요소마다의 이름과 자리(왼쪽, 위, 너비, 높이). */
const places = (page: Page) =>
  page.evaluate(() =>
    [...document.body.querySelectorAll('*')]
      .filter((element) => element.checkVisibility())
      .map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        const at = [x, y, width, height].map((value) => Math.round(value * 10) / 10);
        return `${element.tagName.toLowerCase()} ${at.join(' ')}`;
      }),
  );

/** 미끄러져 들어오는 막대와 서랍이 제자리에 설 때까지 기다린다. 끝없이 도는 것은 기다리지 않는다. */
const settled = (page: Page) =>
  page.evaluate(async () => {
    const moving = document
      .getAnimations()
      .filter((each) => each.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(moving.map((each) => each.finished));
  });

/** 지금의 스크롤 자리를 적어 두고, 그 자리로 되돌리는 함수를 준다. */
const holdScroll = async (page: Page) => {
  const restore = await page.evaluateHandle(() => {
    const scrolled = [...document.querySelectorAll('*')]
      .filter(({ scrollTop }) => scrollTop > 0)
      .map((element) => ({ element, top: element.scrollTop }));
    return () => scrolled.forEach(({ element, top }) => (element.scrollTop = top));
  });
  return () => page.evaluate((run) => run(), restore);
};

for (const screen of screens) {
  test(`처음 배치와 다시 배치한 자리가 같다: ${screen.name}`, async ({ page }) => {
    await openScreen(page, screen, { theme: 'light' });
    await settled(page);
    const first = await places(page);
    expect(first.length).toBeGreaterThan(5);
    const restoreScroll = await holdScroll(page);
    await layOutAgain(page);
    // 검색 결과는 글자가 커지면 고른 줄이 보이게 스크롤한다. 배치가 아니라 스크롤이 달라진 것은 되돌린다.
    await restoreScroll();
    // 읽기 화면은 글자 크기가 바뀐 뒤 쪽을 다시 나눈다.
    await expect.poll(() => places(page)).toEqual(first);
  });
}

test('처음 배치만 6px 밀리면 자리가 다르다', async ({ page }) => {
  await openScreen(page, screens[0], { theme: 'light' });
  await page.evaluate(() => {
    document.body.style.paddingTop = '6px';
    const root = document.documentElement;
    new MutationObserver(() => (document.body.style.paddingTop = '')).observe(root, {
      attributeFilter: ['style'],
    });
  });
  const first = await places(page);
  await layOutAgain(page);
  expect(await places(page)).not.toEqual(first);
});
