// 이름이 바뀌거나 옮겨진 폴더(#228). 띠로 묻고, 여럿이면 하나씩 고르고, 찾지 못했으면 직접 고른다.
import type { Page } from '@playwright/test';
import type { MockTree } from '../../src/lib/ipc/mock/groups';
import { answer, expect, test, waitsFor } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const cell = (page: Page, key: string) => page.locator(`[data-entry="${key}"] .open`);
const band = (page: Page) => page.locator('.bands .band');
const dialog = (page: Page) => page.getByRole('dialog', { name: '바뀐 폴더를 서재에 반영할까요?' });
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as unknown[];
const checks = (page: Page) => page.locator('html').getAttribute('data-checks');
const json = (value: unknown) => encodeURIComponent(JSON.stringify(value));
const resolved = (...answers: [change: number, keep: boolean][]) => [
  'library_resolve_folders',
  { answers: answers.map(([change, keep]) => ({ change, keep })) },
];

const trees: MockTree[] = [
  ['소설', [1], [['판타지', [2, 4]]]],
  ['여행', [6]],
  ['서고', [3]],
];

async function openLibrary(page: Page, query = '') {
  await page.goto(`/app.html?library=6&folders=${json(trees)}${query}`);
  // 폴더가 없어 파일을 찾을 수 없으면 이어 읽기 카드의 단추가 "다시 찾기"다.
  await expect(page.locator('[id$="-continue"]')).toBeFocused();
}
const renamed = `&moved=${json([['소설', '장편']])}`;
const gone = `&gone=${json([['소설', '장편']])}`;

test('바뀐 폴더를 띠 하나로 알리고 초점은 그대로 둔다', async ({ page }) => {
  await openLibrary(page, `${renamed}&check_ms=go`);
  // 찾는 동안에도 서재를 쓴다.
  await expect(cell(page, 'group-2')).toHaveCount(0);
  await cell(page, 'group-3').click();
  await answer(page, 'check_ms');
  await expect(band(page)).toHaveCount(1);
  await expect(page.locator('.bands[role="status"]')).toContainText(
    '"소설" 폴더의 이름이 바뀌었습니다. 새 이름은 "장편"입니다.',
  );
  await expect(cell(page, 'group-3')).toBeFocused();
});

test('[변경]을 누르면 묶음이 새 이름을 따르고 책을 다시 열 수 있다', async ({ page }) => {
  await openLibrary(page, renamed);
  await expect(cell(page, 'group-1')).toHaveAccessibleName('소설 폴더를 찾을 수 없음');
  await button(page, '변경').click();
  await expect(cell(page, 'group-1')).toHaveAccessibleName('장편 폴더 · 3권');
  await expect(band(page)).toHaveCount(0);
  await expect(button(page, '이어 읽기')).toBeFocused();
  expect(await calls(page)).toEqual([resolved([0, false])]);

  await button(page, '이어 읽기').click();
  await expect(page.locator('.view [data-seg]').first()).toBeAttached();
});

