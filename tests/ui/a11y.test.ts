import AxeBuilder from '@axe-core/playwright';
import { cases, expect, openScreen, partialLibrary, test } from './screens';

const wcag22aa = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

for (const { name, open } of cases) {
  test(`접근성 위반이 없고 가로로 넘치지 않는다: ${name}`, async ({ page }) => {
    await open(page);

    const { violations } = await new AxeBuilder({ page }).withTags(wcag22aa).analyze();
    const found = violations.map(({ id, help, nodes }) => ({
      id,
      help,
      nodes: nodes.map((node) => node.html),
    }));
    expect(found).toEqual([]);

    const overflow = await page.evaluate(() => {
      const { scrollWidth, clientWidth } = document.documentElement;
      return scrollWidth - clientWidth;
    });
    expect(overflow, '창 너비를 넘은 px').toBe(0);
  });
}

// 가운데로 내리면 화면 근처의 줄과 멀리 떨어진 첫 줄, 마지막 줄이 함께 그려져 있다(#132).
for (const scale of [100, 200]) {
  test(`화면 근처만 그리는 서재를 가운데까지 내려도 접근성 위반이 없다: 글자 ${scale}%`, async ({
    page,
  }) => {
    await openScreen(page, partialLibrary, { theme: 'light', scale });
    await page.evaluate(async () => {
      // 글자를 키우면 서재가 칸의 높이를 다시 재므로 몇 프레임 뒤에 문서가 길어진다. 다 바뀐 뒤에 가운데를 센다(#76).
      const page = document.documentElement;
      for (let height = 0, same = 0; same < 5;) {
        await new Promise((done) => requestAnimationFrame(done));
        same = page.scrollHeight === height ? same + 1 : 0;
        height = page.scrollHeight;
      }
      scrollTo(0, page.scrollHeight / 2);
    });
    await expect(page.locator('main li[aria-posinset="60"]')).toBeInViewport();
    expect(await page.locator('main li').count()).toBeLessThan(120);

    const { violations } = await new AxeBuilder({ page }).withTags(wcag22aa).analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
  });
}
