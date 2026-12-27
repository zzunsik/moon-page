// 설정에서 여는 단축키 목록(#226, docs/DESIGN.md 7.3·8절).
import type { Locator, Page } from '@playwright/test';
import { openBook, press, spot } from './reading';
import { expect, settled, test } from './screens';

const list = (page: Page) => page.getByRole('dialog', { name: '단축키', exact: true });
const sheet = (page: Page) => page.getByRole('heading', { name: '보기 설정' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const opener = (page: Page) => button(page, '단축키 보기');
/** 목록의 닫기는 둘이다. 처음 것은 오른쪽 위에, 다음 것은 바닥에 있다. */
const close = (page: Page) => list(page).getByRole('button', { name: '닫기', exact: true });
const content = (dialog: Locator) =>
  dialog.evaluate((element: HTMLElement) => element.innerText.replace(/\s+/g, ' ').trim());

const places = {
  서재: async (page: Page) => {
    await page.goto('/app.html?library=6');
    await expect(button(page, '이어 읽기')).toBeFocused();
    await button(page, '설정').click();
  },
  '읽기 화면': async (page: Page) => {
    await openBook(page, 'short');
    await page.keyboard.press('Control+,');
  },
};

for (const [size, width, height] of [
  ['넓은 창', 1280, 720],
  ['작은 창', 800, 600],
] as const) {
  for (const [place, openSheet] of Object.entries(places)) {
    test.describe(`${place}, ${size}`, () => {
      test.use({ viewport: { width, height } });

      test('F1과 같은 목록을 열고, 어떻게 닫아도 누른 단추로 돌아온다', async ({ page }) => {
        await openSheet(page);
        await expect(sheet(page)).toBeVisible();
        await page.keyboard.press('F1');
        await expect(list(page)).toBeVisible();
        const expected = await content(list(page));
        await page.keyboard.press('Escape');
        await expect(list(page)).toHaveCount(0);

        const ways: [string, () => Promise<void>][] = [
          ['Esc', () => page.keyboard.press('Escape')],
          ['오른쪽 위 닫기', () => close(page).first().click()],
          ['바닥의 닫기', () => close(page).last().click()],
        ];
        for (const [way, shut] of ways) {
          await expect(opener(page), way).toBeVisible();
          await opener(page).click();
          await expect(list(page)).toBeVisible();
          await expect(close(page).first(), way).toBeFocused();
          expect(await content(list(page)), way).toBe(expected);
          await shut();
          await expect(list(page), way).toHaveCount(0);
          await expect(sheet(page), way).toBeVisible();
          await expect(opener(page), way).toBeFocused();
        }

        await page.keyboard.press('Escape');
        await expect(sheet(page)).toHaveCount(0);
      });
    });
  }
}

for (const key of ['Enter', 'Space']) {
  test(`단추를 ${key}로 누르고 있어도 목록이 열린 채로 있다`, async ({ page }) => {
    await places['서재'](page);
    await expect(opener(page)).toBeVisible();
    await opener(page).focus();
    await page.keyboard.down(key);
    // Enter는 누를 때, Space는 뗄 때 단추가 눌린다.
    if (key === 'Enter') await expect(close(page).first()).toBeFocused();
    for (let i = 0; i < 5; i += 1) await page.keyboard.down(key);
    await page.keyboard.up(key);
    await settled(page);
    await expect(list(page)).toHaveCount(1);
    await expect(close(page).first()).toBeFocused();
  });
}

test('목록이 떠 있을 때 F1을 눌러도 하나만 떠 있다', async ({ page }) => {
  await places['서재'](page);
  await expect(opener(page)).toBeVisible();
  await opener(page).click();
  await expect(list(page)).toBeVisible();
  await page.keyboard.press('F1');
  await settled(page);
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
});

test('시트가 열린 채 F1로 열고 닫으면 누르기 전의 초점으로 돌아온다', async ({ page }) => {
  await places['서재'](page);
  await button(page, '글자 크게').focus();
  await page.keyboard.press('F1');
  await expect(list(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list(page)).toHaveCount(0);
  await expect(button(page, '글자 크게')).toBeFocused();
});

test('설정을 읽지 못했을 때도 연다', async ({ page }) => {
  await page.goto('/app.html?settings_get=internal');
  const failed = page.getByRole('dialog');
  await expect(failed).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(failed).toHaveCount(0);
  await button(page, '설정').click();
  await expect(page.getByText('설정을 불러오지 못했습니다.')).toBeVisible();
  await expect(opener(page)).toBeVisible();
  await opener(page).click();
  await expect(list(page)).toBeVisible();
  await expect(close(page).first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(list(page)).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
});

test('읽기 화면에서 목록이 떠 있는 동안 본문이 넘어가지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await places['읽기 화면'](page);
  await expect(opener(page)).toBeVisible();
  await opener(page).click();
  await expect(list(page)).toBeVisible();
  const before = await spot(page);
  for (const key of ['PageDown', 'ArrowRight', 'End', 'Control+End']) {
    await page.keyboard.press(key);
  }
  await expect(list(page)).toBeVisible();
  // 목록과 시트를 닫은 뒤에도 그 자리이고, 그때부터는 같은 키로 넘어간다.
  await page.keyboard.press('Escape');
  await expect(list(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  await settled(page);
  expect(await spot(page)).toBe(before);
  await press(page, 'PageDown');
});
