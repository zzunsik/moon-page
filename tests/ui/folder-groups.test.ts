// 추가한 폴더대로 나뉜 묶음(#228). 폴더를 추가하고, 안으로 들어가고, 옮기고, 되돌리고, 푼다.
import type { Page } from '@playwright/test';
import type { MockTree } from '../../src/lib/ipc/mock/groups';
import type { MockFolder } from '../../src/lib/ipc/mock/library';
import { answer, expect, test } from './screens';

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const checkbox = (page: Page, name: RegExp) => page.getByRole('checkbox', { name });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const titles = (page: Page) => page.locator('li .open > .title');
const cell = (page: Page, key: string) => page.locator(`[data-entry="${key}"] .open`);
const panel = (page: Page, name: string) => page.getByRole('complementary', { name });
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name });
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as unknown[];
const json = (value: unknown) => encodeURIComponent(JSON.stringify(value));

/** 1: 바람이 머무는 언덕, 2: 달빛 정류장, 4: 별을 세는 밤, 6: 겨울 바다의 편지. */
const novels: MockTree = ['소설', [1], [['판타지', [2, 4]]]];
const nested: MockTree = ['가', [], [['나', [6]]]];

async function openLibrary(page: Page, query = '') {
  await page.goto(`/app.html?library=6${query}`);
  await expect(button(page, '이어 읽기')).toBeFocused();
}
const withFolders = (...trees: MockTree[]) => `&folders=${json(trees)}`;
const adding = (folder: MockFolder) => `&folder=${json(folder)}`;

test('이미 쓰던 서재에 폴더를 다시 추가하면 새 책 없이 있던 책이 폴더별로 나뉜다', async ({
  page,
}) => {
  await openLibrary(page, adding({ existing: 3, tree: novels }));
  await expect(titles(page)).toHaveCount(6);
  await button(page, '폴더 추가').click();

  await expect(page.getByText('3권은 이미 서재에 있어 뺐습니다.')).toBeVisible();
  await expect(titles(page)).toHaveText([
    '소설',
    '아주 오래된 등대와 그 등대를 지키던 사람들의 긴 이야기',
    '유리 정원',
    '겨울 바다의 편지',
  ]);
  await expect(page.getByText('6권', { exact: true })).toBeVisible();
  // 읽던 곳은 그대로다.
  await expect(page.getByRole('region', { name: /달빛 정류장/ })).toContainText('42%');
  await expect(cell(page, 'group-1')).toHaveAccessibleName('소설 폴더 · 3권');
});

