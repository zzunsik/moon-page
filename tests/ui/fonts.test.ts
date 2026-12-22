import { expect, openScreen, screens, test } from './screens';

for (const screen of screens) {
  test(`화면 글자를 모두 앱에 넣은 글꼴로 그린다: ${screen.name}`, async ({ page }) => {
    await openScreen(page, screen);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', {
      nodeId: root.nodeId,
      selector: '#app *',
    });

    const bundled = new Set<string>();
    const system = new Set<string>();
    for (const nodeId of nodeIds) {
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      for (const font of fonts) {
        (font.isCustomFont ? bundled : system).add(font.familyName);
      }
    }
    expect([...system], '대신 쓰인 OS 글꼴').toEqual([]);
    // 이름 뒤에 굵기가 붙는지는 OS마다 다르다.
    expect([...bundled].map((name) => name.split(' ')[0]).sort()).toEqual([
      'MaruBuriOTF',
      'Pretendard',
    ]);
  });
}
