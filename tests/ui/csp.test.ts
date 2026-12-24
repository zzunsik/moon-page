import { readFileSync } from 'node:fs';
import { expect, test } from './screens';

// 배포 CSP(style-src 'self', font-src 'self')에서 쓸 수 있는 방법을 굳힌다(docs/architecture.md 7.3절, 13장).
// CSP에 막히면 콘솔 오류가 나서 screens.ts의 test가 실패시킨다.

test.beforeEach(async ({ page }) => {
  await page.goto('/csp.html');
});

test('값이 바뀌는 style 속성이 적용된다', async ({ page }) => {
  await expect(page.getByTestId('spread')).toHaveCSS('width', '70px');

  const dynamic = page.getByTestId('dynamic');
  await expect(dynamic).toHaveCSS('width', '40px');
  await page.getByRole('button', { name: '너비 바꾸기' }).click();
  await expect(dynamic).toHaveCSS('width', '60px');
});

test('Svelte의 전환 효과가 돈다', async ({ page }) => {
  await page.getByRole('button', { name: '전환' }).click();
  const faded = page.getByTestId('faded');
  // 1분짜리 전환이라 막히지 않았으면 아직 반투명하다.
  await expect
    .poll(() => faded.evaluate((node) => Number(getComputedStyle(node).opacity)))
    .toBeGreaterThan(0);
  expect(await faded.evaluate((node) => Number(getComputedStyle(node).opacity))).toBeLessThan(1);
});

test('ArrayBuffer로 만든 FontFace로 글자를 그린다', async ({ page }) => {
  const file = new URL('../../public/fonts/maruburi/MaruBuri-Regular.otf', import.meta.url);
  const target = page.getByTestId('dynamic');
  await target.evaluate(async (node, base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const font = new FontFace('Imported', bytes.buffer);
    document.fonts.add(await font.load());
    (node as HTMLElement).style.fontFamily = 'Imported';
    // CSS.getPlatformFontsForNode는 레이아웃을 새로 계산하지 않고 마지막 결과를 읽는다.
    // 여기서 계산시키지 않으면 부하가 클 때 바꾸기 전 글꼴이 나온다(#80).
    node.getBoundingClientRect();
  }, readFileSync(file).toString('base64'));

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '[data-testid="dynamic"]',
  });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  expect(fonts.map((font) => font.isCustomFont)).toEqual([true]);
});
