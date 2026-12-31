// 서재에서 책을 열고, 읽고, 돌아오기까지.
import type { Page } from '@playwright/test';
import { answer, expect, test, waitsFor } from './screens';

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const card = (page: Page, title: string) =>
  page.getByRole('region', { name: `이어 읽기 ${title}` });
const position = (page: Page, book: number) =>
  page.evaluate(
    (book) => JSON.parse(document.documentElement.dataset.shelf!).positions[book] as number,
    book,
  );

async function read(page: Page, turns: number) {
  await expect(page.locator('.view [data-seg]').first()).toBeAttached();
  for (let i = 0; i < turns; i += 1) await page.keyboard.press('PageDown');
}

test('읽고 돌아오면 카드와 진행률이 새 위치로 바뀌고 초점이 그 책에 있다', async ({ page }) => {
  // 위치를 늦게 저장해도 저장한 뒤의 목록을 보인다.
  await page.goto('/app.html?library=6&shape=short&save_ms=300');
  await button(page, '달빛 정류장 42% · 어제').dblclick();
  await read(page, 4);
  await page.keyboard.press('Enter');
  await button(page, '서재').click();

  const percent = () =>
    card(page, '달빛 정류장')
      .innerText()
      .then((text) => Number(/(\d+)%/.exec(text)![1]));
  await expect.poll(percent).toBeGreaterThan(42);
  await expect(button(page, `달빛 정류장 ${await percent()}% · 오늘`)).toBeVisible();
  await expect(button(page, '이어 읽기')).toBeFocused();
  const left = await position(page, 2);

  // 카드로 다시 열면 그 자리고, 넘기지 않고 돌아오면 그대로다.
  const before = await percent();
  await page.keyboard.press('Enter');
  await read(page, 0);
  await page.keyboard.press('Control+w');
  await expect(button(page, '이어 읽기')).toBeFocused();
  expect(await position(page, 2)).toBe(left);
  expect(await percent()).toBe(before);
});

test('새 책을 읽고 돌아오면 이어 읽기 카드가 그 책으로 바뀐다', async ({ page }) => {
  await page.goto('/app.html?library=6&shape=short&save_ms=300');
  await button(page, '별을 세는 밤 새 책').dblclick();
  await read(page, 6);
  await page.keyboard.press('Control+w');

  await expect(card(page, '별을 세는 밤')).toContainText(/[1-9]\d*% · 오늘/);
  await expect(button(page, /^별을 세는 밤 [1-9]\d*% · 오늘$/)).toBeVisible();
  await expect(button(page, '이어 읽기')).toBeFocused();
});

test('파일이 없는 책을 열면 알리고, 닫으면 초점이 그 책에 있다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  const book = button(page, '유리 정원 파일을 찾을 수 없음');
  await book.dblclick();
  const dialog = page.getByRole('dialog', { name: '파일을 찾을 수 없습니다.' });
  await expect(dialog).toBeVisible();
  await expect(card(page, '달빛 정류장')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(book).toBeFocused();
});

test('후보 고르기를 취소하면 서재가 그대로고 초점이 열려던 책에 있다', async ({ page }) => {
  await page.goto('/app.html?library=6&choose');
  await button(page, '별을 세는 밤 새 책').dblclick();
  await expect(page.getByRole('radio')).toHaveCount(3);
  await page.keyboard.press('Escape');

  await expect(button(page, '별을 세는 밤 새 책')).toBeFocused();
  await expect(card(page, '달빛 정류장')).toContainText('42%');
  await expect(page.getByRole('listitem')).toHaveCount(6);
});

test('읽던 책을 빼면 앞서 읽던 책이 카드에 오고, 다른 책을 이어 열 수 있다', async ({ page }) => {
  await page.goto('/app.html?library=6&shape=short');
  await button(page, '별을 세는 밤 새 책').dblclick();
  await read(page, 3);
  await page.keyboard.press('Control+w');
  await expect(card(page, '별을 세는 밤')).toBeVisible();

  await button(page, '별을 세는 밤 책 정보').click();
  await button(page, '서재에서 빼기').click();
  await page.getByRole('dialog').getByRole('button', { name: '빼기' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(5);
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeFocused();
  await expect(card(page, '달빛 정류장')).toContainText('42%');

  await button(page, '겨울 바다의 편지 새 책').dblclick();
  await read(page, 3);
  await page.keyboard.press('Control+w');
  await expect(card(page, '겨울 바다의 편지')).toBeVisible();
  await expect(button(page, '이어 읽기')).toBeFocused();
});

for (const [how, late, query] of [
  ['여는 중', 'open_ms', ''],
  ['고른 책을 여는 중', 'choose_ms', '&choose'],
] as const) {
  test(`책이 다 열리기 전에 나가도 서재가 새 목록을 보인다: ${how}`, async ({ page }) => {
    await page.goto(`/app.html?library=6&shape=short&${late}=go${query}`);
    await button(page, '별을 세는 밤 새 책').dblclick();
    if (how === '고른 책을 여는 중') {
      await page.getByRole('radio', { name: /새 책/ }).check();
      await button(page, '이어 읽기').click();
    }
    await waitsFor(page, late);
    await page.keyboard.press('Control+w');
    // 기다리지 않고 서재를 먼저 보인다.
    await expect(card(page, '달빛 정류장')).toBeVisible();
    await expect(button(page, '별을 세는 밤 새 책')).toBeFocused();

    await answer(page, late);
    // 책이 열려 가장 최근에 읽은 책이 된다. 초점은 잃지 않는다.
    await expect(card(page, '별을 세는 밤')).toBeVisible();
    await expect(page.locator(':focus')).toHaveAccessibleName(/^(이어 읽기|별을 세는 밤 .*)$/);
  });
}
