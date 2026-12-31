// 서재의 묶음(#228). 만들고, 넣고, 빼고, 풀고, 안으로 들어가고, 모든 책을 본다.
import type { Page } from '@playwright/test';
import { expect, test } from './screens';

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const checkbox = (page: Page, name: RegExp) => page.getByRole('checkbox', { name });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const titles = (page: Page) => page.locator('li .open > .title');
const cell = (page: Page, key: string) => page.locator(`[data-entry="${key}"] .open`);
const panel = (page: Page, name: string) => page.getByRole('complementary', { name });
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name });
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as [
    string,
    Record<string, unknown>,
  ][];
const lastCall = async (page: Page) => (await calls(page)).at(-1);

/** 묶음이 둘인 서재. 밤에 읽을 책에는 4와 6, 바다 이야기에는 작품(7, 8, 9)과 3이 있다. */
const grouped = `&works&groups=${encodeURIComponent('[["밤에 읽을 책",[4,6]],["바다 이야기",[8,3]]]')}`;

async function openLibrary(page: Page, query = '') {
  await page.goto(`/app.html?library=6${query}`);
  await expect(button(page, '이어 읽기')).toBeFocused();
}

/** 책 정보에서 묶음에 넣기를 시작한다. */
async function startPutting(page: Page, title: string) {
  await button(page, `${title} 책 정보`).click();
  await button(page, /^(다른 )?묶음에 넣기$/).click();
  await expect(page.getByRole('checkbox').first()).toBeVisible();
}

const confirmPicked = (page: Page) =>
  page.getByRole('group', { name: '묶음에 넣기' }).getByRole('button', { name: '묶음에 넣기' });

test('묶음이 없으면 보기를 고르는 단추가 없고 서재가 그대로다', async ({ page }) => {
  await openLibrary(page, '&works');
  await expect(page.getByRole('radiogroup')).toHaveCount(0);
  await expect(titles(page)).toHaveCount(7);
  await expect(page.locator('[data-entry^="group-"]')).toHaveCount(0);
});

test('책 두 권을 골라 묶음을 만들면 맨 앞에 한 칸이 생기고 두 책은 그 안에 있다', async ({
  page,
}) => {
  await openLibrary(page);
  await startPutting(page, '달빛 정류장');
  await expect(checkbox(page, /^달빛 정류장/)).toBeChecked();
  await checkbox(page, /^별을 세는 밤/).click();
  await expect(page.getByText('2권 고름')).toBeVisible();
  await confirmPicked(page).click();
  // 묶음이 하나도 없으면 고를 것이 없다.
  await expect(dialog(page, '묶음에 넣기').getByRole('combobox')).toHaveCount(0);
  await expect(page.getByLabel('묶음 이름')).toBeFocused();
  await page.getByLabel('묶음 이름').fill('밤에 읽을 책');
  await page.keyboard.press('Enter');

  await expect(panel(page, '묶음 정보')).toContainText('묶음 · 2권');
  expect(await calls(page)).toEqual([['group_create', { title: '밤에 읽을 책', books: [2, 4] }]]);
  await expect(titles(page)).toHaveText([
    '밤에 읽을 책',
    '아주 오래된 등대와 그 등대를 지키던 사람들의 긴 이야기',
    '유리 정원',
    '바람이 머무는 언덕',
    '겨울 바다의 편지',
  ]);
  // 권수는 그대로고, 이어 읽기 카드는 모든 책에서 고른다.
  await expect(page.getByText('6권', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: /달빛 정류장/ })).toBeVisible();
  // 닫으면 새 묶음의 칸이다.
  await button(page, '닫기').click();
  await expect(cell(page, 'group-1')).toBeFocused();
  await expect(cell(page, 'group-1')).toHaveAttribute('aria-current', 'true');
  await expect(panel(page, '고른 책')).toContainText('묶음 · 2권');
});

