import type { Page } from '@playwright/test';
import { expect, test } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const ran = (page: Page) => page.locator('html').getAttribute('data-ran');

async function open(page: Page, query: string) {
  await page.goto(`/app.html?${query}`);
  await expect(page.getByText('버전 9.8.7')).toBeVisible();
}

/** Tab을 누를 때마다 초점이 있는 단추의 이름. 앱 밖(브라우저)으로 나간 것은 빈 문자열이다. */
async function tabOrder(page: Page, presses: number) {
  const order: string[] = [];
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press('Tab');
    order.push(
      await page.evaluate(() =>
        document.activeElement === document.body ? '' : document.activeElement!.textContent!.trim(),
      ),
    );
  }
  return order;
}

test('오류 대화 상자는 제목과 할 일을 읽어 주고 초점이 주 단추에 있다', async ({ page }) => {
  await open(page, 'error=file_locked');

  const dialog = page.getByRole('dialog', { name: '다른 프로그램이 파일을 쓰고 있습니다.' });
  await expect(dialog).toHaveAccessibleDescription('그 프로그램을 닫고 다시 시도하세요.');
  await expect(button(page, '다시 시도')).toBeFocused();
  // 뒤 화면으로는 가지 않는다.
  expect(await tabOrder(page, 4)).toEqual(['', '닫기', '문제 보고서 복사', '다시 시도']);
});

for (const [code, name, action] of [
  ['file_not_found', '파일 다시 찾기', 'relocate'],
  ['file_locked', '다시 시도', 'retry'],
  ['file_changed', '다시 열기', 'reopen'],
  ['db_corrupt', '데이터 폴더 열기', 'open_data_folder'],
] as const) {
  test(`주 단추를 누르면 대화 상자를 닫고 그 일을 한다: ${code}`, async ({ page }) => {
    await open(page, `error=${code}`);
    await expect(button(page, name)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await ran(page)).toBe(action);
  });
}

test('다시 할 일이 없는 오류는 닫기가, 원인을 모르는 오류는 보고서 복사가 주 단추다', async ({
  page,
}) => {
  await open(page, 'error=not_text');
  await expect(button(page, '닫기')).toBeFocused();
  await open(page, 'error=internal');
  await expect(button(page, '문제 보고서 복사')).toBeFocused();
});

test('Esc로 닫으면 아무 일도 하지 않고 뒤 화면을 쓸 수 있다', async ({ page }) => {
  await open(page, 'error=file_locked&recovered');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await ran(page)).toBeNull();

  await button(page, '닫기').click();
  await expect(page.getByText('예기치 않게 종료되었습니다.')).toHaveCount(0);
});

/** 앞 대화 상자의 close 이벤트까지 처리되기를 기다린다. 이벤트는 닫은 뒤 다음 작업으로 온다. */
const settle = (page: Page) => page.evaluate(() => new Promise((done) => setTimeout(done, 50)));

