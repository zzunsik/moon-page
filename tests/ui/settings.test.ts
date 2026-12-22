import type { Page } from '@playwright/test';
import { expect, test } from './screens';

// docs/DESIGN.md 3.1절의 --bg와 --fg, 3.4절의 처음 사용자 색
const light = 'rgb(251, 248, 241)';
const dark = 'rgb(30, 27, 23)';
const sepia = 'rgb(241, 231, 208)';
const custom = 'rgb(232, 238, 233)';
const customText = 'rgb(34, 48, 42)';
const lightText = 'rgb(43, 38, 32)';

const html = (page: Page) => page.locator('html');
const theme = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });
const followOs = (page: Page) => page.getByRole('switch', { name: 'OS 따르기' });
const warning = (page: Page) =>
  page.getByText('글자와 바탕의 대비가 낮아 읽기 어려울 수 있습니다.');
const opener = (page: Page) => page.getByRole('button', { name: '설정', exact: true });

/** 저장돼 있던 설정으로 앱을 연다. */
async function start(page: Page, settings: object = {}, query: Record<string, string> = {}) {
  const params = new URLSearchParams({ settings: JSON.stringify(settings), ...query });
  await page.goto(`/app.html?${params}`);
  await expect(page.getByText('버전 9.8.7')).toBeVisible();
}

async function openSheet(page: Page, settings: object = {}, query: Record<string, string> = {}) {
  await start(page, settings, query);
  await opener(page).click();
  await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
}

const saved = async (page: Page) =>
  JSON.parse((await html(page).getAttribute('data-saved')) ?? 'null');

/** 색 고르기 창에서 고른 것처럼 값을 바꾼다. */
const setColor = (page: Page, label: string, color: string) =>
  page.getByLabel(label, { exact: true }).fill(color);

test.describe('시작할 때', () => {
  test('저장된 테마로 뜨고 OS가 바뀌어도 그대로다', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await start(page, { 'theme.name': 'sepia', 'theme.follow_os': false });
    await expect(html(page)).toHaveCSS('background-color', sepia);

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html(page)).toHaveCSS('background-color', sepia);
  });

  test('저장된 사용자 색으로 뜬다', async ({ page }) => {
    await start(page, {
      'theme.name': 'custom',
      'theme.follow_os': false,
      'theme.custom': { background: '#102030', text: '#e0e8f0' },
    });
    await expect(html(page)).toHaveCSS('background-color', 'rgb(16, 32, 48)');
    await expect(html(page)).toHaveCSS('color', 'rgb(224, 232, 240)');
    await expect(html(page)).toHaveCSS('color-scheme', 'dark');
  });

  test('저장소를 열지 못하면 기본 테마로 뜨고 알린다', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await start(page, {}, { settings_get: 'db_corrupt' });
    const dialog = page.getByRole('dialog', { name: '저장된 데이터가 손상되었습니다.' });
    await expect(dialog).toBeVisible();
    await expect(html(page)).toHaveCSS('background-color', dark);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await opener(page).click();
    await expect(page.getByText('설정을 불러오지 못했습니다.')).toBeVisible();
  });
});

test('OS가 바뀌면 고른 짝으로 바로 바뀐다', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openSheet(page);
  await page.getByLabel('밝을 때').selectOption('세피아');
  await expect(html(page)).toHaveCSS('background-color', sepia);
  expect(await saved(page)).toEqual({ 'theme.light_pair': 'sepia' });
  await page.getByLabel('어두울 때').selectOption('사용자 색');
  await expect.poll(() => saved(page)).toEqual({ 'theme.dark_pair': 'custom' });
  await expect(html(page)).toHaveCSS('background-color', sepia);

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html(page)).toHaveCSS('background-color', custom);
  await expect(html(page)).toHaveCSS('color', customText);
  await expect(theme(page, '사용자 색')).toBeChecked();

  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html(page)).toHaveCSS('background-color', sepia);
  await expect(theme(page, '세피아')).toBeChecked();
});

