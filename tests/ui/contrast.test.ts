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
  test(`컨트롤마다 초점 표시가 배경과 3:1 넘게 다르다: ${name}`, async ({ page }) => {
    await open(page);
    await settled(page);
    const seen = new Set<string>();
    const unseen: string[] = [];
    /** 지금 초점이 있는 컨트롤을 본다. 이미 본 것이면 false. */
    const look = async () => {
      const control = await focusedControl(page);
      if (!control) return true;
      const key = control.name + control.clip.x + control.clip.y;
      if (seen.has(key)) return false;
      seen.add(key);
      const shown = await shoot(page, control.clip);
      await showRings(page, false);
      const hidden = await shoot(page, control.clip);
      await showRings(page, true);
      // 둘레를 도는 1px 선만큼은 달라져야 한다. 슬라이더는 지름 16px인 손잡이에 그린다.
      const needed = control.slider ? 100 : control.size * 2;
      const changed = await page.evaluate(changedPixels, [hidden, shown]);
      if (changed < needed) unseen.push(`${control.name} ${changed}/${Math.round(needed)}`);
      return true;
    };
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press('Tab');
      if (!(await look())) break;
    }
    // 막대 단추와 탭은 하나만 Tab으로 멈추고 나머지는 화살표로 간다.
    for (const button of await page.locator('button[tabindex="-1"]').elementHandles()) {
      await button.evaluate((each) => (each as HTMLElement).focus());
      await look();
    }
    expect(unseen).toEqual([]);
    // 본문만 있는 읽기 화면에는 컨트롤이 없다.
    if (!/^reader-(page|spread)-/.test(name)) expect(seen.size).toBeGreaterThan(0);
  });
}

/**
 * 지금 보이는 글(줄마다 하나)과 컨트롤의 경계. 경계는 테두리나 바탕색이 있는 컨트롤의 네 변이고, 둘 다 없으면
 * 아이콘이다. 누를 수 없는 것은 뺀다.
 */
const visibleParts = (page: Page) =>
  page.evaluate(() => {
    const through = new CSSStyleSheet();
    through.replaceSync('* { pointer-events: auto !important; }');
    document.adoptedStyleSheets = [through];
    const parts: { what: string; needed: number; area: Area }[] = [];
    /** 그 자리에 보이는 요소. 라디오처럼 투명한 컨트롤은 이름표를 덮고 있어도 보이지 않는다. */
    const at = (x: number, y: number) =>
      document.elementsFromPoint(x, y).find((each) => getComputedStyle(each).opacity !== '0');
    const inside = ({ x, y, width, height }: Area) =>
      x >= 0 && y >= 0 && x + width <= innerWidth && y + height <= innerHeight;
    const off = ':disabled, [aria-disabled="true"]';

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement!;
      const sentence = node.textContent!.trim();
      if (!sentence || parent.closest(off)) continue;
      if (parent.closest('label')?.querySelector(':disabled')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const { left, top, right, bottom } of range.getClientRects()) {
        // 가장자리에는 글 뒤의 판과 바탕이 섞인다.
        const [x, y] = [Math.ceil(left) + 1, Math.ceil(top) + 1];
        const [width, height] = [Math.floor(right) - 1 - x, Math.floor(bottom) - 1 - y];
        const area = { x, y, width, height };
        if (width < 4 || height < 4 || !inside(area)) continue;
        if (at(x + width / 2, y + height / 2) !== parent) continue;
        parts.push({ what: `글 ${sentence.slice(0, 40)}`, needed: 4.5, area });
      }
    }

    const clear = (color: string) => /^rgba\(.*, 0\)$/.test(color);
    /** 네 변에 투명하지 않은 테두리가 있는지. */
    const bordered = (style: CSSStyleDeclaration) =>
      (['Top', 'Right', 'Bottom', 'Left'] as const).every(
        (side) => style[`border${side}Width`] !== '0px' && !clear(style[`border${side}Color`]),
      );
    const canvas = getComputedStyle(document.documentElement).backgroundColor;
    const seen = new Set<Element>();
    const edges = (box: Element, painted: boolean) => {
      if (seen.has(box)) return;
      seen.add(box);
      const style = getComputedStyle(box);
      const { left, top, right, bottom } = box.getBoundingClientRect();
      const [center, middle, third] = [
        (left + right) / 2,
        (top + bottom) / 2,
        (2 * left + right) / 3,
      ];
      if (!box.contains(at(center, middle) ?? null)) return;
      const filled = !clear(style.backgroundColor) && style.backgroundColor !== canvas;
      const name = `<${box.outerHTML.slice(1, 90)}`;
      const icon = box.querySelector('svg');
      if (!painted && !filled && !bordered(style)) {
        if (!icon) return;
        const { x, y, width, height } = icon.getBoundingClientRect();
        const area = { x, y, width, height };
        if (inside(area)) parts.push({ what: `아이콘 ${name}`, needed: 3, area });
        return;
      }
      // 변마다 바깥 2px부터 안쪽 4px까지 본다. 스크롤해서 다른 것에 가린 변은 뺀다. 안내 상자는 윗변 가운데에
      // 꼬리가 있다.
      const sides: [string, number, number, Area][] = [
        ['왼쪽', left + 1, middle, { x: left - 2, y: middle - 1, width: 6, height: 2 }],
        ['오른쪽', right - 1, middle, { x: right - 4, y: middle - 1, width: 6, height: 2 }],
        ['위', third, top + 1, { x: third - 1, y: top - 2, width: 2, height: 6 }],
        ['아래', third, bottom - 1, { x: third - 1, y: bottom - 4, width: 2, height: 6 }],
      ];
      // 슬라이더의 위아래는 손잡이가 있는 데만 있다.
      for (const [side, x, y, area] of sides.slice(0, box.matches('[type="range"]') ? 2 : 4)) {
        area.x = Math.round(area.x);
        area.y = Math.round(area.y);
        if (!inside(area) || !box.contains(at(x, y) ?? null)) continue;
        parts.push({ what: `${side} 경계 ${name}`, needed: 3, area });
      }
    };
    for (const control of document.querySelectorAll('button, input, select, textarea')) {
      if (control.closest(off) || !control.checkVisibility({ visibilityProperty: true })) continue;
      const transparent = getComputedStyle(control).opacity === '0';
      const box = transparent ? control.closest('label')! : control;
      edges(box, !transparent && control.matches('input'));
      // 단계 단추와 고르기 칸은 묶음에 테두리가 있다.
      const group = box.parentElement!;
      if (bordered(getComputedStyle(group))) edges(group, false);
    }
    document.adoptedStyleSheets = [];
    return parts;
  });