test.describe('이름이 비었거나 500자를 넘으면 칸 아래에 알리고 만들지 않는다', () => {
  const tooLong = '묶음 이름은 500자까지 쓸 수 있습니다.';
  const required = '묶음 이름을 입력하세요.';

  test('만들 때', async ({ page }) => {
    await openLibrary(page);
    await startPutting(page, '달빛 정류장');
    await confirmPicked(page).click();
    const name = page.getByLabel('묶음 이름');
    await name.fill(' ');
    await page.keyboard.press('Enter');
    await expect(name).toHaveAccessibleDescription(required);
    expect(await calls(page)).toEqual([]);
    await name.fill('가'.repeat(501));
    await page.keyboard.press('Enter');
    await expect(name).toHaveAccessibleDescription(tooLong);
    await expect(name).toBeFocused();
    await expect(page.locator('[data-entry^="group-"]')).toHaveCount(0);
    await name.fill('🌙'.repeat(500));
    await page.keyboard.press('Enter');
    await expect(panel(page, '묶음 정보')).toBeVisible();
    await expect(cell(page, 'group-1')).toBeVisible();
  });

  test('고칠 때', async ({ page }) => {
    await openLibrary(page, grouped);
    await button(page, '밤에 읽을 책 묶음 정보').click();
    const name = page.getByLabel('묶음 이름');
    await expect(name).toHaveValue('밤에 읽을 책');
    await name.fill('');
    await page.keyboard.press('Enter');
    await expect(name).toHaveAccessibleDescription(required);
    await name.fill('가'.repeat(501));
    await page.keyboard.press('Enter');
    await expect(name).toHaveAccessibleDescription(tooLong);
    await name.fill(' 새벽 ');
    await page.keyboard.press('Enter');
    await expect(panel(page, '묶음 정보')).toHaveCount(0);
    await expect(button(page, '새벽 묶음 정보')).toBeFocused();
    await expect(titles(page).nth(1)).toHaveText('새벽');
    expect(await calls(page)).toEqual([
      ['group_rename', { group: 1, title: '가'.repeat(501) }],
      ['group_rename', { group: 1, title: ' 새벽 ' }],
    ]);
  });
});

test('다른 묶음에 있던 책을 넣으면 어디서 옮기는지 먼저 알린다', async ({ page }) => {
  await openLibrary(page, grouped);
  await cell(page, 'group-1').dblclick();
  await button(page, '별을 세는 밤 책 정보').click();
  await expect(panel(page, '책 정보')).toContainText('"밤에 읽을 책" 묶음에 있습니다.');
  await button(page, '다른 묶음에 넣기').click();
  // 고르는 동안에는 늘 모든 책이다.
  await expect(page.getByRole('checkbox')).toHaveCount(7);
  await checkbox(page, /^소금바람 연대기/).click();
  await expect(page.getByText('4권 고름')).toBeVisible();
  await confirmPicked(page).click();

  const asking = dialog(page, '묶음에 넣기');
  await expect(asking).toContainText('"밤에 읽을 책" 묶음에서 1권이 옮겨 옵니다.');
  await expect(asking).toContainText('"바다 이야기" 묶음에서 3권이 옮겨 옵니다.');
  await page.getByLabel('넣을 묶음').selectOption('바다 이야기');
  // 이미 그 묶음에 든 것은 옮기는 것이 아니다.
  await expect(asking).not.toContainText('"바다 이야기" 묶음에서');
  await expect(page.getByLabel('묶음 이름')).toHaveCount(0);
  expect(await calls(page)).toEqual([]);
  await asking.getByRole('button', { name: '묶음에 넣기' }).click();

  await expect.poll(() => lastCall(page)).toEqual(['group_put', { group: 2, books: [4, 7, 8, 9] }]);
  await expect(panel(page, '묶음 정보')).toContainText('묶음 · 5권');
  // 들어가 있던 묶음 안으로 돌아오고, 옮긴 책은 없다.
  await expect(heading(page)).toHaveText('밤에 읽을 책');
  await expect(titles(page)).toHaveText(['겨울 바다의 편지']);
  await button(page, '닫기').click();
  // 고른 책이 이제 이 안에 없다.
  await expect(heading(page)).toBeFocused();
});