test('폴더 안의 하위 폴더까지 한 단계씩 들어가고 나온다', async ({ page }) => {
  await openLibrary(page, withFolders(novels));
  await cell(page, 'group-1').dblclick();
  await expect(heading(page)).toHaveText('소설');
  await expect(titles(page)).toHaveText(['판타지', '바람이 머무는 언덕']);
  await expect(page.getByRole('list', { name: '소설 묶음과 책', exact: true })).toBeVisible();
  await expect(page.getByText('3권', { exact: true })).toBeVisible();
  await expect(cell(page, 'group-2')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('판타지');
  await expect(titles(page)).toHaveText(['달빛 정류장', '별을 세는 밤']);

  // 읽다가 나와도 그 폴더 안이다.
  await page.keyboard.press('Enter');
  await expect(page.locator('.view [data-seg]').first()).toBeAttached();
  await page.keyboard.press('Control+w');
  await expect(heading(page)).toHaveText('판타지');
  await expect(cell(page, '2')).toBeFocused();

  await page.keyboard.press('Backspace');
  await expect(heading(page)).toHaveText('소설');
  await expect(cell(page, 'group-2')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(heading(page)).toHaveText('서재');
  await expect(cell(page, 'group-1')).toBeFocused();
});

test('책 없이 하위 폴더 하나만 든 폴더는 한 칸이고, 들어가면 바로 책이 있다', async ({ page }) => {
  await openLibrary(page, withFolders(nested));
  await expect(cell(page, 'group-1')).toHaveAccessibleName('가 / 나 폴더 · 1권');
  await cell(page, 'group-1').press('Enter');
  await expect(heading(page)).toHaveText('가 / 나');
  await expect(titles(page)).toHaveText(['겨울 바다의 편지']);
  await page.keyboard.press('Backspace');
  await expect(cell(page, 'group-1')).toBeFocused();

  // 풀면 둘 다 없어진다.
  await button(page, '가 / 나 묶음 정보').click();
  await button(page, '묶음 풀기').click();
  await expect(dialog(page, '묶음을 풀까요?')).toContainText('하위 폴더의 묶음 1개도 함께');
  await dialog(page, '묶음을 풀까요?').getByRole('button', { name: '묶음 풀기' }).click();
  await expect(page.locator('[data-entry^="group-"]')).toHaveCount(0);
  await expect(titles(page)).toHaveCount(6);
});

test('폴더의 묶음은 이름을 고치거나 책을 더할 수 없고, 넣을 묶음에도 없다', async ({ page }) => {
  await openLibrary(page, `${withFolders(novels)}&groups=${json([['밤', [6]]])}`);
  await button(page, '소설 묶음 정보').click();
  await expect(panel(page, '묶음 정보')).toContainText('폴더 · 3권');
  await expect(panel(page, '묶음 정보')).toContainText('이름을 직접 바꿀 수 없습니다.');
  await expect(page.getByLabel('묶음 이름')).toHaveCount(0);
  await expect(button(page, '책 더하기')).toHaveCount(0);
  await button(page, '닫기').click();
  await expect(button(page, '소설 묶음 정보')).toBeFocused();

  // 폴더의 책을 직접 만든 묶음에 넣으면 어디서 옮기는지 알린다.
  await button(page, '밤 묶음 정보').click();
  await button(page, '책 더하기').click();
  await checkbox(page, /^달빛 정류장/).click();
  await page.getByRole('group').getByRole('button', { name: '묶음에 넣기' }).click();
  await expect(dialog(page, '묶음에 넣기')).toContainText('"판타지" 묶음에서 1권이 옮겨 옵니다.');
  await dialog(page, '묶음에 넣기').getByRole('button', { name: '묶음에 넣기' }).click();
  await expect(panel(page, '묶음 정보')).toContainText('묶음 · 2권');
  await expect(button(page, '소설 폴더 · 2권')).toBeVisible();
  await button(page, '닫기').click();

  await button(page, '유리 정원 책 정보').click();
  await button(page, '묶음에 넣기').click();
  await page.getByRole('group').getByRole('button', { name: '묶음에 넣기' }).click();
  await expect(page.getByLabel('넣을 묶음').getByRole('option')).toHaveText(['새 묶음', '밤']);
});

test('묶음에서 뺀 책은 폴더를 다시 추가해도 밖에 있고, 책 정보에서 되돌린다', async ({ page }) => {
  await openLibrary(page, withFolders(novels) + adding({ existing: 3, tree: novels }));
  await cell(page, 'group-1').press('Enter');
  await page.keyboard.press('Enter');
  await button(page, '별을 세는 밤 책 정보').click();
  await expect(button(page, '폴더 묶음으로 되돌리기')).toHaveCount(0);
  await button(page, '묶음에서 빼기').click();
  await expect(button(page, '묶음에 넣기')).toBeFocused();
  await expect(panel(page, '책 정보')).toContainText('파일은 "판타지" 폴더에 있습니다.');
  await button(page, '닫기').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await button(page, '폴더 추가').click();
  await expect(page.getByText('3권은 이미 서재에 있어 뺐습니다.')).toBeVisible();
  await expect(cell(page, '4')).toBeVisible();

  await button(page, '별을 세는 밤 책 정보').click();
  await button(page, '폴더 묶음으로 되돌리기').click();
  await expect(button(page, '다른 묶음에 넣기')).toBeFocused();
  await expect(panel(page, '책 정보')).toContainText('"판타지" 묶음에 있습니다.');
  await expect(button(page, '폴더 묶음으로 되돌리기')).toHaveCount(0);
  await expect(cell(page, '4')).toHaveCount(0);
  await expect(cell(page, 'group-1')).toHaveAccessibleName('소설 폴더 · 3권');
  expect(await calls(page)).toEqual([
    ['group_take_out', { books: [4] }],
    ['library_add_folder'],
    ['group_put_back', { books: [4] }],
  ]);
});

test('작품은 통째로 되돌린다', async ({ page }) => {
  await openLibrary(page, `&works${withFolders(['연재', [7, 8, 9]])}&taken=8`);
  await button(page, '소금바람 연대기 작품 정보').click();
  await button(page, '폴더 묶음으로 되돌리기').click();
  await expect(panel(page, '작품 정보')).toContainText('"연재" 묶음에 있습니다.');
  await expect(cell(page, 'group-1')).toHaveAccessibleName('연재 폴더 · 3권');
});

test('되돌리는 답이 늦을 때 두 번 눌러도 한 번 되돌린 것과 같다', async ({ page }) => {
  await openLibrary(page, `${withFolders(novels)}&taken=4&group_ms=200`);
  await button(page, '별을 세는 밤 책 정보').click();
  await button(page, '폴더 묶음으로 되돌리기').dblclick();
  await expect(button(page, '다른 묶음에 넣기')).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('하위 폴더가 있는 묶음을 풀기 전에 함께 풀리는 것을 알린다', async ({ page }) => {
  await openLibrary(page, withFolders(novels));
  await button(page, '소설 묶음 정보').click();
  await button(page, '묶음 풀기').click();
  const asking = dialog(page, '묶음을 풀까요?');
  await expect(asking).toHaveAccessibleDescription(
    '소설 책과 작품, 읽던 위치, 북마크는 서재에 그대로 남습니다. ' +
      '안에 있는 하위 폴더의 묶음 1개도 함께 풀립니다. ' +
      '원본 폴더와 파일은 그대로고, 폴더를 다시 추가하면 다시 묶입니다.',
  );
  await expect(asking.getByRole('button', { name: '취소' })).toBeFocused();
  await asking.getByRole('button', { name: '묶음 풀기' }).click();
  await expect(page.locator('[data-entry^="group-"]')).toHaveCount(0);
  await expect(titles(page)).toHaveCount(6);
  await expect(page.getByRole('radiogroup')).toHaveCount(0);
});

test('하위 폴더만 풀면 그 책은 서재로 나오고 위 폴더로 나온다', async ({ page }) => {
  await openLibrary(page, withFolders(novels));
  await cell(page, 'group-1').press('Enter');
  await page.keyboard.press('Enter');
  await button(page, '묶음 정보').click();
  await button(page, '묶음 풀기').click();
  const asking = dialog(page, '묶음을 풀까요?');
  await expect(asking).not.toContainText('하위 폴더의 묶음');
  await asking.getByRole('button', { name: '묶음 풀기' }).click();
  await expect(heading(page)).toHaveText('소설');
  await expect(titles(page)).toHaveText(['바람이 머무는 언덕']);
  await expect(page.locator('main :focus, header :focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(titles(page)).toHaveText([
    '소설',
    '달빛 정류장',
    '아주 오래된 등대와 그 등대를 지키던 사람들의 긴 이야기',
    '유리 정원',
    '겨울 바다의 편지',
    '별을 세는 밤',
  ]);
});

test('안에서 마지막 책을 빼면 폴더의 묶음이 숨고 밖으로 나온다', async ({ page }) => {
  await openLibrary(page, withFolders(nested));
  await cell(page, 'group-1').press('Enter');
  await button(page, '겨울 바다의 편지 책 정보').click();
  await button(page, '묶음에서 빼기').click();
  await expect(heading(page)).toHaveText('서재');
  await expect(page.locator('[data-entry^="group-"]')).toHaveCount(0);
  await expect(page.getByRole('radiogroup')).toHaveCount(0);
  await button(page, '닫기').click();
  await expect(cell(page, '6')).toBeFocused();
});

test('폴더 추가를 멈추면 나누지 않는다', async ({ page }) => {
  await openLibrary(page, `${adding({ existing: 3, fresh: 300, tree: novels })}&folder_waits=1`);
  await button(page, '폴더 추가').click();
  await button(page, '취소').click();
  await expect(page.getByText('폴더 추가를 멈췄습니다.')).toBeVisible();
  await expect(page.locator('[data-entry^="group-"]')).toHaveCount(0);
});

test('폴더 안에 들어가 있는 동안 추가가 끝나 줄여 보이던 폴더가 펴져도 갇히지 않는다', async ({
  page,
}) => {
  const query = withFolders(nested) + adding({ existing: 2, tree: ['가', [4], [['나', [6]]]] });
  await openLibrary(page, `${query}&folder_waits=0`);
  await button(page, '폴더 추가').click();
  await cell(page, 'group-1').press('Enter');
  await expect(heading(page)).toHaveText('가 / 나');
  await page.evaluate(() => window.dispatchEvent(new Event('folder-go')));
  await expect(heading(page)).toHaveText('가');
  await expect(titles(page)).toHaveText(['나', '별을 세는 밤']);
  // 보던 책은 이제 안쪽 폴더에 있다.
  await expect(cell(page, 'group-2')).toBeFocused();
  await page.keyboard.press('Backspace');
  await expect(heading(page)).toHaveText('서재');
});

test('초점이 있던 책이 폴더의 묶음으로 들어가면 그 묶음에 초점이 있다', async ({ page }) => {
  await openLibrary(page, `${adding({ existing: 3, tree: novels })}&folder_waits=0`);
  await button(page, '폴더 추가').click();
  await cell(page, '4').focus();
  await page.evaluate(() => window.dispatchEvent(new Event('folder-go')));
  await expect(cell(page, 'group-1')).toBeFocused();
  await expect(cell(page, 'group-1')).toHaveAttribute('aria-current', 'true');
});

test('모든 책을 보고 있어도 하위 폴더의 묶음 정보를 볼 수 있다', async ({ page }) => {
  await openLibrary(page, `${withFolders(novels)}&settings={"library.view":"all"}`);
  await expect(titles(page)).toHaveCount(6);
  await page.getByRole('radio', { name: '묶음별' }).check();
  await cell(page, 'group-1').press('Enter');
  await cell(page, 'group-2').press('Alt+Enter');
  await expect(panel(page, '묶음 정보')).toContainText('폴더 · 2권');
});

test.describe('고르는 막대의 긴 이름', () => {
  const long = '긴 이름 '.repeat(100).trim();
  for (const [what, query, start] of [
    ['묶음', `&groups=${json([[long, [4]]])}`, '책 더하기'],
    ['작품', '&works', '파일 더하기'],
  ] as const) {
    test(`${what}에 더할 때 초점이 있는 칸을 가리지 않는다`, async ({ page }) => {
      await page.setViewportSize({ width: 480, height: 480 });
      await openLibrary(page, query);
      if (what === '작품') {
        await button(page, '별을 세는 밤 책 정보').click();
        await button(page, '작품으로 묶기').click();
        await checkbox(page, /^겨울 바다의 편지/).click();
        await button(page, '묶기').click();
        await page.getByLabel('작품 제목').fill(long);
        await page.keyboard.press('Enter');
      } else {
        await button(page, `${long} 묶음 정보`).click();
      }
      await button(page, start).click();
      const bar = page.getByRole('group').filter({ hasText: '고르세요' });
      const top = () => page.evaluate(() => document.activeElement!.getBoundingClientRect().top);
      for (const key of ['End', 'ArrowUp', 'ArrowUp', 'Home', 'ArrowDown']) {
        await page.keyboard.press(key);
        const box = (await bar.boundingBox())!;
        expect(await top(), key).toBeGreaterThanOrEqual(box.y + box.height);
      }
      // 이름을 줄여도 무엇을 하는지와 권수는 보인다.
      await expect(bar).toContainText('고르세요. 0권 고름');
      await page.setViewportSize({ width: 480, height: 360 });
      expect((await bar.boundingBox())!.height).toBeLessThan(120);
    });
  }
});

test('좁은 창과 큰 글자에서도 폴더의 긴 이름이 넘치지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 360 });
  const name = '가'.repeat(120);
  await openLibrary(page, `${withFolders([name, [], [[name, [4]]]])}&taken=4`);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await button(page, '별을 세는 밤 책 정보').click();
  await button(page, '폴더 묶음으로 되돌리기').click();
  await button(page, '닫기').click();
  expect(await overflow()).toBe(0);
  await cell(page, 'group-1').press('Enter');
  await expect(heading(page)).toHaveText(`${name} / ${name}`);
  expect(await overflow()).toBe(0);
  await button(page, '묶음 정보').click();
  await button(page, '묶음 풀기').click();
  const asking = dialog(page, '묶음을 풀까요?');
  expect(await asking.evaluate((each) => each.scrollWidth - each.clientWidth)).toBe(0);
});

test('되돌리지 못하면 알리고 책은 그대로 밖에 있다', async ({ page }) => {
  await openLibrary(page, `${withFolders(novels)}&taken=4&group_put_back=internal&group_ms=go`);
  await button(page, '별을 세는 밤 책 정보').click();
  await button(page, '폴더 묶음으로 되돌리기').click();
  await answer(page, 'group_ms');
  await expect(dialog(page, '예상하지 못한 문제가 생겼습니다.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button(page, '폴더 묶음으로 되돌리기')).toBeVisible();
  await expect(cell(page, '4')).toBeAttached();
});
