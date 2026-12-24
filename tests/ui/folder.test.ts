import type { Page } from '@playwright/test';
import type { MockFolder } from '../../src/lib/ipc/mock/library';
import { expect, test } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const band = (page: Page) => page.getByRole('status').locator('.band');
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as unknown[];
/** 멈춰 세운 폴더 추가를 다음 진행 알림까지 보낸다. */
const go = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('folder-go')));

async function open(page: Page, folder: MockFolder, query = '') {
  await page.goto(`/app.html?folder=${encodeURIComponent(JSON.stringify(folder))}&${query}`);
  await expect(page.getByText('버전 9.8.7')).toBeVisible();
}

test('빈 서재에서 폴더를 추가하면 결과를 알리고 책이 보인다', async ({ page }) => {
  await open(page, { existing: 3, fresh: 12 });
  await button(page, '폴더 추가').click();

  await expect(band(page).locator('p')).toHaveText([
    '12권을 넣었습니다. 3권은 이미 있어 뺐습니다.',
  ]);
  await expect(page.getByRole('listitem')).toHaveCount(12);

  await button(page, '닫기').click();
  await expect(band(page)).toHaveCount(0);
});

test('훑는 동안 진행을 보이고 끝나면 결과로 바뀐다', async ({ page }) => {
  await open(page, { fresh: 1250 }, 'library=6&folder_waits=0');
  await button(page, '폴더 추가').click();
  const lines = band(page).locator('p');

  await expect(lines).toHaveText(['폴더에서 TXT 파일을 찾아 넣는 중입니다.']);
  await go(page);
  await expect(lines.nth(1)).toHaveText('파일 100개를 확인했고 100권을 넣었습니다.');
  await expect(lines.nth(1), '바뀔 때마다 읽지 않는다').toHaveAttribute('aria-live', 'off');
  // 넣는 동안에도 책을 열고 돌아올 수 있다.
  await button(page, '별을 세는 밤 새 책').click();
  await expect(page.getByText('바람이 불자 등대의 불빛이 흔들렸다.')).toBeVisible();
  await expect(lines).toHaveCount(2);
  await page.keyboard.press('Enter');
  await button(page, '서재').click();
  // 다시 눌러도 하나만 돈다.
  await button(page, '폴더 추가').click();

  for (let scanned = 200; scanned <= 1200; scanned += 100) {
    await go(page);
    const count = scanned.toLocaleString('ko');
    await expect(lines.nth(1)).toHaveText(`파일 ${count}개를 확인했고 ${count}권을 넣었습니다.`);
  }
  await go(page);

  await expect(lines).toHaveText(['1,250권을 넣었습니다.']);
  await expect(page.getByText('1,256권')).toBeVisible();
  const added = (await calls(page)).filter((call) => String(call) === 'library_add_folder');
  expect(added).toHaveLength(1);
});

test('키보드로 취소하면 그때까지 넣은 책을 알리고 초점이 띠에 남는다', async ({ page }) => {
  await open(page, { fresh: 300 }, 'folder_waits=1');
  await button(page, '폴더 추가').click();
  await expect(page.getByText('파일 100개를 확인했고 100권을 넣었습니다.')).toBeVisible();

  await button(page, '취소').focus();
  await page.keyboard.press('Enter');

  await expect(band(page).locator('p')).toHaveText(['폴더 추가를 멈췄습니다. 100권을 넣었습니다.']);
  // 화면 근처의 칸만 그리므로 칸이 알리는 전체 수를 본다.
  await expect(page.getByText('100권', { exact: true })).toBeVisible();
  await expect(page.getByRole('listitem').first()).toHaveAttribute('aria-setsize', '100');
  // 잇달아 누른 Enter가 결과를 닫지 않는다.
  await page.keyboard.press('Enter');
  await expect(band(page).locator('p')).toBeFocused();
  expect(await calls(page)).toEqual([['library_add_folder'], ['library_cancel_folder']]);
  await page.keyboard.press('Tab');
  await expect(button(page, '닫기')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(band(page)).toHaveCount(0);
});

for (const [size, root] of [
  ['100%', '16px'],
  ['200%', '32px'],
]) {
  test(`글자 ${size}에서 [취소] 자리를 잇달아 눌러도 결과가 닫히지 않는다`, async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await open(page, { existing: 3, fresh: 300 }, 'folder_waits=1');
    await page.evaluate((root) => (document.documentElement.style.fontSize = root), root);
    await button(page, '폴더 추가').click();
    await expect(page.getByText('파일 100개를 확인했고 97권을 넣었습니다.')).toBeVisible();
    const box = (await button(page, '취소').boundingBox())!;

    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const result = band(page).getByText('폴더 추가를 멈췄습니다.');
    await expect(result).toBeVisible();
    for (const across of [0.05, 0.5, 0.95]) {
      await page.mouse.click(box.x + box.width * across, box.y + box.height / 2);
    }

    await expect(result).toBeVisible();
    await button(page, '닫기').click();
    await expect(band(page)).toHaveCount(0);
  });
}

for (const [name, folder, message] of [
  ['넣을 것이 없으면', {}, '폴더에 넣을 TXT 파일이 없습니다.'],
  ['모두 이미 있으면', { existing: 3 }, '3권은 이미 있어 뺐습니다.'],
  [
    '열 수 없는 것이 있으면',
    { unreadable: 2, fresh: 1 },
    '1권을 넣었습니다. 열 수 없는 파일이나 폴더 2개는 건너뛰었습니다.',
  ],
  [
    '너무 깊은 폴더가 있으면',
    { fresh: 1, deep: true },
    '1권을 넣었습니다. 8단계보다 깊은 폴더는 건너뛰었습니다.',
  ],
] as [string, MockFolder, string][]) {
  test(`${name} 알린다`, async ({ page }) => {
    await open(page, folder, 'library=6');
    await button(page, '폴더 추가').click();
    await expect(band(page).locator('p')).toHaveText([message]);
  });
}

test('10,000권을 넘으면 거기까지 넣었다고 알린다', async ({ page }) => {
  await open(page, { fresh: 10_001, deep: true });
  await button(page, '폴더 추가').click();
  await expect(band(page).locator('p')).toHaveText([
    '10,000권을 넣었습니다. 폴더가 커서 10,000권까지만 넣었습니다.',
  ]);
  await expect(page.getByText('10,000권', { exact: true })).toBeVisible();
});

test('폴더를 고르지 않고 닫으면 아무것도 알리지 않고 다시 고를 수 있다', async ({ page }) => {
  await open(page, { fresh: 1 }, 'library_add_folder=cancelled');
  await button(page, '폴더 추가').click();
  await expect.poll(() => calls(page)).toHaveLength(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(band(page)).toHaveCount(0);

  await button(page, '폴더 추가').click();
  await expect(band(page).locator('p')).toHaveText(['1권을 넣었습니다.']);
});

test('넣다가 실패하면 진행을 치우고 까닭을 알린다', async ({ page }) => {
  await open(page, { fresh: 1 }, 'folder_breaks=internal');
  await button(page, '폴더 추가').click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('예상하지 못한 문제가 생겼습니다.');
  await expect(band(page)).toHaveCount(0);
});