test('묶음 정보에서 책을 더하고, 옮겨 올 책이 없으면 묻지 않는다', async ({ page }) => {
  await openLibrary(page, grouped);
  await cell(page, 'group-1').press('Alt+Enter');
  await button(page, '책 더하기').click();
  await expect(page.getByText('"밤에 읽을 책" 묶음에 넣을 책을 고르세요.')).toBeVisible();
  await expect(checkbox(page, /^별을 세는 밤/)).toHaveCount(0);
  await expect(confirmPicked(page)).toBeDisabled();
  await checkbox(page, /^달빛 정류장/).click();
  await confirmPicked(page).click();
  await expect.poll(() => lastCall(page)).toEqual(['group_put', { group: 1, books: [2] }]);
  await expect(panel(page, '묶음 정보')).toContainText('묶음 · 3권');

  // 다른 묶음에서 옮겨 오면 정한 묶음에도 묻는다.
  await button(page, '책 더하기').click();
  await checkbox(page, /^소금바람 연대기/).click();
  await confirmPicked(page).click();
  const asking = dialog(page, '묶음에 넣기');
  await expect(asking).toContainText('"바다 이야기" 묶음에서 3권이 옮겨 옵니다.');
  await expect(asking.getByRole('combobox')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByText('3권 고름')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(cell(page, 'group-1')).toBeFocused();
  expect(await calls(page)).toHaveLength(1);
});

test('묶음에서 빼면 서재에 나오고, 초점은 옆의 단추에 있다', async ({ page }) => {
  await openLibrary(page, grouped);
  await cell(page, 'group-1').dblclick();
  await button(page, '별을 세는 밤 책 정보').click();
  await button(page, '묶음에서 빼기').click();
  await expect(button(page, '묶음에 넣기')).toBeFocused();
  expect(await calls(page)).toEqual([['group_take_out', { books: [4] }]]);
  await expect(titles(page)).toHaveText(['겨울 바다의 편지']);
  // 보던 책의 칸이 이 안에 없다.
  await button(page, '닫기').click();
  await expect(page.locator('main :focus, header :focus')).toHaveCount(1);
  await page.keyboard.press('Backspace');
  await expect(cell(page, 'group-1')).toBeFocused();
  await expect(cell(page, '4')).toBeVisible();
});

test('작품은 통째로 넣고 빼고, 작품을 풀면 파일이 그 묶음에 남는다', async ({ page }) => {
  await openLibrary(page, '&works');
  await button(page, '소금바람 연대기 작품 정보').click();
  await button(page, '묶음에 넣기').click();
  await confirmPicked(page).click();
  await page.getByLabel('묶음 이름').fill('바다');
  await page.keyboard.press('Enter');
  await expect(panel(page, '묶음 정보')).toContainText('묶음 · 3권');
  await button(page, '닫기').click();
  await cell(page, 'group-1').press('Enter');
  await expect(titles(page)).toHaveText(['소금바람 연대기']);

  await button(page, '소금바람 연대기 작품 정보').click();
  await button(page, '묶음 풀기').click();
  await expect(dialog(page, '작품 묶음을 풀까요?')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '묶음 풀기' }).click();
  await expect(heading(page)).toHaveText('바다');
  await expect(titles(page)).toHaveCount(3);
  await expect(page.getByText('3권', { exact: true })).toBeVisible();
});

