import { cases, expect, test } from './screens';

for (const { name, open } of cases) {
  test(`기준 이미지와 같다: ${name}`, async ({ page }) => {
    await open(page);
    await expect(page).toHaveScreenshot(`${name}.png`, {
      fullPage: true,
      // 같은 이미지 안에서만 찍으므로 여유를 두지 않는다. 여유를 두면 옅은 색 변화를 놓친다.
      threshold: 0,
      maxDiffPixels: 0,
    });
  });
}
