// 단축키 바꾸기 화면(#227, KEY-04, docs/DESIGN.md 8·10장).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import { KoreanIme } from './ime';
import { openBook, spot } from './reading';
import { expect, settled, test } from './screens';

test.use({ viewport: { width: 1280, height: 720 } });

type Custom = Record<string, string[]>;
const middle = mockBook('short').segments[1].paragraphs[8].b;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const list = (page: Page) => page.getByRole('dialog', { name: '단축키 바꾸기', exact: true });
const dialog = (page: Page, action: string) =>
  page.getByRole('dialog', { name: `${action} 키 바꾸기`, exact: true });
const status = (page: Page) => page.locator('dialog[open]').last().getByRole('status');
const slot = (page: Page) => page.getByText('새 키를 누르세요', { exact: true });
/** 동작의 창에 보이는 키. */
const shown = async (page: Page) =>
  (await page.locator('dialog[open]').last().locator('li .combo').allTextContents()).map((each) =>
    each.replace(/\s/g, ''),
  );
const saves = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.saved ?? 'null') as unknown);
const count = (page: Page, name: string) =>
  page.evaluate((name) => {
    const calls = JSON.parse(document.documentElement.dataset.calls ?? '[]') as [string][];
    return calls.filter(([each]) => each === name).length;
  }, name);
const bookmarks = (page: Page) =>
  page.evaluate(
    () => (JSON.parse(document.documentElement.dataset.shelf!).bookmarks[1] ?? []).length as number,
  );