test('타일을 고르면 바로 바뀌고 OS 따르기가 꺼진다', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openSheet(page);
  await expect(theme(page, '밝게')).toBeChecked();
  await expect(followOs(page)).toBeChecked();

  await theme(page, '어둡게').check();
  await expect(html(page)).toHaveCSS('background-color', dark);
  await expect(page.getByRole('complementary', { name: '보기 설정' })).toHaveCSS(
    'background-color',
    'rgb(42, 38, 33)',
  );
  await expect(followOs(page)).not.toBeChecked();
  await expect(page.getByLabel('밝을 때')).toBeHidden();
  expect(await saved(page)).toEqual({ 'theme.name': 'dark', 'theme.follow_os': false });
});

test('OS 따르기를 끄면 보이던 테마에 머물고, 켜면 OS에 맞춘다', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openSheet(page);
  await expect(html(page)).toHaveCSS('background-color', dark);

  await followOs(page).uncheck();
  await expect.poll(() => saved(page)).toEqual({ 'theme.name': 'dark', 'theme.follow_os': false });
  await expect(html(page)).toHaveCSS('background-color', dark);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html(page)).toHaveCSS('background-color', dark);

  await followOs(page).check();
  await expect(html(page)).toHaveCSS('background-color', light);
});

test('낮은 대비를 경고하지만 막지 않고, 기본 색으로 되돌린다', async ({ page }) => {
  await openSheet(page);
  await theme(page, '사용자 색').check();
  await expect(html(page)).toHaveCSS('background-color', custom);
  await expect(page.getByText('11.70:1')).toBeVisible();
  await expect(warning(page)).toBeHidden();

  await setColor(page, '글자색', '#c0c8c2');
  await expect(warning(page)).toBeVisible();
  await expect(html(page)).toHaveCSS('color', 'rgb(192, 200, 194)');
  await expect
    .poll(() => saved(page))
    .toEqual({ 'theme.custom': { background: '#e8eee9', text: '#c0c8c2' } });
  // 본문 글자가 안 보여도 시트는 읽힌다.
  await expect(page.getByRole('heading', { name: '보기 설정' })).toHaveCSS('color', lightText);

  await page.getByRole('button', { name: '기본 색으로 되돌리기' }).click();
  await expect(warning(page)).toBeHidden();
  await expect(html(page)).toHaveCSS('color', customText);
  await expect(page.getByLabel('글자색', { exact: true })).toHaveValue('#22302a');
  expect(await saved(page)).toEqual({ 'theme.custom': null });
});

test('색을 끄는 동안에는 저장하지 않고 화면에만 보인다', async ({ page }) => {
  await openSheet(page, { 'theme.name': 'custom', 'theme.follow_os': false });
  await page.getByLabel('바탕색', { exact: true }).evaluate((input: HTMLInputElement) => {
    input.value = '#ffeedd';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(html(page)).toHaveCSS('background-color', 'rgb(255, 238, 221)');
  expect(await saved(page)).toBeNull();
});

test('다른 테마로 바꾸면 사용자 색이 남지 않는다', async ({ page }) => {
  await openSheet(page, { 'theme.name': 'custom', 'theme.follow_os': false });
  await expect(html(page)).toHaveCSS('background-color', custom);
  await theme(page, '밝게').check();
  await expect(html(page)).toHaveCSS('background-color', light);
  await expect(html(page)).toHaveCSS('color', lightText);
});

test('저장하지 못하면 알리고 컨트롤과 화면이 저장된 값으로 돌아간다', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openSheet(page, {}, { settings_set: 'internal' });
  const dialog = page.getByRole('dialog', { name: '예상하지 못한 문제가 생겼습니다.' });

  for (const change of [
    () => theme(page, '어둡게').click(),
    () => followOs(page).click(),
    () => page.getByLabel('밝을 때').selectOption('세피아'),
  ]) {
    await change();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(theme(page, '밝게')).toBeChecked();
    await expect(followOs(page)).toBeChecked();
    await expect(page.getByLabel('밝을 때')).toHaveValue('light');
    await expect(html(page)).toHaveCSS('background-color', light);
    // 오류 대화 상자의 Esc가 시트까지 닫지 않는다.
    await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
  }
});

test('대비 테마에서는 사용자 색보다 시스템 색이 이긴다', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'light' });
  await openSheet(page, { 'theme.name': 'custom', 'theme.follow_os': false });
  const system = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.cssText = 'background: Canvas; color: Highlight';
    const { backgroundColor, color } = getComputedStyle(probe);
    probe.remove();
    return { canvas: backgroundColor, highlight: color };
  });
  await expect(html(page)).toHaveCSS('background-color', system.canvas);
  const tile = page.locator('label', { has: theme(page, '사용자 색') });
  await expect(tile).toHaveCSS('border-top-color', system.highlight);
  // 타일은 forced-color-adjust를 끄므로 브라우저가 색을 바꿔 주지 않는다. 토큰이 시스템 색이어야 한다.
  await expect(tile.getByText('가', { exact: true })).toHaveCSS('background-color', system.canvas);
});