test('새 작품은 처음 고른 책의 묶음에 들어가고, 묶음이 다르면 먼저 알린다', async ({ page }) => {
  await openLibrary(page, grouped);
  await button(page, '달빛 정류장 책 정보').click();
  await button(page, '작품으로 묶기').click();
  // 달빛 정류장을 빼면 별을 세는 밤이 처음 고른 책이다. 서재의 차례로는 등대가 앞이다.
  await checkbox(page, /^별을 세는 밤/).click();
  await checkbox(page, /^달빛 정류장/).click();
  await checkbox(page, /^아주 오래된 등대/).click();
  await button(page, '묶기').click();
  const asking = dialog(page, '작품으로 묶기');
  await expect(asking).toContainText('작품은 "밤에 읽을 책" 묶음에 들어갑니다.');
  await page.getByLabel('작품 제목').fill('등대의 밤');
  await page.keyboard.press('Enter');
  await expect(panel(page, '작품 정보')).toContainText('"밤에 읽을 책" 묶음에 있습니다.');
  await button(page, '닫기').click();
  // 새 작품이 든 묶음의 칸이다.
  await expect(cell(page, 'group-1')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(titles(page)).toHaveText(['등대의 밤', '겨울 바다의 편지']);
});

test('묶음을 풀면 책이 서재로 나오고 묶음의 칸만 없어진다', async ({ page }) => {
  await openLibrary(page, grouped);
  await cell(page, 'group-1').dblclick();
  await button(page, '묶음 정보').click();
  await button(page, '묶음 풀기').click();
  const asking = dialog(page, '묶음을 풀까요?');
  await expect(asking).toContainText('책과 작품, 읽던 위치, 북마크는 서재에 그대로 남습니다.');
  await expect(asking.getByRole('button', { name: '취소' })).toBeFocused();
  await asking.getByRole('button', { name: '묶음 풀기' }).click();

  await expect(heading(page)).toHaveText('서재');
  await expect(cell(page, 'group-1')).toHaveCount(0);
  await expect(cell(page, 'group-2')).toBeVisible();
  // 안에서 고른 책이 그대로 골라져 있다.
  await expect(cell(page, '4')).toBeVisible();
  await expect(cell(page, '6')).toBeVisible();
  await expect(page.locator('li :focus')).toHaveCount(1);
  expect(await calls(page)).toEqual([['group_dissolve', { group: 1 }]]);
});

test.describe('들어가고 나오기', () => {
  for (const [how, enter] of [
    ['두 번 누르면', (page: Page) => cell(page, 'group-1').dblclick()],
    ['Enter를 누르면', (page: Page) => cell(page, 'group-1').press('Enter')],
  ] as const) {
    for (const key of ['Backspace', 'Escape']) {
      test(`${how} 들어가고 ${key}로 나오면 그 칸에 초점이 있다`, async ({ page }) => {
        await openLibrary(page, grouped);
        await enter(page);
        await expect(heading(page)).toHaveText('밤에 읽을 책');
        await expect(titles(page)).toHaveText(['겨울 바다의 편지', '별을 세는 밤']);
        await expect(page.getByText('2권', { exact: true })).toBeVisible();
        await expect(page.getByRole('list', { name: '밤에 읽을 책 책' })).toBeVisible();
        await expect(cell(page, '6')).toBeFocused();
        await expect(button(page, '이어 읽기')).toHaveCount(0);
        await page.keyboard.press(key);
        await expect(heading(page)).toHaveText('서재');
        await expect(cell(page, 'group-1')).toBeFocused();
        await expect(cell(page, 'group-1')).toHaveAttribute('aria-current', 'true');
        expect(await calls(page)).toEqual([]);
      });
    }
  }

  test('묶음 안의 작품에서 읽고 닫아도 한 단계씩 나온다', async ({ page }) => {
    await openLibrary(page, grouped);
    await cell(page, 'group-2').press('Enter');
    await expect(cell(page, 'work-1')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(heading(page)).toHaveText('소금바람 연대기');
    await expect(cell(page, '8')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.view [data-seg]').first()).toBeAttached();
    await page.keyboard.press('Control+w');
    await expect(heading(page)).toHaveText('소금바람 연대기');
    await expect(cell(page, '8')).toBeFocused();

    await button(page, '묶음으로 나가기').click();
    await expect(heading(page)).toHaveText('바다 이야기');
    await expect(cell(page, 'work-1')).toBeFocused();
    await button(page, '서재로 나가기').click();
    await expect(heading(page)).toHaveText('서재');
    await expect(cell(page, 'group-2')).toBeFocused();
  });

  test('누르고 있는 Enter와 Esc는 한 단계만 움직인다', async ({ page }) => {
    await openLibrary(page, grouped);
    await cell(page, 'group-2').focus();
    for (let i = 0; i < 8; i += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await expect(heading(page)).toHaveText('바다 이야기');
    await page.keyboard.press('Enter');
    await expect(heading(page)).toHaveText('소금바람 연대기');
    for (let i = 0; i < 8; i += 1) await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await expect(heading(page)).toHaveText('바다 이야기');
    expect(await calls(page)).toEqual([]);
  });

  test('네 번 빠르게 눌러도 묶음 안에 머문다', async ({ page }) => {
    await openLibrary(page, grouped);
    const box = (await cell(page, 'group-2').boundingBox())!;
    await page.mouse.move(box.x + 70, box.y + 100);
    for (let clickCount = 1; clickCount <= 4; clickCount += 1) {
      await page.mouse.down({ clickCount });
      await page.mouse.up({ clickCount });
    }
    await expect(heading(page)).toHaveText('바다 이야기');
    await page.waitForTimeout(100);
    await expect(heading(page)).toHaveText('바다 이야기');
    expect(await calls(page)).toEqual([]);
  });

  test('읽는 동안 묶음에 있는 다른 책을 열었으면 그 묶음 안으로 돌아온다', async ({ page }) => {
    await openLibrary(page, grouped);
    await cell(page, 'group-2').press('Enter');
    await cell(page, 'work-1').press('Enter');
    await expect(heading(page)).toHaveText('소금바람 연대기');
    await page.keyboard.press('Enter');
    await expect(page.locator('.view [data-seg]').first()).toBeAttached();
    const openAnother = (book: number) =>
      page.evaluate((book) => {
        const detail = { type: 'open_requested', book };
        dispatchEvent(new CustomEvent('app-event', { detail }));
      }, book);
    await openAnother(3);
    await expect.poll(() => lastCall(page)).toEqual(['reader_open', 3]);
    await expect(page.locator('.view [data-seg]').first()).toBeAttached();
    await page.keyboard.press('Control+w');
    await expect(heading(page)).toHaveText('바다 이야기');
    await expect(cell(page, '3')).toHaveAttribute('aria-current', 'true');
  });

  test('이어 읽기 카드의 책이 묶음 안에 있어도 닫으면 카드에 초점이 있다', async ({ page }) => {
    await openLibrary(page, grouped);
    await page.keyboard.press('Enter');
    await expect(page.locator('.view [data-seg]').first()).toBeAttached();
    await page.keyboard.press('Control+w');
    await expect(heading(page)).toHaveText('서재');
    await expect(button(page, '이어 읽기')).toBeFocused();
    await expect(cell(page, 'group-2')).toHaveAttribute('aria-current', 'true');
  });
});

test('비운 묶음은 남고, 안에서 비면 알린다', async ({ page }) => {
  await openLibrary(page, `&groups=${encodeURIComponent('[["혼자",[4]]]')}`);
  await cell(page, 'group-1').press('Enter');
  await button(page, '별을 세는 밤 책 정보').click();
  await button(page, '묶음에서 빼기').click();
  await expect(page.getByText('묶음에 책이 없습니다.')).toBeVisible();
  await button(page, '닫기').click();
  await expect(heading(page)).toBeFocused();
  await page.keyboard.press('Backspace');
  await expect(cell(page, 'group-1')).toBeFocused();
  await expect(cell(page, 'group-1')).toHaveAccessibleName('혼자 묶음 · 0권');
  // 빈 묶음에 들어가도 Esc로 나온다.
  await page.keyboard.press('Enter');
  await expect(heading(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(cell(page, 'group-1')).toBeFocused();
});

test.describe('모든 책 보기', () => {
  test('모든 책을 고르면 한 격자에 보이고 다시 켜도 남는다', async ({ page }) => {
    await openLibrary(page, grouped);
    const choices = page.getByRole('radiogroup', { name: '보기' });
    await expect(choices.getByRole('radio', { name: '묶음별' })).toBeChecked();
    await expect(titles(page)).toHaveCount(5);
    await expect(page.getByRole('list', { name: '묶음과 책' })).toBeVisible();
    await choices.getByRole('radio', { name: '모든 책' }).check();
    await expect(titles(page)).toHaveCount(7);
    await expect(page.getByRole('list', { name: '모든 책' })).toBeVisible();
    await expect(page.locator('[data-entry^="group-"]')).toHaveCount(0);
    expect(await page.locator('html').getAttribute('data-saved')).toBe('{"library.view":"all"}');

    await page.goto(`/app.html?library=6${grouped}&settings={"library.view":"all"}`);
    await expect(button(page, '이어 읽기')).toBeFocused();
    await expect(titles(page)).toHaveCount(7);
    await expect(choices.getByRole('radio', { name: '모든 책' })).toBeChecked();
    // 작품으로 들어가는 것은 같다.
    await cell(page, 'work-1').press('Enter');
    await expect(choices).toHaveCount(0);
    await button(page, '서재로 나가기').click();
    await choices.getByRole('radio', { name: '묶음별' }).check();
    await expect(titles(page)).toHaveCount(5);
  });

  test('모든 책을 보면서 묶음에 넣으면 묶음 정보로 알리고, 닫으면 넣은 책이다', async ({
    page,
  }) => {
    await openLibrary(page, `${grouped}&settings={"library.view":"all"}`);
    await startPutting(page, '달빛 정류장');
    await confirmPicked(page).click();
    await page.getByLabel('넣을 묶음').selectOption('밤에 읽을 책');
    await dialog(page, '묶음에 넣기').getByRole('button', { name: '묶음에 넣기' }).click();
    await expect(panel(page, '묶음 정보')).toContainText('묶음 · 3권');
    await expect(titles(page)).toHaveCount(7);
    await button(page, '닫기').click();
    await expect(cell(page, '2')).toBeFocused();
  });

  test('저장하지 못하면 알리고 앞의 보기로 돌아간다', async ({ page }) => {
    await openLibrary(page, `${grouped}&settings_set_once=internal`);
    await page.getByRole('radio', { name: '모든 책' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('radio', { name: '묶음별' })).toBeChecked();
    await expect(titles(page)).toHaveCount(5);
  });
});

test.describe('실패와 늦은 답', () => {
  test('넣지 못하면 알리고 고르던 것이 그대로다', async ({ page }) => {
    await openLibrary(page, `${grouped}&group_put=internal`);
    await cell(page, 'group-1').press('Alt+Enter');
    await button(page, '책 더하기').click();
    await checkbox(page, /^달빛 정류장/).click();
    await confirmPicked(page).click();
    await expect(dialog(page, '예상하지 못한 문제가 생겼습니다.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(checkbox(page, /^달빛 정류장/)).toBeChecked();
    await confirmPicked(page).click();
    await expect(panel(page, '묶음 정보')).toContainText('묶음 · 3권');
  });

  test('답이 늦을 때 Enter를 여러 번 눌러도 묶음은 하나만 생긴다', async ({ page }) => {
    await openLibrary(page, '&group_ms=300');
    await startPutting(page, '달빛 정류장');
    await confirmPicked(page).click();
    await page.getByLabel('묶음 이름').fill('밤');
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('Enter');
    await expect(panel(page, '묶음 정보')).toBeVisible();
    expect(await calls(page)).toHaveLength(1);
    await expect(page.locator('[data-entry^="group-"]')).toHaveCount(1);
  });

  test('빼는 답이 늦을 때 책을 열었다가 닫아도 묶음에서 빠져 있다', async ({ page }) => {
    await openLibrary(page, `${grouped}&group_ms=300`);
    await cell(page, 'group-1').press('Enter');
    await button(page, '별을 세는 밤 책 정보').click();
    await button(page, '묶음에서 빼기').click();
    await button(page, '별을 세는 밤 읽기').click();
    await expect(page.locator('.view [data-seg]').first()).toBeAttached();
    await page.waitForTimeout(400);
    await page.keyboard.press('Control+w');
    await expect(heading(page)).toHaveText('서재');
    await expect(cell(page, '4')).toHaveAttribute('aria-current', 'true');
  });
});

test('좁은 창과 큰 글자에서도 긴 묶음 이름이 넘치지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 360 });
  const long = '가'.repeat(500);
  await openLibrary(page, `&groups=${encodeURIComponent(JSON.stringify([[long, [4]]]))}`);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  expect(await overflow()).toBe(0);
  await button(page, '달빛 정류장 책 정보').click();
  await button(page, '묶음에 넣기').click();
  await confirmPicked(page).click();
  await page.getByLabel('넣을 묶음').selectOption(long);
  const asking = dialog(page, '묶음에 넣기');
  expect(await asking.evaluate((each) => each.scrollWidth - each.clientWidth)).toBe(0);
  await asking.getByRole('button', { name: '묶음에 넣기' }).click();
  await expect(dialog(page, '묶음 정보')).toBeVisible();
  await button(page, '닫기').click();
  await cell(page, 'group-1').press('Enter');
  await expect(heading(page)).toHaveText(long);
  expect(await overflow()).toBe(0);
  expect((await heading(page).boundingBox())!.height).toBeLessThan(200);
});

test.describe('깨 보기', () => {
  test('묶음 안에서 정렬을 바꾸면 안의 책도 그 순서고 안에 머문다', async ({ page }) => {
    await openLibrary(page, `&groups=${encodeURIComponent('[["모음",[1,2,4]]]')}`);
    await cell(page, 'group-1').press('Enter');
    await expect(titles(page)).toHaveText(['달빛 정류장', '바람이 머무는 언덕', '별을 세는 밤']);
    await page.getByLabel('정렬').selectOption('추가한 순');
    await expect(titles(page)).toHaveText(['별을 세는 밤', '달빛 정류장', '바람이 머무는 언덕']);
    await expect(heading(page)).toHaveText('모음');
  });

  test('묶음 정보를 연 채로 보기를 바꿔도 패널이 그대로다', async ({ page }) => {
    await openLibrary(page, grouped);
    await button(page, '밤에 읽을 책 묶음 정보').click();
    await page.getByRole('radio', { name: '모든 책' }).check();
    await expect(panel(page, '묶음 정보')).toContainText('밤에 읽을 책');
    await button(page, '묶음 풀기').click();
    await page.getByRole('dialog').getByRole('button', { name: '묶음 풀기' }).click();
    await expect(panel(page, '묶음 정보')).toHaveCount(0);
    await expect(titles(page)).toHaveCount(7);
    // 남은 묶음까지 풀면 보기를 고르는 단추도 없다.
    await page.getByRole('radio', { name: '묶음별' }).check();
    await button(page, '바다 이야기 묶음 정보').click();
    await button(page, '묶음 풀기').click();
    await page.getByRole('dialog').getByRole('button', { name: '묶음 풀기' }).click();
    await expect(page.getByRole('radiogroup')).toHaveCount(0);
    await expect(titles(page)).toHaveCount(7);
    await expect(page.locator('main :focus, header :focus')).toHaveCount(1);
  });

  test('묶음 안에서 서재의 마지막 책을 빼면 빈 서재로 나온다', async ({ page }) => {
    await page.goto(`/app.html?library=1&groups=${encodeURIComponent('[["혼자",[1]]]')}`);
    await cell(page, 'group-1').press('Enter');
    await button(page, '바람이 머무는 언덕 책 정보').click();
    await button(page, '서재에서 빼기').click();
    await page.getByRole('dialog').getByRole('button', { name: '빼기' }).click();
    await expect(page.getByText('아직 서재에 책이 없습니다')).toBeVisible();
    await expect(heading(page)).toHaveText('서재');
    await expect(page.getByRole('radiogroup')).toHaveCount(0);
  });

  test('빼기를 이어서 두 번 눌러도 한 번 뺀 것과 같다', async ({ page }) => {
    await openLibrary(page, `${grouped}&group_ms=200`);
    await cell(page, 'group-1').press('Enter');
    await button(page, '별을 세는 밤 책 정보').click();
    await button(page, '묶음에서 빼기').dblclick();
    await expect(button(page, '묶음에 넣기')).toBeFocused();
    await expect(titles(page)).toHaveText(['겨울 바다의 편지']);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('넣는 답이 늦을 때 고르기를 그만둬도 넣은 결과가 보인다', async ({ page }) => {
    await openLibrary(page, `${grouped}&group_ms=300`);
    await cell(page, 'group-1').press('Alt+Enter');
    await button(page, '책 더하기').click();
    await checkbox(page, /^달빛 정류장/).click();
    await confirmPicked(page).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(panel(page, '묶음 정보')).toContainText('묶음 · 3권');
    await expect(titles(page)).toHaveCount(4);
  });

  test('읽는 동안 그 책이 묶음에서 빠졌으면 묶음의 첫 칸에 초점이 있다', async ({ page }) => {
    await openLibrary(page, grouped);
    await cell(page, 'group-1').press('Enter');
    await cell(page, '4').dblclick();
    await expect(page.locator('.view [data-seg]').first()).toBeAttached();
    // 화면을 거치지 않고 뺀다. 서재는 목록을 다시 받아야 안다.
    await page.evaluate(() => {
      const { invoke } = (
        window as unknown as {
          __TAURI_INTERNALS__: { invoke: (command: string, args: unknown) => Promise<unknown> };
        }
      ).__TAURI_INTERNALS__;
      return invoke('group_take_out', { books: [4] });
    });
    await page.keyboard.press('Control+w');
    await expect(titles(page)).toHaveText(['겨울 바다의 편지']);
    await expect(heading(page)).toHaveText('밤에 읽을 책');
    await expect(cell(page, '6')).toBeFocused();
  });

  test('묶음 안에서 시작한 고르기를 그만두면 그 안으로 돌아온다', async ({ page }) => {
    await openLibrary(page, grouped);
    await cell(page, 'group-1').press('Enter');
    await startPutting(page, '별을 세는 밤');
    await page.keyboard.press('Escape');
    // 그만두면 들어가 있던 묶음 안의 고르던 책이다.
    await expect(heading(page)).toHaveText('밤에 읽을 책');
    await expect(page.locator('li :focus')).toHaveCount(1);
    expect(await calls(page)).toEqual([]);
  });
});