test('주 단추를 누르면 뒤에 기다리던 오류가 이어서 뜬다', async ({ page }) => {
  await open(page, 'error=file_locked&next=internal');
  await button(page, '다시 시도').click();
  await settle(page);

  await expect(page.getByRole('dialog')).toHaveAccessibleName('예상하지 못한 문제가 생겼습니다.');
  await expect(button(page, '문제 보고서 복사')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

for (const [how, close] of [
  ['Esc', (page: Page) => page.keyboard.press('Escape')],
  ['닫기', (page: Page) => button(page, '닫기').click()],
] as const) {
  test(`아무 일도 하지 않고 닫아도 뒤에 기다리던 오류가 이어서 뜬다: ${how}`, async ({ page }) => {
    await open(page, 'error=file_locked&next=internal');
    await expect(button(page, '다시 시도')).toBeFocused();
    await close(page);

    await expect(page.getByRole('dialog')).toHaveAccessibleName('예상하지 못한 문제가 생겼습니다.');
    await expect(button(page, '문제 보고서 복사')).toBeFocused();
    expect(await ran(page)).toBeNull();
  });
}

for (const when of ['sync', 'microtask']) {
  test(`주 단추가 한 일이 같은 오류로 곧바로 실패하면 다시 뜬다: ${when}`, async ({ page }) => {
    await open(page, `error=file_locked&again=${when}`);
    await button(page, '다시 시도').click();
    await settle(page);

    await expect(button(page, '다시 시도')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test(`띠의 주 단추가 한 일이 같은 오류로 곧바로 실패하면 다시 뜬다: ${when}`, async ({
    page,
  }) => {
    await open(page, `error=network_unavailable&background&recovered&again=${when}`);
    const failed = page.getByText('업데이트를 확인하지 못했습니다.');
    await button(page, '다시 시도').click();
    await settle(page);

    expect(await ran(page)).toBe('retry');
    await expect(failed).toHaveCount(1);
    await button(page, '다시 시도').click();
    await expect(failed).toHaveCount(0);
    await expect(page.getByText('예기치 않게 종료되었습니다.')).toBeVisible();
  });
}

/**
 * 대화 상자가 닫히자마자, close 이벤트가 오기 전에 같은 오류가 다시 나게 한다.
 *
 * open 속성이 빠진 것을 보는 MutationObserver는 close 이벤트보다 먼저 불린다.
 */
const failAgainOnClose = (page: Page) =>
  page.evaluate(() => {
    const dialog = document.querySelector('dialog')!;
    const order: string[] = [];
    dialog.addEventListener('close', () => order.push('close'));
    new MutationObserver((_, observer) => {
      observer.disconnect();
      order.push('again');
      const select = document.querySelector('select')!;
      select.value = 'sepia';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      setTimeout(() => (document.documentElement.dataset.order = order.join()), 50);
    }).observe(dialog, { attributeFilter: ['open'] });
  });

/** 대화 상자 안의 단추. 설정 시트에도 [닫기]가 있다. */
const dialogButton = (page: Page, name: string) =>
  page.getByRole('dialog').getByRole('button', { name, exact: true });

/** 설정을 저장하지 못해 대화 상자가 뜬 화면. */
async function failToSave(page: Page, code: string) {
  await open(page, `settings={}&settings_set=${code}`);
  await button(page, '설정').click();
  await page.getByLabel('밝을 때').selectOption('세피아');
  await expect(page.getByRole('dialog')).toBeVisible();
}

for (const [how, code, close] of [
  ['Esc', 'internal', (page: Page) => page.keyboard.press('Escape')],
  ['닫기', 'internal', (page: Page) => dialogButton(page, '닫기').click()],
  ['주 단추인 닫기', 'file_locked', (page: Page) => page.keyboard.press('Enter')],
  [
    'dialog.close()',
    'internal',
    (page: Page) => page.evaluate(() => document.querySelector('dialog')!.close()),
  ],
] as const) {
  test(`닫은 직후 같은 오류가 다시 나면 다시 뜬다: ${how}`, async ({ page }) => {
    await failToSave(page, code);
    const primary = dialogButton(page, code === 'internal' ? '문제 보고서 복사' : '닫기');
    await expect(primary).toBeFocused();
    await failAgainOnClose(page);
    await close(page);
    await expect(page.locator('html')).toHaveAttribute('data-order', /^again/);

    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(primary).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}

test('떠 있는 동안 같은 오류가 다시 나도 하나만 뜬다', async ({ page }) => {
  await failToSave(page, 'internal');
  await dialogButton(page, '문제 보고서 복사').click();
  const copied = page.getByRole('dialog').getByText('복사했습니다.');
  await expect(copied).toBeVisible();
  await page.getByLabel('밝을 때').evaluate((select: HTMLSelectElement) => {
    select.value = 'sepia';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle(page);

  // 새 대화 상자로 바뀌면 복사 결과가 사라진다.
  await expect(copied).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await settle(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('닫은 직후 같은 오류가 다시 나도 먼저 기다리던 오류부터 뜬다', async ({ page }) => {
  await open(page, 'settings={}&settings_set=file_locked&error=file_locked&next=internal&later');
  await button(page, '설정').click();
  await page.evaluate(() => dispatchEvent(new Event('show-error')));
  await expect(button(page, '다시 시도')).toBeFocused();
  await failAgainOnClose(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('html')).toHaveAttribute('data-order', /^again/);

  await expect(page.getByRole('dialog')).toHaveAccessibleName('예상하지 못한 문제가 생겼습니다.');
  await expect(button(page, '문제 보고서 복사')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveAccessibleName(
    '다른 프로그램이 파일을 쓰고 있습니다.',
  );
  await expect(dialogButton(page, '닫기')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

for (const [result, message] of [
  ['ok', '복사했습니다. 내용을 확인하고 열린 페이지에 붙여 넣으세요.'],
  ['copied_only', '복사했지만 페이지를 열지 못했습니다.'],
  ['failed', '문제 보고서를 복사하지 못했습니다. 다시 시도하세요.'],
] as const) {
  for (const [place, query] of [
    ['대화 상자', 'error=internal'],
    ['띠', 'recovered'],
  ] as const) {
    test(`보고서 복사 결과를 누른 자리에 알린다: ${place}, ${result}`, async ({ page }) => {
      await open(page, `${query}&report=${result}`);
      await button(page, '문제 보고서 복사').click();
      await expect(page.getByRole('status').getByText(message)).toBeVisible();
      await expect(button(page, '문제 보고서 복사')).toBeVisible();
    });
  }
}

test('띠는 화면을 막지 않고 Tab으로 갈 수 있으며 닫으면 사라진다', async ({ page }) => {
  await open(page, 'error=network_unavailable&background&recovered');

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText(
    '업데이트를 확인하지 못했습니다. 나중에 다시 시도하세요.',
  );
  expect(await tabOrder(page, 5)).toEqual([
    '문제 보고서 복사',
    '닫기',
    '다시 시도',
    '문제 보고서 복사',
    '닫기',
  ]);
  await page.keyboard.press('Enter');
  await expect(page.getByText('업데이트를 확인하지 못했습니다.')).toHaveCount(0);
  await expect(page.getByText('예기치 않게 종료되었습니다.')).toBeVisible();
});

test('초점이 있는 단추에 2px 강조색 포커스 표시가 보인다', async ({ page }) => {
  await open(page, 'error=file_locked&theme=light');
  // 대화 상자는 앱 화면보다 늦게 뜬다. 초점을 잡기 전에 누르면 다른 곳으로 간다.
  await expect(button(page, '다시 시도')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(button(page, '문제 보고서 복사')).toBeFocused();
  await expect(page.locator(':focus')).toHaveCSS('outline', '2px solid rgb(154, 74, 46)');
});
