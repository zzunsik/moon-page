import type { Page } from '@playwright/test';
import { cases, expect, test } from './screens';

// 같은 이미지 안에서만 찍으므로 여유를 두지 않는다. 여유를 두면 옅은 색 변화를 놓친다.
const exact = { fullPage: true, threshold: 0, maxDiffPixels: 0 };

/**
 * 화면을 처음부터 다시 배치한다. 고르기 상자의 글자는 처음 배치한 자리와 다시 배치한 자리가 1px 다르고,
 * 찍는 동안 다시 배치되는지는 그때그때 달랐다(#99, macOS에서 재현). 초점과 창 크기는 그대로다.
 */
async function layOutAgain(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const painted = () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const { style } = document.documentElement;
    const size = style.fontSize;
    style.fontSize = '150%';
    await painted();
    style.fontSize = size;
    await painted();
    // 서랍의 목록은 보이지 않는 줄의 높이를 어림한다. 줄이 그려지기 전에 글자를 키웠는지에 따라 스크롤이
    // 달라지므로(#39, macOS에서 387~646px), 초점이 있는 줄을 가운데에 다시 둔다.
    const row = document.activeElement?.closest('aside li');
    for (let i = 0; row && i < 3; i += 1) {
      row.closest('.content')!.scrollTop = 0;
      row.scrollIntoView({ block: 'center' });
      await painted();
    }
  });
}

for (const { name, open } of cases) {
  test(`기준 이미지와 같다: ${name}`, async ({ page }) => {
    await open(page);
    await layOutAgain(page);
    await expect(page).toHaveScreenshot(`${name}.png`, exact);
  });
}

test('그리는 조건이 브라우저에 전달된다', async ({ browser }) => {
  const session = await browser.newBrowserCDPSession();
  const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
  expect(args).toContain('--disable-partial-raster');
});

// 여유 없이 비교하는지 본다. 그리는 조건을 고정하면서 작은 변화를 놓치게 되면 안 된다.
const library = cases.find(({ name }) => name === 'library-light-100')!;
const changes = {
  '글자가 1px 옮겨지면': (heading: HTMLElement) => {
    heading.style.position = 'relative';
    heading.style.top = '1px';
  },
  '테두리 색이 한 단계 바뀌면': () => {
    const button = [...document.querySelectorAll('button')].find(
      (button) => getComputedStyle(button).borderTopWidth === '1px',
    )!;
    const [red, ...rest] = getComputedStyle(button).borderTopColor.match(/\d+/g)!.map(Number);
    button.style.borderColor = `rgb(${[red + 1, ...rest].join(' ')})`;
  },
};
for (const [name, change] of Object.entries(changes)) {
  test(`${name} 기준 이미지와 다르다`, async ({ page }) => {
    await library.open(page);
    await layOutAgain(page);
    await page.getByRole('heading', { name: '서재', exact: true }).evaluate(change);
    await expect(page).not.toHaveScreenshot(`${library.name}.png`, exact);
  });
}