test.describe('키보드', () => {
  const focused = (page: Page) =>
    page.evaluate(() => {
      const element = document.activeElement as HTMLInputElement;
      return (
        element.getAttribute('aria-label') ??
        (element.labels?.[0]?.textContent || element.textContent)!.replace(/^\s*가/, '').trim()
      );
    });

  test('시트를 열면 초점이 안으로 가고 순서대로 돈 뒤 Esc로 연 단추에 돌아온다', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await start(page, { 'theme.dark_pair': 'custom' });
    await page.keyboard.press('Tab');
    await expect(opener(page)).toBeFocused();
    await page.keyboard.press('Enter');

    const order = [await focused(page)];
    const rings = [await page.locator(':focus').evaluate((e) => getComputedStyle(e).outline)];
    for (let i = 0; i < 7; i++) {
      await page.keyboard.press('Tab');
      order.push(await focused(page));
      // 라디오는 투명하고, 포커스 표시는 그것을 감싼 타일에 그린다.
      rings.push(
        await page.locator(':focus').evaluate((element) => {
          const radio = (element as HTMLInputElement).type === 'radio';
          return getComputedStyle(radio ? element.closest('label')! : element).outline;
        }),
      );
    }
    expect(order).toEqual([
      '닫기',
      '밝게',
      'OS 따르기',
      '밝을 때',
      '어두울 때',
      '바탕색',
      '글자색',
      '기본 색으로 되돌리기',
    ]);
    expect(rings).toEqual(order.map(() => '2px solid rgb(154, 74, 46)'));

    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: '보기 설정' })).toBeHidden();
    await expect(opener(page)).toBeFocused();
  });

  test('화살표로 테마를 고른다', async ({ page }) => {
    await openSheet(page, { 'theme.follow_os': false });
    await theme(page, '밝게').focus();
    await page.keyboard.press('ArrowRight');
    await expect(theme(page, '어둡게')).toBeChecked();
    await expect(theme(page, '어둡게')).toBeFocused();
    await expect(html(page)).toHaveCSS('background-color', dark);
  });
});

test('작은 창에서는 시트가 본문을 덮고 초점이 밖으로 나가지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await openSheet(page, { 'theme.follow_os': false });
  const sheet = page.getByRole('dialog', { name: '보기 설정' });
  await expect(sheet).toHaveAttribute('aria-modal', 'true');
  expect(await sheet.boundingBox()).toMatchObject({ x: 420, width: 380 });
  // 본문은 비키지 않는다.
  expect(await page.locator('main').boundingBox()).toMatchObject({ x: 0, width: 800 });

  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    const outside = await page.evaluate(
      () => document.activeElement !== document.body && !document.activeElement!.closest('aside'),
    );
    expect(outside).toBe(false);
  }

  await sheet.getByRole('button', { name: '닫기' }).click();
  await expect(sheet).toBeHidden();
  await expect(opener(page)).toBeFocused();
});

test('보통 창에서는 본문이 비켜 시트 옆에 보인다', async ({ page }) => {
  await openSheet(page);
  expect(await page.locator('main').boundingBox()).toMatchObject({ x: 0, width: 580 });
});
