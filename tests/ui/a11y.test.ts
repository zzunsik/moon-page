import AxeBuilder from '@axe-core/playwright';
import { cases, expect, test } from './screens';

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
