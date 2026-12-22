import type { Page } from '@playwright/test';
import { expect, test } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** 앱이 부른 업데이트 관련 명령. */
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as unknown[];
const saved = (enabled: boolean) => ['settings_set', { 'update.enabled': enabled }];
const question = (page: Page) => page.getByText('업데이트 확인을 할까요?');
const available = (page: Page) => page.getByText('새로운 9.9.0 버전이 있습니다.');

async function open(page: Page, query: string) {
  await page.goto(`/app.html?${query}`);
  await expect(page.getByText('버전 9.8.7')).toBeVisible();
}

test('첫 실행 질문은 화면을 막지 않고, 답하기 전에는 아무것도 하지 않는다', async ({ page }) => {
  await open(page, 'ask_update');

  await expect(page.getByRole('status').filter({ has: question(page) })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await calls(page)).toEqual([]);
});

test('첫 단추인 켜기를 고르면 저장한 뒤 한 번 확인하고 새 버전을 알린다', async ({ page }) => {
  await open(page, 'ask_update');
  await page.keyboard.press('Tab');
  await expect(button(page, '확인하기')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(available(page)).toBeVisible();
  await expect(question(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([saved(true), ['app_update_check_now']]);
});

test('끄기를 고르면 저장만 하고 확인하지 않는다', async ({ page }) => {
  await open(page, 'ask_update');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(button(page, '확인하지 않기')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(question(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([saved(false)]);
});

test('답을 저장하지 못하면 알리고, 질문이 남아 다시 답할 수 있다', async ({ page }) => {
  await open(page, 'ask_update&settings_set_once=internal');
  await button(page, '확인하기').click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('예상하지 못한 문제가 생겼습니다.');
  expect(await calls(page)).toEqual([saved(true)]);

  await page.keyboard.press('Escape');
  await button(page, '확인하지 않기').click();
  await expect(question(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([saved(true), saved(false)]);
});

test('답한 뒤의 확인이 실패하면 띠로 알리고 다시 시도할 수 있다', async ({ page }) => {
  await open(page, 'ask_update&update_check=network_unavailable');
  await button(page, '확인하기').click();
  const failed = page.getByText('업데이트를 확인하지 못했습니다.');
  await expect(failed).toBeVisible();

  await button(page, '다시 시도').click();
  await expect(available(page)).toBeVisible();
  await expect(failed).toHaveCount(0);
  expect(await calls(page)).toEqual([
    saved(true),
    ['app_update_check_now'],
    ['app_update_check_now'],
  ]);
});

test('새 버전 알림에서 내려받기 페이지를 열면 이름만 넘기고 알림을 닫는다', async ({ page }) => {
  await open(page, 'update=9.9.0');
  await page.keyboard.press('Tab');
  await expect(button(page, '내려받기 페이지 열기')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(available(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([['app_open_external', { target: 'releases' }]]);
});

test('새 버전 알림을 닫으면 페이지를 열지 않는다', async ({ page }) => {
  await open(page, 'update=9.9.0');
  await button(page, '닫기').click();
  await expect(available(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([]);
});

test('띠의 단추에 2px 강조색 포커스 표시가 보인다', async ({ page }) => {
  await open(page, 'ask_update&update=9.9.0&theme=light');
  for (const name of ['확인하기', '확인하지 않기', '내려받기 페이지 열기', '닫기']) {
    await page.keyboard.press('Tab');
    await expect(button(page, name)).toBeFocused();
    await expect(page.locator(':focus')).toHaveCSS('outline', '2px solid rgb(154, 74, 46)');
  }
});
