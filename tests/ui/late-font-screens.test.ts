// 글꼴이 늦게 와도 openScreen이 여는 화면의 스크롤이 같은지 본다. 다르면 스크린샷 비교가 가끔 실패한다(#188).
import type { Page } from '@playwright/test';
import { expect, layOutAgain, openScreen, screens, test } from './screens';

/** UI 글꼴이 늦는 시간(ms). 짧으면 단추를 누르는 중에, 길면 대체 글꼴로 스크롤한 뒤에 온다. */
const delays = [30, 60, 400];

/** 스크롤된 요소와 그 자리. */
const scrolled = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('*')]
      .filter(({ scrollTop, scrollLeft }) => scrollTop > 0 || scrollLeft > 0)
      .map((each) => `${each.tagName.toLowerCase()} ${each.scrollLeft} ${each.scrollTop}`),
  );

// 앞의 셋은 설정 시트의 아래쪽 단추를 누를 때 시트가, 끝의 것은 긴 말을 쓸 때 입력 칸이 스크롤된다.
const names = ['about', 'about-dev', 'notices', 'reader-search-too-long'];
for (const screen of screens.filter(({ name }) => names.includes(name))) {
  test(`UI 글꼴이 늦게 와도 같은 자리에 스크롤된다: ${screen.name}`, async ({ page }) => {
    const open = async () => {
      await openScreen(page, screen, { theme: 'dark', scale: 200 });
      await layOutAgain(page);
      return scrolled(page);
    };
    const usual = await open();
    expect(usual).toHaveLength(1);

    for (const delay of delays) {
      await page.route(/Pretendard.*\.woff2$/, async (route) => {
        await new Promise((done) => setTimeout(done, delay));
        await route.continue();
      });
      expect(await open(), `${delay}ms 늦게`).toEqual(usual);
      await page.unrouteAll({ behavior: 'wait' });
    }
  });
}