/** 책을 열고 목록에서 [키 바꾸기]를 누른다. */
async function openList(page: Page, custom: Custom = {}, query = '') {
  await openBook(page, `short&at=${middle}${query}`, { 'keys.custom': custom });
  await page.keyboard.press('F1');
  await button(page, '키 바꾸기').click();
  await expect(list(page)).toBeVisible();
}
async function open(page: Page, action: string, custom: Custom = {}, query = '') {
  await openList(page, custom, query);
  await button(page, `${action} 키 바꾸기`).click();
  await expect(dialog(page, action)).toBeVisible();
}
/** 단추를 눌러 새 키를 기다리게 한다. */
async function wait(page: Page, name: string) {
  await button(page, name).press('Enter');
  await expect(slot(page)).toBeVisible();
}
const closeAll = async (page: Page) => {
  while (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
};
/** 키 창만 닫고, 화면에서 없어졌는지 본다. */
const closeKeys = async (page: Page) => {
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(1);
};
const row = (page: Page, name: string) =>
  list(page)
    .locator('dl > div')
    .filter({ has: button(page, `${name} 키 바꾸기`) });

test('바꾼 키가 바로 듣고, 목록과 툴팁과 안내에 보인다', async ({ page }) => {
  await open(page, '북마크 추가');
  await wait(page, 'Ctrl+B 바꾸기');
  await page.keyboard.press('Control+d');
  await expect(status(page)).toHaveText('Ctrl+D로 바꿨습니다.');
  expect(await shown(page)).toEqual(['Ctrl+D']);
  expect(await saves(page)).toEqual({ 'keys.custom': { bookmark: ['Ctrl+D'] } });
  await expect(button(page, 'Ctrl+D 바꾸기')).toBeFocused();
  expect(await bookmarks(page), '받는 동안 북마크를 넣지 않는다').toBe(0);

  await page.keyboard.press('Escape');
  await expect(button(page, '북마크 추가 키 바꾸기')).toBeFocused();
  await expect(row(page, '북마크 추가')).toContainText('바꿈');
  await expect(row(page, '목차')).not.toContainText('바꿈');

  await closeAll(page);
  await page.keyboard.press('Control+b');
  await page.keyboard.press('Control+Shift+b');
  await expect(page.getByText('북마크가 없습니다. Ctrl+D를 누르면')).toBeVisible();
  expect(await bookmarks(page)).toBe(0);
  await page.keyboard.press('Control+d');
  await expect.poll(() => bookmarks(page)).toBe(1);
  await expect(button(page, '북마크')).toHaveAttribute('title', '북마크 Ctrl+D');
});

test('키를 더하고 빼면 하나씩 저장하고, 초점이 갈 곳을 잃지 않는다', async ({ page }) => {
  await open(page, '다음 쪽');
  await wait(page, '키 더하기');
  await page.keyboard.press('F8');
  await expect(status(page)).toHaveText('F8을 더했습니다.');
  expect(await shown(page)).toEqual(['→', '↓', 'PgDn', 'Space', 'F8']);
  await expect(button(page, '키 더하기')).toBeFocused();

  await button(page, 'F8 빼기').press('Enter');
  await expect(status(page)).toHaveText('F8을 뺐습니다.');
  await expect(button(page, 'Space 빼기')).toBeFocused();
  await button(page, '→ 빼기').press('Enter');
  await expect(button(page, '↓ 빼기')).toBeFocused();
  expect(await shown(page)).toEqual(['↓', 'PgDn', 'Space']);

  await button(page, '닫기').last().click();
  await button(page, '목차 키 바꾸기').click();
  await button(page, 'Ctrl+T 빼기').press('Enter');
  await expect(dialog(page, '목차').getByText('없음')).toBeVisible();
  await expect(button(page, '키 더하기')).toBeFocused();
  await closeAll(page);
  await page.keyboard.press('Control+t');
  await settled(page);
  await expect(page.locator('aside')).toHaveCount(0);
});

test('겹치는 키는 묻고, 옮기면 두 기능을 한 번에 저장한다', async ({ page }) => {
  await open(page, '북마크 추가');
  await wait(page, 'Ctrl+B 바꾸기');
  await page.keyboard.press('Control+t');
  await expect(status(page)).toHaveText('Ctrl+T는 목차에서 쓰고 있습니다. 이 기능으로 옮길까요?');
  await expect(button(page, '옮기기')).toBeFocused();
  expect(await saves(page)).toBeNull();

  for (const way of ['Escape', '그만두기']) {
    if (way === 'Escape') await page.keyboard.press('Escape');
    else await button(page, '그만두기').click();
    await expect(button(page, '옮기기')).toHaveCount(0);
    await expect(dialog(page, '북마크 추가'), '창은 열려 있다').toBeVisible();
    await expect(button(page, 'Ctrl+B 바꾸기')).toBeFocused();
    expect(await shown(page)).toEqual(['Ctrl+B']);
    expect(await saves(page)).toBeNull();
    await wait(page, 'Ctrl+B 바꾸기');
    await page.keyboard.press('Control+t');
    await expect(button(page, '옮기기')).toBeFocused();
  }

  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText('Ctrl+T로 바꿨습니다.');
  expect(await saves(page)).toEqual({ 'keys.custom': { bookmark: ['Ctrl+T'], toc: [] } });
  await page.keyboard.press('Escape');
  await expect(row(page, '목차')).toContainText('없음');
});

test('꼭 필요한 기능의 하나뿐인 키는 옮기지도 빼지도 못하고, 할 일을 알린다', async ({ page }) => {
  await open(page, '목차', { next: ['F8'] });
  await wait(page, 'Ctrl+T 바꾸기');
  await page.keyboard.press('F8');
  await expect(status(page)).toHaveText(
    'F8은 다음 쪽의 하나뿐인 키이므로 먼저 다음 쪽에 다른 키를 더하세요.',
  );
  await expect(button(page, '옮기기')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await button(page, '다음 쪽 키 바꾸기').click();
  await button(page, 'F8 빼기').click();
  await expect(status(page)).toHaveText(
    '이 기능에는 키가 하나는 있어야 하므로 먼저 다른 키를 더하세요.',
  );
  expect(await shown(page)).toEqual(['F8']);
  expect(await saves(page)).toBeNull();
});

test('기본값으로 되돌릴 때 다른 기능이 쓰는 키면 묻는다', async ({ page }) => {
  await open(page, '북마크 추가', { bookmark: ['Ctrl+D'], bookmarks: ['Ctrl+B'], mode: ['F9'] });
  await button(page, '기본값으로 되돌리기').click();
  await expect(status(page)).toHaveText(
    'Ctrl+B는 북마크 목록에서 쓰고 있습니다. 이 기능으로 옮길까요?',
  );
  expect(await saves(page)).toBeNull();
  await page.keyboard.press('Escape');
  await expect(button(page, '기본값으로 되돌리기')).toBeFocused();
  await page.keyboard.press('Enter');
  await button(page, '옮기기').click();
  await expect(status(page)).toHaveText('기본값으로 되돌렸습니다.');
  // 되돌리지 않은 기능은 그대로다.
  expect(await saves(page)).toEqual({ 'keys.custom': { bookmarks: [], mode: ['F9'] } });
  expect(await shown(page)).toEqual(['Ctrl+B']);
});

test('모두 기본값으로는 한 번 묻고, 바꾼 키를 모두 지운다', async ({ page }) => {
  await openList(page, { bookmark: ['Ctrl+D'], toc: [], from_the_future: ['F6'] });
  await button(page, '모두 기본값으로').click();
  await page.keyboard.press('Escape');
  await expect(button(page, '모두 기본값으로')).toBeFocused();
  expect(await saves(page)).toBeNull();
  await page.keyboard.press('Enter');
  await button(page, '모두 되돌리기').click();
  await expect(list(page).getByRole('status')).toHaveText('모두 기본값으로 되돌렸습니다.');
  expect(await saves(page)).toEqual({ 'keys.custom': {} });
  await expect(list(page).getByText('바꿈', { exact: true })).toHaveCount(0);
  await button(page, '완료').click();
  await expect(button(page, '키 바꾸기')).toBeFocused();
  await closeAll(page);
  await page.keyboard.press('Control+t');
  await expect(page.getByRole('tab', { name: '목차', exact: true })).toBeVisible();
});

test('받는 중에는 앱의 단축키가 듣지 않고 겹침만 알린다', async ({ page }) => {
  await open(page, '북마크 추가');
  for (const [key, owner] of [
    ['F11', '전체 화면'],
    ['F1', '단축키 목록'],
    ['Control+o', '파일 열기'],
    ['Control+w', '책 닫고 서재로'],
  ]) {
    await wait(page, 'Ctrl+B 바꾸기');
    await page.keyboard.press(key);
    await expect(status(page), key).toContainText(`${owner}에서 쓰고 있습니다.`);
    await page.keyboard.press('Escape');
  }
  expect(await count(page, 'window_set_fullscreen')).toBe(0);
  expect(await count(page, 'library_pick_files')).toBe(0);
  await expect(page.locator('dialog[open]')).toHaveCount(2);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  expect(await saves(page)).toBeNull();
});

test('새 키로 누른 F11을 계속 누르고 있어도 전체 화면이 켜지지 않는다', async ({ page }) => {
  await open(page, '북마크 추가');
  await wait(page, 'Ctrl+B 바꾸기');
  for (let i = 0; i < 4; i += 1) await page.keyboard.down('F11');
  await page.keyboard.up('F11');
  await settled(page);
  await expect(button(page, '옮기기')).toBeFocused();
  expect(await count(page, 'window_set_fullscreen')).toBe(0);
  // 옮긴 뒤 새로 누른 F11은 북마크 추가라, 전체 화면을 켜지 않는다.
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText('F11로 바꿨습니다.');
  await page.keyboard.press('F11');
  await settled(page);
  expect(await count(page, 'window_set_fullscreen')).toBe(0);
});

test('쓸 수 없는 키는 까닭을 알리고 계속 기다린다', async ({ page }) => {
  await open(page, '목차');
  await wait(page, 'Ctrl+T 바꾸기');
  for (const [key, reason] of [
    ['a', '글을 쓸 때 누르는 키'],
    ['Shift+1', '글을 쓸 때 누르는 키'],
    ['ArrowRight', '쪽을 넘기거나 자리를 옮기는 기능에만'],
    ['Space', '쪽을 넘기거나 자리를 옮기는 기능에만'],
    ['Enter', '단추를 누를 때 쓰는 키'],
    ['Control+c', '글을 고치거나 고를 때'],
    ['Shift+ArrowDown', '글을 고치거나 고를 때'],
    ['F10', 'Windows나 화면 읽기 프로그램이'],
    ['Alt+Space', 'Windows나 화면 읽기 프로그램이'],
    ['Control+Alt+k', '한글이나 특수 문자를'],
    ['Shift+Escape', 'Esc와 Tab은'],
    ['Alt+k', '단축키로 쓸 수 없는 키'],
  ]) {
    await page.keyboard.press(key);
    await expect(status(page), key).toContainText(reason);
    await expect(slot(page), key).toBeVisible();
  }
  // 조합 키만 눌러서는 아무 일도 없다.
  for (const key of ['Control', 'Shift', 'Alt']) await page.keyboard.press(key);
  await expect(status(page)).toContainText('단축키로 쓸 수 없는 키');
  expect(await saves(page)).toBeNull();
  await page.keyboard.press('Control+d');
  await expect(status(page)).toHaveText('Ctrl+D로 바꿨습니다.');
});

test('북마크 추가에는 Enter를, 이미 있는 키는 다시 넣지 못한다', async ({ page }) => {
  await open(page, '북마크 추가', { bookmark: ['Ctrl+D', 'F8'] });
  await wait(page, 'Ctrl+D 바꾸기');
  await page.keyboard.press('Enter');
  await expect(status(page)).toContainText('단추를 누를 때 쓰는 키');
  await page.keyboard.press('F8');
  await expect(status(page)).toHaveText('이 기능에 이미 있는 키이므로 다른 키를 누르세요.');
  // 바꾸려던 바로 그 키면 그만둔 것과 같다.
  await page.keyboard.press('Control+d');
  await expect(status(page)).toHaveText('키를 바꾸지 않았습니다.');
  await expect(slot(page)).toHaveCount(0);
  expect(await saves(page)).toBeNull();
});

test('Esc와 Tab과 떠난 초점은 받기만 끝낸다', async ({ page }) => {
  await open(page, '북마크 추가');
  await wait(page, 'Ctrl+B 바꾸기');
  await page.keyboard.press('Escape');
  await expect(slot(page)).toHaveCount(0);
  await expect(dialog(page, '북마크 추가')).toBeVisible();
  await expect(button(page, 'Ctrl+B 바꾸기')).toBeFocused();

  await wait(page, 'Ctrl+B 바꾸기');
  await page.keyboard.press('Tab');
  await expect(slot(page)).toHaveCount(0);
  await expect(button(page, 'Ctrl+B 빼기')).toBeFocused();

  await wait(page, 'Ctrl+B 바꾸기');
  await dialog(page, '북마크 추가').getByRole('heading').click();
  await expect(slot(page)).toHaveCount(0);
  await page.keyboard.press('Control+d');
  expect(await saves(page)).toBeNull();
  await page.keyboard.press('Escape');
  await expect(dialog(page, '북마크 추가')).toHaveCount(0);
  await expect(list(page)).toBeVisible();
});

for (const key of ['Enter', 'Space']) {
  test(`[바꾸기]를 ${key}로 누르고 있어도 그 키가 새 키로 들어가지 않는다`, async ({ page }) => {
    await open(page, key === 'Enter' ? '도구 막대 열고 닫기' : '다음 쪽', { open_bar: ['F2'] });
    await button(page, key === 'Enter' ? 'F2 바꾸기' : '→ 바꾸기').focus();
    for (let i = 0; i < 5; i += 1) await page.keyboard.down(key);
    await page.keyboard.up(key);
    await expect(slot(page)).toBeVisible();
    await settled(page);
    expect(await saves(page)).toBeNull();
  });
}

test('두 번 누른 마우스는 받기를 곧바로 그만두거나 키를 둘 빼지 않는다', async ({ page }) => {
  await open(page, '다음 쪽');
  await button(page, '→ 바꾸기').dblclick();
  await expect(slot(page)).toBeVisible();
  await button(page, '그만두기').click({ delay: 600 });
  await expect(slot(page)).toHaveCount(0);
  await button(page, '→ 빼기').dblclick();
  await expect(status(page)).toHaveText('→를 뺐습니다.');
  expect(await shown(page)).toEqual(['↓', 'PgDn', 'Space']);
});

test('한글 상태에서 누른 키도 자판의 자리로 적고, 입력기가 먼저 받은 키는 무시한다', async ({
  page,
}) => {
  await open(page, '북마크 추가');
  await wait(page, 'Ctrl+B 바꾸기');
  const send = (key: string, code: string) =>
    page.evaluate(
      ([key, code]) =>
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            code,
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        ),
      [key, code],
    );
  await send('Process', 'KeyO');
  await settled(page);
  await expect(slot(page)).toBeVisible();
  expect(await count(page, 'library_pick_files')).toBe(0);
  await send('ㅇ', 'KeyD');
  await expect(status(page)).toHaveText('Ctrl+D로 바꿨습니다.');
  // 닫고 검색 칸에서 조합하는 중이면 글자만 확정한다.
  await closeAll(page);
  await page.keyboard.press('Control+f');
  const ime = await KoreanIme.on(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.press('KeyD', { ctrl: true });
  await settled(page);
  expect(await bookmarks(page)).toBe(0);
});

test('저장하지 못하면 알리고 앞의 키로 돌아간다', async ({ page }) => {
  await open(page, '북마크 추가', {}, '&settings_set=internal');
  await wait(page, 'Ctrl+B 바꾸기');
  await page.keyboard.press('Control+d');
  const failed = page.getByRole('dialog', { name: '예상하지 못한 문제가 생겼습니다.' });
  await expect(failed).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(failed).toHaveCount(0);
  expect(await shown(page)).toEqual(['Ctrl+B']);
  await expect(status(page)).toHaveText('');
  await closeAll(page);
  await page.keyboard.press('Control+b');
  await expect.poll(() => bookmarks(page)).toBe(1);
});

test('저장이 늦어도 이어서 바꾼 것이 모두 남는다', async ({ page }) => {
  await open(page, '다음 쪽', {}, '&settings_ms=400');
  for (const key of ['F6', 'F7', 'F8']) {
    await wait(page, '키 더하기');
    await page.keyboard.press(key);
  }
  await button(page, '→ 빼기').click();
  expect(await shown(page)).toEqual(['↓', 'PgDn', 'Space', 'F6', 'F7', 'F8']);
  await closeAll(page);
  await expect
    .poll(() => saves(page))
    .toEqual({ 'keys.custom': { next: ['↓', 'PgDn', 'Space', 'F6', 'F7', 'F8'] } });
});

/** 붙잡아 둔 저장을 보낸다. 첫 저장은 실패한다. */
const release = (page: Page) => page.evaluate(() => dispatchEvent(new Event('saves-go')));
const failsFirst = '&saves_wait&settings_set_once=internal';

test('앞의 저장만 실패하면 앞의 키는 돌아가고, 창을 닫은 뒤에도 뒤의 키는 저장된다', async ({
  page,
}) => {
  await open(page, '북마크 추가', {}, failsFirst);
  await wait(page, 'Ctrl+B 바꾸기');
  await page.keyboard.press('Control+d');
  await closeKeys(page);
  await button(page, '목차 키 바꾸기').click();
  await wait(page, 'Ctrl+T 바꾸기');
  await page.keyboard.press('F8');
  await expect.poll(() => shown(page)).toEqual(['F8']);
  await page.keyboard.press('Escape');
  await expect(row(page, '북마크 추가')).toContainText('바꿈');

  await release(page);
  const failed = page.getByRole('dialog', { name: '예상하지 못한 문제가 생겼습니다.' });
  await expect(failed).toBeVisible();
  await expect.poll(() => saves(page)).toEqual({ 'keys.custom': { toc: ['F8'] } });
  await page.keyboard.press('Escape');
  await expect(failed).toHaveCount(0);
  await expect(row(page, '북마크 추가')).not.toContainText('바꿈');
  await expect(row(page, '목차')).toContainText('바꿈');
  await closeAll(page);
  await page.keyboard.press('Control+d');
  await page.keyboard.press('Control+b');
  await expect.poll(() => bookmarks(page)).toBe(1);
  await page.keyboard.press('F8');
  await expect(page.getByRole('tab', { name: '목차', exact: true })).toBeVisible();
});

test('저장하지 못한 키에 기댄 변경은 함께 되돌리고 알린다', async ({ page }) => {
  await open(page, '북마크 추가', {}, failsFirst);
  await wait(page, 'Ctrl+B 바꾸기');
  await page.keyboard.press('Control+t');
  await button(page, '옮기기').press('Enter');
  await button(page, 'Ctrl+T 빼기').press('Enter');
  await expect(dialog(page, '북마크 추가').getByText('없음')).toBeVisible();

  await release(page);
  await expect(
    page.getByRole('dialog', { name: '예상하지 못한 문제가 생겼습니다.' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  const reverted = page.getByRole('dialog', {
    name: '앞의 키를 저장하지 못해 이어서 바꾼 키도 되돌렸습니다.',
  });
  await expect(reverted).toContainText('지금 키를 확인하고 다시 바꾸세요.');
  await page.keyboard.press('Escape');
  await expect(reverted).toHaveCount(0);
  expect(await shown(page)).toEqual(['Ctrl+B']);
  await expect(status(page)).toHaveText('');
  expect(await saves(page)).toBeNull();
  await page.keyboard.press('Escape');
  await expect(row(page, '목차')).not.toContainText('없음');
});

const internal = '예상하지 못한 문제가 생겼습니다.';
const chained = '앞의 키를 저장하지 못해 이어서 바꾼 키도 되돌렸습니다.';
/** 떠 있는 오류 창들을 Esc로 차례로 닫는다. */
async function closeAlerts(page: Page, ...names: string[]) {
  for (const name of names) {
    const alert = page.getByRole('dialog', { name, exact: true });
    await expect(alert).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(alert).toHaveCount(0);
  }
}
/** 기능에 F8을 더하고 저장을 붙잡아 둔다. 놓으면 실패한다. */
async function addF8(page: Page, action = '북마크 추가', custom: Custom = {}) {
  await open(page, action, custom, failsFirst);
  await wait(page, '키 더하기');
  await page.keyboard.press('F8');
  await expect(button(page, 'F8 바꾸기')).toBeVisible();
}

for (const { having, action, custom, left, focused } of [
  { having: '하나인', action: '북마크 추가', left: ['Ctrl+B'], focused: 'Ctrl+B 바꾸기' },
  {
    having: '여럿인',
    action: '다음 쪽',
    left: ['→', '↓', 'PgDn', 'Space'],
    focused: 'Space 바꾸기',
  },
  {
    having: '없던',
    action: '북마크 추가',
    custom: { bookmark: [] },
    left: [],
    focused: '키 더하기',
  },
]) {
  test(`키가 ${having} 기능에 더한 키를 이어서 바꾸다 앞의 저장이 실패하면 초점이 [${focused}]로 간다`, async ({
    page,
  }) => {
    await addF8(page, action, custom);
    await wait(page, 'F8 바꾸기');
    await page.keyboard.press('F9');
    await expect.poll(() => shown(page)).toEqual([...left, 'F9']);
    await expect(button(page, 'F9 바꾸기')).toBeFocused();
    await release(page);
    await closeAlerts(page, internal, chained);
    expect(await shown(page)).toEqual(left);
    await expect(button(page, focused)).toBeFocused();
  });
}

test('오류 창을 주 단추로 닫아도 초점이 남은 단추로 간다', async ({ page }) => {
  // 주 단추를 누르면 close 이벤트가 오기 전에 창이 화면에서 없어진다.
  await open(page, '북마크 추가', {}, '&saves_wait&settings_set_once=db_corrupt');
  await wait(page, '키 더하기');
  await page.keyboard.press('F8');
  await button(page, 'F8 바꾸기').focus();
  await release(page);
  await button(page, '데이터 폴더 열기').press('Enter');
  await expect(page.locator('dialog')).toHaveCount(2);
  await expect(button(page, 'Ctrl+B 바꾸기')).toBeFocused();
});

test('더한 키에서 새 키를 기다리다 앞의 저장이 실패하면 그만 기다리고 초점이 남은 단추로 간다', async ({
  page,
}) => {
  await addF8(page);
  await wait(page, 'F8 바꾸기');
  await release(page);
  await closeAlerts(page, internal);
  await expect(button(page, 'Ctrl+B 바꾸기')).toBeFocused();
  await expect(slot(page)).toHaveCount(0);
  await expect(status(page)).toHaveText('');
  await page.keyboard.press('F9');
  await settled(page);
  expect(await shown(page), '더는 새 키로 받지 않는다').toEqual(['Ctrl+B']);
  expect(await saves(page)).toBeNull();
});

for (const answer of ['옮기기', '그만두기']) {
  test(`더한 키의 자리로 옮길지 묻는 동안 앞의 저장이 실패해도 [${answer}] 뒤에 초점을 잃지 않는다`, async ({
    page,
  }) => {
    await addF8(page);
    await wait(page, 'F8 바꾸기');
    await page.keyboard.press('Control+t');
    await expect(button(page, '옮기기')).toBeFocused();
    await release(page);
    await closeAlerts(page, internal);
    await expect(button(page, '옮기기')).toBeFocused();
    await button(page, answer).press('Enter');
    if (answer === '옮기기') await closeAlerts(page, chained);
    await expect(button(page, 'Ctrl+B 바꾸기')).toBeFocused();
    expect(await shown(page)).toEqual(['Ctrl+B']);
    expect(await saves(page)).toBeNull();
  });
}

for (const [first, next, title] of [
  ['북마크 추가 키 바꾸기', '북마크 목록 키 바꾸기', '북마크 목록 키 바꾸기'],
  ['북마크 추가 키 바꾸기', '북마크 추가 키 바꾸기', '북마크 추가 키 바꾸기'],
  ['모두 기본값으로', '모두 기본값으로', '단축키를 모두 기본값으로 되돌릴까요?'],
]) {
  test(`[${first}] 창을 닫자마자 [${next}]를 눌러도 새 창이 열린다`, async ({ page }) => {
    await openList(page);
    await button(page, first).press('Enter');
    await expect(page.locator('dialog[open]')).toHaveCount(2);
    // close 이벤트는 이 함수가 끝난 뒤에 온다. 키를 몰아 보내면 이벤트가 먼저 올 때도 있다.
    await button(page, next).evaluate((next: HTMLElement) => {
      [...document.querySelectorAll('dialog')].at(-1)!.close();
      next.focus();
      next.click();
    });
    await settled(page);
    await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible();
    await expect(page.locator('dialog')).toHaveCount(2);
    // 새 창의 닫기도 듣고, 누른 단추로 돌아온다.
    await closeKeys(page);
    await expect(list(page)).toBeVisible();
    await expect(button(page, next)).toBeFocused();
  });
}

test('키는 여덟 개까지 넣는다', async ({ page }) => {
  const next = ['→', '↓', 'PgDn', 'Space', 'F6', 'F7', 'F8', 'F9'];
  await open(page, '다음 쪽', { next });
  await button(page, '키 더하기').click();
  await expect(status(page)).toHaveText('키는 8개까지 넣을 수 있으므로 먼저 하나를 빼세요.');
  await expect(slot(page)).toHaveCount(0);
  await wait(page, 'F9 바꾸기');
  await page.keyboard.press('Control+Space');
  await expect(status(page)).toHaveText('Ctrl+Space로 바꿨습니다.');
});

test('설정을 읽지 못했으면 목록만 열리고 [키 바꾸기]가 없다', async ({ page }) => {
  await page.goto('/app.html?settings_get=internal');
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.keyboard.press('F1');
  await expect(page.getByRole('dialog', { name: '단축키', exact: true })).toBeVisible();
  await expect(button(page, '닫기').last()).toBeVisible();
  await expect(button(page, '키 바꾸기')).toHaveCount(0);
});

test('키 창이 떠 있을 때 새 책이 열리면 모두 닫히고 새 책에서 키가 듣는다', async ({ page }) => {
  await open(page, '다음 쪽', {}, '&library=3');
  await wait(page, '키 더하기');
  await page.evaluate(() =>
    dispatchEvent(new CustomEvent('app-event', { detail: { type: 'open_requested', book: 8 } })),
  );
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
  const start = await spot(page);
  await page.keyboard.press('PageDown');
  await expect.poll(() => spot(page)).not.toBe(start);
});

test('"열린 것 닫기"는 바꿀 수 없다고 적고, 한 줄에 기능 하나씩 보인다', async ({ page }) => {
  await openList(page);
  await expect(button(page, '다음 쪽 키 바꾸기')).toBeFocused();
  const fixed = list(page).locator('dl > div').filter({ hasText: '열린 것 닫기' });
  await expect(fixed).toContainText('바꿀 수 없음');
  await expect(fixed.getByRole('button')).toHaveCount(0);
  await expect(list(page).getByRole('button', { name: / 키 바꾸기$/ })).toHaveCount(27);
  for (const name of ['글자 크기 줄이기', '고른 파일을 위로 옮기기']) {
    await expect(row(page, name)).toHaveCount(1);
  }
});

test('가장 작은 창에서도 키보드만으로 바꾸고, 까닭이 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 300 });
  await openList(page);
  for (let i = 0; i < 30; i += 1) {
    if (await button(page, '북마크 추가 키 바꾸기').evaluate((e) => e === document.activeElement))
      break;
    await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Enter');
  await wait(page, '키 더하기');
  await page.keyboard.press('a');
  await expect(status(page).getByText('글을 쓸 때 누르는 키')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Control+t');
  await expect(button(page, '옮기기')).toBeInViewport({ ratio: 1 });
  await expect(status(page).getByText('Ctrl+T는 목차에서')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect(status(page).getByText('Ctrl+T를 더했습니다.')).toBeInViewport({ ratio: 1 });

  // 키가 네 개면 첫 줄에서 거절한 까닭이 창 밖에 있어 보이는 자리로 옮겨야 한다.
  await closeKeys(page);
  await button(page, '다음 쪽 키 바꾸기').press('Enter');
  await wait(page, '→ 바꾸기');
  await page.keyboard.press('a');
  await expect(status(page).getByText('글을 쓸 때 누르는 키')).toBeInViewport({ ratio: 1 });
});
