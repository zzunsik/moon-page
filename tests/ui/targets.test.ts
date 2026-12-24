import type { Page } from '@playwright/test';
import { allScreens, expect, openScreen, screens, settled, test } from './screens';

// 누르는 대상은 24×24 CSS px 이상이다(NF-A11Y-10). axe의 target-size는 작아도 옆과 떨어져 있으면
// 통과시키므로 여기서 크기를 잰다. 크기는 테마와 상관없어 하나만 본다.

/** 누르는 대상의 최소 크기(CSS px). */
const MIN = 24;

/** 작거나 다른 요소에 가린 대상과, 본 대상의 수. */
const checkTargets = (page: Page) =>
  page.evaluate((min) => {
    const kinds =
      'button, a[href], input, select, textarea, summary, [role="button"], [tabindex="0"]';
    // 대화 상자가 겹치면 나중 것이 위에 있다.
    const modal = [...document.querySelectorAll('dialog:modal')].at(-1);
    const targets = [...document.querySelectorAll<HTMLElement>(kinds)].filter(
      (each) =>
        each.checkVisibility({ visibilityProperty: true }) &&
        !each.closest('[inert]') &&
        !(each as HTMLButtonElement).disabled &&
        (!modal || modal.contains(each)),
    );
    const problems = targets.flatMap((target) => {
      // 이름표를 눌러도 되는 컨트롤은 컨트롤을 품은 이름표까지가 누르는 영역이다.
      const label = target.closest('label');
      const area = label ?? target;
      area.scrollIntoView({ block: 'center' });
      const { x, y, width, height } = area.getBoundingClientRect();
      const name = `<${target.outerHTML.slice(1, 120)}`;
      if (width < min || height < min) return [`${name} ${width}×${height}`];
      // 가운데의 24×24 영역을 눌렀을 때 그 대상이 눌려야 한다. 모서리는 둥글 수 있어 변의 가운데를 본다.
      // 자리는 px의 소수점까지 있어 변에서 1px 안쪽을 누른다.
      const [cx, cy, half] = [x + width / 2, y + height / 2, min / 2 - 1];
      const missed = [
        [cx - half, cy],
        [cx + half, cy],
        [cx, cy - half],
        [cx, cy + half],
      ].filter(([px, py]) => !area.contains(document.elementFromPoint(px, py)));
      return missed.length === 0 ? [] : [`${name} 다른 요소가 가린다`];
    });
    return { count: targets.length, problems };
  }, MIN);

for (const screen of allScreens) {
  test(`누르는 대상이 24px 이상이다: ${screen.name}`, async ({ page }) => {
    await openScreen(page, screen, { theme: 'light' });
    await settled(page);
    const { count, problems } = await checkTargets(page);
    expect(problems).toEqual([]);
    // 본문만 있는 읽기 화면에는 누르는 대상이 없다.
    if (!screen.name.startsWith('reader-')) expect(count).toBeGreaterThan(0);
  });
}

// 작거나 가린 대상을 정말 잡는지 본다.
const breaks = {
  '23px로 줄이면': [
    (button: HTMLElement) => Object.assign(button.style, { minHeight: 0, height: '23px' }),
    / 36×23$/,
  ],
  '다른 요소가 덮으면': [
    (button: HTMLElement) => {
      const cover = document.createElement('i');
      const { left, top } = button.getBoundingClientRect();
      Object.assign(cover.style, { position: 'fixed', width: '14px', height: '60px' });
      Object.assign(cover.style, { left: `${left}px`, top: `${top - 10}px`, zIndex: 9 });
      button.parentElement!.append(cover);
    },
    /다른 요소가 가린다$/,
  ],
} as const;
for (const [name, [change, problem]] of Object.entries(breaks)) {
  test(`${name} 실패한다`, async ({ page }) => {
    await openScreen(page, screens[0], { theme: 'light' });
    await page
      .getByRole('button', { name: '설정', exact: true })
      .evaluate(change as (button: HTMLElement) => void);
    const { problems } = await checkTargets(page);
    expect(problems).toEqual([expect.stringMatching(problem)]);
  });
}