test('[유지]를 누르면 이름은 그대로고 다시 묻지 않지만, 또 바뀌면 묻는다', async ({ page }) => {
  await page.clock.install();
  await openLibrary(page, renamed);
  await button(page, '유지').click();
  await expect(cell(page, 'group-1')).toHaveAccessibleName('소설 폴더 · 3권');
  await expect(band(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([resolved([0, true])]);
  await expect.poll(() => checks(page)).toBe('2');

  await page.evaluate(() => {
    dispatchEvent(new CustomEvent('move-folder', { detail: ['소설', '단편'] }));
    dispatchEvent(new Event('focus'));
  });
  await page.clock.runFor(29_000);
  await expect(band(page)).toHaveCount(0);
  await page.clock.runFor(1_100);
  await expect(band(page)).toContainText('새 이름은 "단편"입니다.');
});

test('유지한 뒤 폴더의 이름을 되돌리면 서재의 이름과 같아졌다고 알린다', async ({ page }) => {
  await openLibrary(page, `&moved=${json([['소설', '소설']])}`);
  await expect(band(page)).toContainText(
    '"소설" 폴더의 이름이 또 바뀌어 서재의 묶음 이름과 같아졌습니다.',
  );
});

test('다른 폴더 안으로 옮겨진 폴더는 [변경]이면 그 안으로 들어간다', async ({ page }) => {
  await openLibrary(page, `&moved=${json([['여행', '여행', '서고']])}`);
  await expect(band(page)).toContainText(
    '"여행" 폴더가 옮겨졌습니다. 지금은 "서고" 안에 있습니다.',
  );
  await button(page, '변경').click();
  await expect(cell(page, 'group-3')).toHaveCount(0);
  await expect(cell(page, 'group-4')).toHaveAccessibleName('서고 폴더 · 2권');
});

test('여럿이면 [살펴보기]에서 폴더마다 고른다', async ({ page }) => {
  const moved = [
    ['소설', '장편'],
    ['여행', '길'],
    ['서고', '창고'],
  ];
  await openLibrary(page, `&moved=${json(moved)}`);
  await expect(band(page)).toHaveCount(1);
  await expect(band(page)).toContainText('폴더 3개의 이름이나 자리가 바뀌었습니다.');
  await button(page, '살펴보기').click();
  await expect(dialog(page).getByRole('radio', { name: '변경', checked: true })).toHaveCount(3);
  // 그만두면 띠가 남는다.
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page, '살펴보기')).toBeFocused();

  await page.keyboard.press('Enter');
  const travel = dialog(page).getByRole('group', { name: /"여행" 폴더의 이름이/ });
  await travel.getByRole('radio', { name: '유지' }).check();
  await dialog(page).getByRole('button', { name: '반영하기' }).click();

  await expect(cell(page, 'group-1')).toHaveAccessibleName('장편 폴더 · 3권');
  await expect(cell(page, 'group-3')).toHaveAccessibleName('여행 폴더 · 1권');
  await expect(cell(page, 'group-4')).toHaveAccessibleName('창고 폴더 · 1권');
  await expect(band(page)).toHaveCount(0);
  await expect(button(page, '이어 읽기')).toBeFocused();
  expect(await calls(page)).toEqual([resolved([0, false], [1, true], [2, false])]);
});

test('띠를 닫으면 이번에는 다시 묻지 않고, 묶음에서 다시 찾는다', async ({ page }) => {
  await openLibrary(page, renamed);
  await band(page).getByRole('button', { name: '닫기' }).click();
  await expect(band(page)).toHaveCount(0);
  // 책을 읽고 돌아와도 묻지 않는다.
  await cell(page, 'group-3').press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.locator('.view [data-seg]').first()).toBeAttached();
  await page.keyboard.press('Control+w');
  await expect.poll(() => checks(page)).toBe('2');
  await expect(band(page)).toHaveCount(0);
  await page.keyboard.press('Backspace');

  await button(page, '소설 묶음 정보').click();
  await button(page, '폴더 다시 찾기').click();
  await dialog(page).getByRole('button', { name: '반영하기' }).click();
  await expect(cell(page, 'group-1')).toHaveAccessibleName('장편 폴더 · 3권');
  await expect(button(page, '폴더 다시 찾기')).toHaveCount(0);
  await expect(button(page, '묶음 풀기')).toBeFocused();
});

test('찾지 못한 폴더는 알리지 않고, 고른 폴더가 다르면 이은 권수를 보이고 묻는다', async ({
  page,
}) => {
  await openLibrary(page, `${gone}&loose=${json({ linked: 2, total: 3 })}`);
  await expect(cell(page, 'group-1')).toHaveAccessibleName('소설 폴더를 찾을 수 없음');
  await expect(band(page)).toHaveCount(0);
  await cell(page, 'group-1').click();
  await button(page, '폴더 다시 찾기').click();
  await expect(dialog(page)).toContainText('3권 가운데 2권만 파일 이름으로 이었습니다.');
  await dialog(page).getByRole('button', { name: '취소' }).click();
  await expect(cell(page, 'group-1')).toHaveAccessibleName('소설 폴더를 찾을 수 없음');
  expect(await calls(page)).toEqual([['library_find_folder', { group: 1 }]]);
});

