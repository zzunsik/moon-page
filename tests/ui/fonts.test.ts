import { expect, openScreen, screens, test } from './screens';

/** 본문만 있는 화면. #32가 진행 정보를 넣으면 뺀다. */
const bodyOnly = ['reader-page', 'reader-scroll'];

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
    // 이름 뒤에 굵기가 붙는지는 OS마다 다르다. 한 화면에서 굵기를 여럿 쓰면 같은 글꼴이 여러 번 나온다.
    const families = new Set([...bundled].map((name) => name.split(' ')[0]));
    expect([...families].sort()).toEqual(
      bodyOnly.includes(screen.name) ? ['MaruBuriOTF'] : ['MaruBuriOTF', 'Pretendard'],
    );
  });
}
