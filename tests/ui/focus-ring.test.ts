// 오른쪽 패널에서 초점을 옮기면 초점 표시가 네 변 모두 보인다(#236).
import type { Page } from '@playwright/test';
import { expect, test } from './screens';

/** 초점이 있는 컨트롤의 이름과, 초점 표시가 보이는 자리의 네 변에서 떨어진 px. 잘린 변은 음수다. */
const ring = (page: Page) =>
  page.evaluate(() => {
    const focused = document.activeElement as HTMLInputElement;
    const panel = document.querySelector('aside')!;
    // 라디오는 감싼 줄이나 타일에 표시를 그린다. 슬라이더는 칸 안의 손잡이에 그리므로 칸이 다 보이면 된다.
    const drawn = [focused, focused.closest('label')].find(
      (element) => element && getComputedStyle(element).outlineStyle === 'solid',
    );
    const { outlineOffset, outlineWidth } = getComputedStyle(drawn ?? focused);
    const reach = drawn ? parseFloat(outlineOffset) + parseFloat(outlineWidth) : 0;
    const box = (drawn ?? focused).getBoundingClientRect();
    const around = panel.getBoundingClientRect();
    const footer = panel.querySelector('footer');
    const inFooter = footer?.contains(focused);
    const floor = footer && !inFooter ? footer.getBoundingClientRect().top : around.bottom;
    // 0.1px에 못 미치는 차이는 소수 계산에서 생긴다.
    const round = (value: number) => Math.round(value * 10) / 10;
    return {
      name: focused.ariaLabel || focused.labels?.[0]?.textContent.trim() || focused.textContent,
      drawn: drawn !== undefined || focused.type === 'range',
      top: round(box.top - reach - Math.max(around.top, 0)),
      bottom: round(Math.min(floor, innerHeight) - box.bottom - reach),
      left: round(box.left - reach - around.left),
      right: round(around.right - box.right - reach),
    };
  });

const settings = { opener: '설정', last: '기본값으로 되돌리기' };
const shelf = '/app.html?library=6';

for (const { name, path, opener, last, scale, height } of [
  { name: '서재의 설정 시트', path: shelf, ...settings, scale: 200, height: 400 },
  { name: '서재의 설정 시트', path: shelf, ...settings, scale: 100, height: 600 },
  {
    name: '읽기 화면의 설정 시트',
    path: '/app.html?book=short',
    ...settings,
    scale: 200,
    height: 600,
  },
  {
    name: '책 정보',
    path: shelf,
    opener: '달빛 정류장 책 정보',
    last: '서재에서 빼기',
    scale: 200,
    height: 400,
  },
  {
    name: '작품 정보',
    path: `${shelf}&works`,
    opener: '소금바람 연대기 작품 정보',
    last: '묶음 풀기',
    scale: 200,
    height: 450,
  },
]) {
  test(`위로 가도 아래로 가도 초점 표시의 네 변이 보인다: ${name}, ${scale}%, 높이 ${height}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 800, height });
    await page.goto(path);
    if (path.includes('book=')) {
      await expect(page.locator('[data-seg]').first()).toBeAttached();
      await page.keyboard.press('Control+,');
    } else {
      await page.getByRole('button', { name: opener, exact: true }).click();
    }
    const panel = page.locator('aside');
    await expect(panel).toBeVisible();
    await page.evaluate((scale) => {
      document.documentElement.style.fontSize = `${scale}%`;
    }, scale);
    await page.evaluate(() => document.fonts.ready);

    const wrong: object[] = [];
    /** `key`를 눌러 `end`까지 가며 지난 컨트롤의 수. 초점 표시가 없거나 잘린 것은 모은다. */
    const walk = async (key: string, end: string) => {
      for (let steps = 1; steps <= 40; steps += 1) {
        await page.keyboard.press(key);
        const seen = await ring(page);
        const { drawn, top, bottom, left, right } = seen;
        if (!drawn || Math.min(top, bottom, left, right) < 0) wrong.push({ key, ...seen });
        if (seen.name?.trim() === end) return steps;
      }
      throw new Error(`${key}로 "${end}"까지 가지 못했다`);
    };

    await panel.getByRole('button', { name: last, exact: true }).focus();
    const up = await walk('Shift+Tab', '닫기');
    expect(up).toBeGreaterThan(3);
    expect(await walk('Tab', last)).toBe(up);
    expect(wrong).toEqual([]);
  });
}

test('화살표로 글꼴을 위아래로 골라도 초점 표시의 네 변이 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 400 });
  await page.goto(`${shelf}&fonts=6`);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await page.evaluate(() => document.fonts.ready);

  const fonts = page.getByRole('radiogroup').first().getByRole('radio');
  const count = await fonts.count();
  expect(count).toBeGreaterThan(6);
  await fonts.first().focus();
  const wrong: object[] = [];
  for (const key of ['ArrowDown', 'ArrowUp']) {
    for (let i = 1; i < count; i += 1) {
      await page.keyboard.press(key);
      const seen = await ring(page);
      const { drawn, top, bottom, left, right } = seen;
      if (!drawn || Math.min(top, bottom, left, right) < 0) wrong.push({ key, ...seen });
    }
    await expect(key === 'ArrowDown' ? fonts.last() : fonts.first()).toBeFocused();
  }
  expect(wrong).toEqual([]);
});