/** 스크롤하는 칸을 한 화면씩 내린다. 더 내릴 곳이 없으면 false. */
const scrollOn = (page: Page) =>
  page.evaluate(async () => {
    let moved = false;
    for (const each of [document.scrollingElement!, ...document.querySelectorAll('*')]) {
      if (
        each !== document.scrollingElement &&
        !/auto|scroll/.test(getComputedStyle(each).overflowY)
      )
        continue;
      const from = each.scrollTop;
      each.scrollTo({ top: from + each.clientHeight * 0.8, behavior: 'instant' });
      moved ||= each.scrollTop !== from;
    }
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return moved;
  });

for (const { name, open } of allContrastCases) {
  test(`글은 4.5:1, 컨트롤의 경계는 3:1 넘게 바탕과 다르다: ${name}`, async ({ page }) => {
    await open(page);
    await settled(page);
    const faint = new Set<string>();
    let count = 0;
    // 라이선스 고지처럼 아주 긴 글은 앞부분만 본다.
    for (let i = 0; i < 6; i += 1) {
      const parts = await visibleParts(page);
      const png = (await page.screenshot({ animations: 'disabled' })).toString('base64');
      const ratios = await page.evaluate(contrasts, { png, areas: parts.map(({ area }) => area) });
      parts.forEach(({ what, needed }, i) => {
        if (ratios[i] < needed) faint.add(`${what} ${ratios[i].toFixed(2)}`);
      });
      count += parts.length;
      if (!(await scrollOn(page))) break;
      await settled(page);
    }
    expect([...faint]).toEqual([]);
    expect(count).toBeGreaterThan(0);
  });
}

/** 지금 대비 테마의 시스템 색. */
const systemColor = (page: Page, name: string) =>
  page.evaluate((name) => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = name;
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  }, name);

for (const { name, open } of allContrastCases.filter(({ screen }) => screen === 'reader-toc')) {
  test(`고른 탭과 켜진 막대 단추가 색 하나로만 구별되지 않는다: ${name}`, async ({ page }) => {
    await open(page);
    const highlight = await systemColor(page, 'Highlight');
    const tab = (title: string) => page.getByRole('tab', { name: title });
    await expect(tab('목차')).toHaveCSS('border-bottom-color', highlight);
    await expect(tab('검색')).toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)');

    const bar = page.getByRole('toolbar', { includeHidden: true });
    const button = (title: string) =>
      bar.getByRole('button', { name: title, exact: true, includeHidden: true });
    await expect(button('목차')).toHaveCSS('background-color', highlight);
    await expect(button('검색')).not.toHaveCSS('background-color', highlight);
  });
}

for (const { name, open } of allContrastCases.filter(({ screen }) => screen === 'components')) {
  test(`끝 값의 단계 단추는 초점이 있어도 누를 수 없는 것으로 보인다: ${name}`, async ({
    page,
  }) => {
    await open(page);
    const button = page.locator('.steps button[aria-disabled="true"]').first();
    await button.focus();
    await expect(button).toHaveCSS('color', await systemColor(page, 'GrayText'));
    await expect(button).toHaveCSS('opacity', '1');
  });
}
