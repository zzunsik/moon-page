import { cases, contrastCases, expect, layOutAgain, test, themeCases } from './screens';

// 같은 이미지 안에서만 찍으므로 여유를 두지 않는다. 여유를 두면 옅은 색 변화를 놓친다.
const exact = { fullPage: true, threshold: 0, maxDiffPixels: 0 };

for (const { name, open } of themeCases) {
  test(`기준 이미지와 같다: ${name}`, async ({ page }) => {
    await open(page);
    await layOutAgain(page);
    await expect(page).toHaveScreenshot(`${name}.png`, exact);
  });
}

/**
 * 글자 칸의 깜빡이는 커서를 숨긴다. Playwright는 `caret-color`로 숨기는데, 대비 테마에서는 시스템 색이 그
 * 색을 이겨 커서가 0.5초마다 나왔다 사라진다(#223). 지금 보이는 색을 그대로 적은 뒤 그 칸만 시스템 색에서 뺀다.
 */
function hideCaret() {
  const field = document.activeElement;
  if (!(field instanceof HTMLInputElement)) return;
  const sides = ['top', 'right', 'bottom', 'left'].map((side) => `border-${side}-color`);
  const shown = getComputedStyle(field);
  const colors = ['color', 'background-color', 'outline-color', ...sides].map(
    (name) => [name, shown.getPropertyValue(name)] as const,
  );
  for (const [name, value] of colors) field.style.setProperty(name, value, 'important');
  field.style.setProperty('forced-color-adjust', 'none', 'important');
}

// 창의 크기가 바뀌면 Chromium이 흉내 내던 대비 테마의 색이 풀린다. fullPage도 안에서 크기를 바꾸므로
// 보이는 창만 찍는다.
for (const { name, open } of contrastCases) {
  test(`대비 테마의 기준 이미지와 같다: ${name}`, async ({ page }) => {
    await open(page);
    await layOutAgain(page);
    await page.evaluate(hideCaret);
    await expect(page).toHaveScreenshot(`${name}.png`, { ...exact, fullPage: false });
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
