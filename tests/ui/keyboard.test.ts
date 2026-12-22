import { expect, openScreen, screens, test } from './screens';

const [, components] = screens;

test('Tab 순서가 화면 순서와 같고 도구 막대에는 한 번만 멈춘다', async ({ page }) => {
  await openScreen(page, components);

  const order: string[] = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    order.push(
      await page.evaluate(() => {
        const element = document.activeElement as HTMLButtonElement | HTMLInputElement;
        return element.labels?.[0]?.textContent?.trim() || element.textContent!.trim();
      }),
    );
  }

  expect(order).toEqual([
    '서재',
    '이어 읽기',
    '파일 열기',
    '닫기',
    '줄 간격',
    '최대 줄 길이',
    'OS 따르기',
    '첫 줄 들여쓰기',
  ]);
});

test('도구 막대 안에서는 화살표로 옮기고, 다시 들어오면 마지막 단추로 온다', async ({ page }) => {
  await openScreen(page, components);
  const button = (name: string) => page.getByRole('button', { name, exact: true });

  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowLeft');
  await expect(button('설정')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(button('목차')).toBeFocused();

  await page.keyboard.press('Tab');
  await expect(button('이어 읽기')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(button('목차')).toBeFocused();
});

test('키보드로 옮긴 포커스가 2px 강조색 선으로 보인다', async ({ page }) => {
  await openScreen(page, components, { theme: 'light' });
  const accent = 'rgb(154, 74, 46)';

  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveCSS('outline', `2px solid ${accent}`);
  await expect(page.locator(':focus')).toHaveCSS('outline-offset', '2px');

  // 마우스로 누르면 표시하지 않는다.
  await page.getByRole('button', { name: '파일 열기' }).click();
  await expect(page.locator(':focus')).toHaveCSS('outline-style', 'none');
});

test('슬라이더를 화살표와 Home·End로 바꾼다', async ({ page }) => {
  await openScreen(page, components);
  const slider = page.getByRole('slider', { name: '최대 줄 길이' });

  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', '39자');
  await expect(page.getByText('39자')).toBeVisible();
  await page.keyboard.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext', '50자');
  await page.keyboard.press('Home');
  await expect(slider).toHaveAttribute('aria-valuetext', '30자');
});

test('스위치를 Space로 켜고 끈다', async ({ page }) => {
  await openScreen(page, components);
  const toggle = page.getByRole('switch', { name: 'OS 따르기' });

  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).toBeChecked();
  await page.keyboard.press('Space');
  await expect(toggle).not.toBeChecked();
});
