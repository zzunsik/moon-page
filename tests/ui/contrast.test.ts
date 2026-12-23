import type { Page } from '@playwright/test';
import { changedPixels, contrasts, type Area } from './pixels';
import { allContrastCases, cases, expect, settled, test } from './screens';

// Windows 대비 테마(강제 색)에서도 컨트롤과 초점이 보인다(NF-A11Y-09). 실제 Windows에서 대비 테마를 켜면
// 앱이 바로 바뀌는지는 연기 시험(tests/smoke/accessibility.test.mjs)이 본다.

/** 초점 표시를 지우거나 되돌린다. 카드처럼 다른 요소에 그린 것도 지운다. */
const showRings = (page: Page, shown: boolean) =>
  page.evaluate((shown) => {
    const hidden = new CSSStyleSheet();
    hidden.replaceSync(
      '*, ::before, ::after, ::-webkit-slider-thumb { outline: none !important; }',
    );
    document.adoptedStyleSheets = shown ? [] : [hidden];
  }, shown);

/** 초점이 있는 컨트롤의 이름과 크기, 초점 표시까지 들어가는 자리. */
const focusedControl = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    if (element === document.body) return null;
    // 라디오처럼 투명한 컨트롤은 감싼 이름표에 표시를 그린다.
    const area = element.closest('label') ?? element;
    const { left, top, right, bottom } = area.getBoundingClientRect();
    const { offsetWidth, offsetHeight } = element;
    const [x, y] = [Math.max(0, left - 10), Math.max(0, top - 10)];
    return {
      name: `<${element.outerHTML.slice(1, 120)}`,
      slider: element.matches('[type="range"]'),
      size: offsetWidth + offsetHeight,
      clip: {
        x,
        y,
        width: Math.min(innerWidth, right + 10) - x,
        height: Math.min(innerHeight, bottom + 10) - y,
      },
    };
  });

const shoot = async (page: Page, clip: { x: number; y: number; width: number; height: number }) =>
  (await page.screenshot({ clip, animations: 'disabled' })).toString('base64');

// 부품을 모은 화면과 설정은 앱의 테마로도 본다.
const own = cases.filter(({ name }) => /^(components|settings)-(light|dark|sepia)-100$/.test(name));
for (const { name, open } of [...allContrastCases, ...own]) {
  test(`Tab으로 멈추는 컨트롤마다 초점 표시가 배경과 3:1 넘게 다르다: ${name}`, async ({
    page,
  }) => {
    await open(page);
    await settled(page);
    const seen = new Set<string>();
    const unseen: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press('Tab');
      const control = await focusedControl(page);
      if (!control) continue;
      if (seen.has(control.name + control.clip.x + control.clip.y)) break;
      seen.add(control.name + control.clip.x + control.clip.y);
      const shown = await shoot(page, control.clip);
      await showRings(page, false);
      const hidden = await shoot(page, control.clip);
      await showRings(page, true);
      // 둘레를 도는 1px 선만큼은 달라져야 한다. 슬라이더는 지름 16px인 손잡이에 그린다.
      const needed = control.slider ? 100 : control.size * 2;
      const changed = await page.evaluate(changedPixels, [hidden, shown]);
      if (changed < needed) unseen.push(`${control.name} ${changed}/${Math.round(needed)}`);
    }
    expect(unseen).toEqual([]);
    // 본문만 있는 읽기 화면에는 컨트롤이 없다.
    if (!/^reader-(page|spread)-/.test(name)) expect(seen.size).toBeGreaterThan(0);
  });
}

/** 화면에 보이는 글과 그 자리. 줄마다 하나다. 누를 수 없는 단추의 글은 뺀다. */
const visibleText = (page: Page) =>
  page.evaluate(() => {
    const through = new CSSStyleSheet();
    through.replaceSync('* { pointer-events: auto !important; }');
    document.adoptedStyleSheets = [through];
    const found: { sentence: string; area: Area }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement!;
      const sentence = node.textContent!.trim();
      const label = parent.closest('label');
      if (!sentence || parent.closest(':disabled, [aria-disabled="true"]')) continue;
      if (label?.querySelector(':disabled')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const { left, top, right, bottom } of range.getClientRects()) {
        // 가장자리에는 글 뒤의 판과 바탕이 섞인다.
        const [x, y] = [Math.ceil(left) + 1, Math.ceil(top) + 1];
        const [width, height] = [Math.floor(right) - 1 - x, Math.floor(bottom) - 1 - y];
        const inside = x >= 0 && y >= 0 && x + width <= innerWidth && y + height <= innerHeight;
        if (width < 4 || height < 4 || !inside) continue;
        if (document.elementFromPoint(x + width / 2, y + height / 2) !== parent) continue;
        found.push({ sentence: sentence.slice(0, 40), area: { x, y, width, height } });
      }
    }
    document.adoptedStyleSheets = [];
    return found;
  });

for (const { name, open } of allContrastCases) {
  test(`글이 바탕과 4.5:1 넘게 다르다: ${name}`, async ({ page }) => {
    await open(page);
    await settled(page);
    const found = await visibleText(page);
    const png = (await page.screenshot({ animations: 'disabled' })).toString('base64');
    const ratios = await page.evaluate(contrasts, { png, areas: found.map(({ area }) => area) });
    const faint = found.flatMap(({ sentence }, i) =>
      ratios[i] < 4.5 ? [`${sentence} ${ratios[i].toFixed(2)}`] : [],
    );
    expect(faint).toEqual([]);
    expect(found.length).toBeGreaterThan(0);
  });
}

/** 지금 대비 테마의 시스템 색. */
const systemColors = (page: Page) =>
  page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.cssText = 'background: Canvas; color: Highlight';
    const { backgroundColor, color } = getComputedStyle(probe);
    probe.remove();
    return { canvas: backgroundColor, highlight: color };
  });

for (const { name, open } of allContrastCases.filter(({ screen }) => screen === 'reader-toc')) {
  test(`고른 탭과 켜진 막대 단추가 색 하나로만 구별되지 않는다: ${name}`, async ({ page }) => {
    await open(page);
    const { canvas, highlight } = await systemColors(page);
    const tab = (title: string) => page.getByRole('tab', { name: title });
    await expect(tab('목차')).toHaveCSS('border-bottom-color', highlight);
    await expect(tab('검색')).toHaveCSS('border-bottom-color', canvas);

    const bar = page.getByRole('toolbar', { includeHidden: true });
    const button = (title: string) =>
      bar.getByRole('button', { name: title, exact: true, includeHidden: true });
    await expect(button('목차')).toHaveCSS('background-color', highlight);
    await expect(button('검색')).not.toHaveCSS('background-color', highlight);
  });
}