test('새 폴더가 이미 서재에 있으면 두 묶음이 하나가 된다고 미리 알린다', async ({ page }) => {
  const joined = '이미 서재에 있는 폴더라 두 묶음이 하나가 됩니다.';
  await openLibrary(page, `${renamed}&joined`);
  await expect(band(page)).toContainText(joined);

  await openLibrary(page, `${gone}&joined`);
  await button(page, '소설 묶음 정보').click();
  await button(page, '폴더 다시 찾기').click();
  await expect(dialog(page)).toContainText(joined);

  await openLibrary(page, gone);
  await button(page, '소설 묶음 정보').click();
  await button(page, '폴더 다시 찾기').click();
  await expect(dialog(page)).toContainText('바뀐 폴더를 서재에 반영할까요?');
  await expect(dialog(page)).not.toContainText(joined);
});

test('책이 없는 폴더를 고르면 까닭을 알리고, 고르지 않으면 아무것도 알리지 않는다', async ({
  page,
}) => {
  await openLibrary(page, `${gone}&library_find_folder=folder_without_books`);
  await button(page, '소설 묶음 정보').click();
  await button(page, '폴더 다시 찾기').click();
  await expect(page.getByText('고른 폴더에서 이 묶음의 책을 찾지 못했습니다.')).toBeVisible();

  await openLibrary(page, `${gone}&library_find_folder=cancelled`);
  await button(page, '소설 묶음 정보').click();
  await button(page, '폴더 다시 찾기').click();
  await expect.poll(async () => (await calls(page)).length).toBe(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(band(page)).toHaveCount(0);
});

test('줄여 보이는 칸은 그 가운데 없는 폴더를 다시 찾는다', async ({ page }) => {
  const line = json([['가', [], [['나', [6]]]]]);
  await page.goto(`/app.html?library=6&folders=${line}&gone=${json([['나', '다']])}`);
  await expect(cell(page, 'group-1')).toHaveAccessibleName('가 / 나 폴더를 찾을 수 없음');
  await button(page, '가 / 나 묶음 정보').click();
  await button(page, '폴더 다시 찾기').click();
  expect(await calls(page)).toEqual([['library_find_folder', { group: 2 }]]);
});

test('답하는 사이 폴더가 또 바뀌었으면 알리고 다시 묻는다', async ({ page }) => {
  await openLibrary(page, `${renamed}&late_answer`);
  await button(page, '변경').click();
  await expect(band(page)).toHaveCount(1);
  await expect(band(page)).toContainText('그사이 폴더가 또 바뀌어 1개는');
  await expect(band(page)).toContainText('새 이름은 "장편"입니다.');
  await button(page, '변경').click();
  await expect(band(page)).toHaveCount(0);
});

test('답을 잇달아 눌러도 한 번만 적고, 적지 못하면 띠가 남는다', async ({ page }) => {
  await openLibrary(page, `${renamed}&resolve_ms=go`);
  await button(page, '변경').dblclick();
  await button(page, '유지').click();
  await waitsFor(page, 'resolve_ms');
  await answer(page, 'resolve_ms');
  await expect(cell(page, 'group-1')).toHaveAccessibleName('장편 폴더 · 3권');
  expect(await calls(page)).toEqual([resolved([0, false])]);

  await openLibrary(page, `${renamed}&library_resolve_folders=internal`);
  await button(page, '변경').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(band(page)).toContainText('새 이름은 "장편"입니다.');
});

test('책을 읽는 중에 답하면 서재로 돌아왔을 때 바뀌어 있다', async ({ page }) => {
  await openLibrary(page, `&moved=${json([['여행', '길']])}`);
  await expect(band(page)).toHaveCount(1);
  await button(page, '이어 읽기').click();
  await expect(page.locator('.view [data-seg]').first()).toBeAttached();
  await button(page, '변경').click();
  await expect(band(page)).toHaveCount(0);
  await page.keyboard.press('Control+w');
  await expect(cell(page, 'group-3')).toHaveAccessibleName('길 폴더 · 1권');
});

test('찾기가 실패해도 알리지 않는다', async ({ page }) => {
  await openLibrary(page, `${renamed}&library_check_folders=internal`);
  await expect.poll(() => checks(page)).toBe('1');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(band(page)).toHaveCount(0);
});
