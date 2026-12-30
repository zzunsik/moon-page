// 저장된 바꾼 키로 듣고 보이기(#227, docs/architecture.md 6.3절).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import { KoreanIme } from './ime';
import { openBook, spot } from './reading';
import { expect, settled, test } from './screens';

// 서랍과 시트가 본문을 덮지 않고 비키는 창이다(docs/DESIGN.md 6.1절).
test.use({ viewport: { width: 1280, height: 720 } });

type Custom = Record<string, string[]>;
const { toc, segments } = mockBook('short');
const [, second] = toc.items;
const middle = segments[1].paragraphs[Math.floor(segments[1].paragraphs.length / 4)].b;

const read = (page: Page, custom: Custom, query = `short&at=${middle}`) =>
  openBook(page, query, { 'keys.custom': custom });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const bar = (page: Page) => page.getByRole('toolbar', { name: '도구 막대', exact: true });
const list = (page: Page) => page.getByRole('dialog', { name: '단축키', exact: true });
const query = (page: Page) => page.getByRole('textbox', { name: '찾을 말' });
const bookmarks = (page: Page) =>
  page.evaluate(
    () => (JSON.parse(document.documentElement.dataset.shelf!).bookmarks[1] ?? []).length as number,
  );
const savedByte = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.shelf!).positions[1] as number);

/** 눌러서 본문이 옮겨지는지. */
async function turns(page: Page, key: string) {
  const before = await spot(page);
  await page.keyboard.press(key);
  await expect.poll(() => spot(page), key).not.toBe(before);
}
/** 눌러도 본문이 그대로인지. */
async function stays(page: Page, key: string) {
  const before = await spot(page);
  await page.keyboard.press(key);
  await page.waitForTimeout(300);
  expect(await spot(page), key).toBe(before);
}

test('다음 쪽에 더한 F8은 기본 키와 함께 듣고, 초점이 단추나 패널에 있어도 넘긴다', async ({
  page,
}) => {
  await read(page, { next: ['→', '↓', 'PgDn', 'Space', 'F8'] }, 'short');
  for (const key of ['ArrowRight', 'ArrowDown', 'PageDown', 'Space', 'F8']) await turns(page, key);

  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowLeft');
  await expect(button(page, '전체 화면')).toBeFocused();
  await turns(page, 'F8');
  await expect(button(page, '전체 화면')).toBeFocused();

  await page.keyboard.press('Control+t');
  await expect(page.locator('aside ol :focus')).toHaveCount(1);
  await turns(page, 'F8');
  await expect(page.locator('aside ol :focus')).toHaveCount(1);
});

test('패널이 본문을 덮으면 더한 키도 본문을 옮기지 않고 패널의 단추를 누르지 않는다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await read(page, { next: ['F8', 'Ctrl+Space'], chapter_end: ['F7'] });
  await page.keyboard.press('Control+t');
  await expect(page.locator('aside ol :focus')).toHaveCount(1);
  for (const key of ['F8', 'F7', 'Control+Space']) await stays(page, key);
  await expect(page.locator('aside')).toHaveCount(1);
});

test('도구 막대에 더한 F2는 열고, 막대나 그 단추에 초점이 있으면 닫는다', async ({ page }) => {
  await read(page, { open_bar: ['Enter', 'F2'] });
  await page.keyboard.press('F2');
  await expect(bar(page)).toBeFocused();
  await page.keyboard.press('F2');
  await expect(bar(page)).toHaveCount(0);

  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowLeft');
  await expect(button(page, '전체 화면')).toBeFocused();
  await page.keyboard.press('F2');
  await expect(bar(page)).toHaveCount(0);

  // Enter는 전과 같이 단추를 누르고, 패널이 막대보다 먼저 닫힌다.
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('heading', { name: '보기 설정' });
  await expect(sheet).toBeVisible();
  await page.keyboard.press('F2');
  await expect(bar(page)).toBeFocused();
  await page.keyboard.press('F2');
  await settled(page);
  await expect(bar(page)).toBeVisible();
  await expect(sheet).toBeVisible();
});

test('누르고 있는 F2는 막대를 한 번만 연다', async ({ page }) => {
  await read(page, { open_bar: ['F2'] });
  for (let i = 0; i < 6; i += 1) await page.keyboard.down('F2');
  await page.keyboard.up('F2');
  await settled(page);
  await expect(bar(page)).toBeFocused();
});

test('Ctrl+Space로 바꾼 키는 초점이 있는 단추를 함께 누르지 않는다', async ({ page }) => {
  await read(page, { bookmark: ['Ctrl+Space'] });
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await expect(button(page, '서재')).toBeFocused();
  await page.keyboard.press('Control+Space');
  await expect.poll(() => bookmarks(page)).toBe(1);
  await settled(page);
  await expect(button(page, '서재')).toBeFocused();
});

test('조합하는 중에 누른 바꾼 키는 글자만 확정하고, 한 번 더 누르면 듣는다', async ({ page }) => {
  await read(page, { next: ['→', 'F8'], bookmark: ['Ctrl+D'] });
  await page.keyboard.press('Control+f');
  const ime = await KoreanIme.on(page);

  const before = await spot(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.press('F8');
  await page.waitForTimeout(300);
  await expect(query(page)).toHaveValue('달');
  expect(await spot(page)).toBe(before);
  await turns(page, 'F8');

  await ime.compose('ㅂ', '벼', '별');
  await ime.press('KeyD', { ctrl: true });
  await page.waitForTimeout(300);
  await expect(query(page)).toHaveValue('달별');
  expect(await bookmarks(page)).toBe(0);
  await page.keyboard.press('Control+d');
  await expect.poll(() => bookmarks(page)).toBe(1);
  await expect(query(page)).toHaveValue('달별');
});

test('쪽 넘김과 이동의 키를 바꿔도 글을 고치는 키는 글자 칸이 받는다', async ({ page }) => {
  await read(page, { chapter_start: ['F7'], next: ['Ctrl+J'] });
  await page.keyboard.press('Control+f');
  await query(page).fill('달지도');
  const start = await spot(page);
  // macOS의 Chromium은 Home·End로 커서를 옮기지 않아, 칸에 그대로 넘기는지만 본다.
  const sent = ['Home', 'End', 'ArrowLeft', ' '];
  const kept = await page.evaluate(
    (keys) =>
      keys.filter((key) =>
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        ),
      ),
    sent,
  );
  expect(kept).toEqual(sent);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Space');
  await expect(query(page)).toHaveValue('달지 도');
  expect(await spot(page), '본문은 그대로다').toBe(start);

  const ime = await KoreanIme.on(page);
  await ime.compose('ㅂ', '벼', '별');
  await ime.press('Space');
  await expect(query(page)).toHaveValue('달지 별 도');

  await turns(page, 'Control+j');
  await page.keyboard.press('F7');
  await expect.poll(() => savedByte(page)).toBe(second.byte);
  await expect(query(page)).toBeFocused();
});

test('검색 결과가 있어도 Ctrl+↓로 바꾼 키를 검색 칸이 가져가지 않는다', async ({ page }) => {
  await read(page, { bookmark: ['Ctrl+↓'] });
  await page.keyboard.press('Control+f');
  await query(page).fill('지도');
  await page.keyboard.press('Enter');
  await expect(page.getByText('개를 찾았습니다.')).toBeVisible();
  await page.keyboard.press('Control+ArrowDown');
  await expect.poll(() => bookmarks(page)).toBe(1);
  await expect(query(page)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(query(page)).not.toBeFocused();
});

test('바꾼 키가 목록, 툴팁, 안내에 보이고, 뺀 키는 "없음"이다', async ({ page }) => {
  await read(page, { bookmark: ['Ctrl+M'], mode: [], toc: [], shortcuts: ['F1', 'F9'] });
  await page.keyboard.press('Enter');
  await expect(button(page, '북마크')).toHaveAttribute('title', '북마크 Ctrl+M');
  await expect(button(page, '목차')).toHaveAttribute('title', '목차');
  await expect(button(page, '검색')).toHaveAttribute('title', '검색 Ctrl+F');

  await page.keyboard.press('Control+Shift+b');
  await expect(page.getByText('북마크가 없습니다. Ctrl+M을 누르면')).toBeVisible();

  await page.keyboard.press('F9');
  const row = (name: string) =>
    list(page)
      .locator('dl > div')
      .filter({ has: page.getByText(name, { exact: true }) })
      .locator('dd');
  await expect(row('북마크 추가')).toHaveText(/^\s*Ctrl\s*\+\s*M\s*$/);
  await expect(row('페이지·스크롤 모드 바꾸기')).toHaveText('없음');
  await expect(row('목차')).toHaveText('없음');
  await expect(row('단축키 목록').locator('kbd')).toHaveText(['F1', 'F9']);
});

test('설정이 바뀌면 열려 있는 화면도 바로 새 키를 보이고 듣는다', async ({ page }) => {
  await read(page, {});
  await page.keyboard.press('Enter');
  await expect(button(page, '북마크')).toHaveAttribute('title', '북마크 Ctrl+B');
  await page.evaluate(() => {
    const detail = { 'keys.custom': { bookmark: [], open_bar: ['F2'] } };
    dispatchEvent(new CustomEvent('change-settings', { detail }));
  });
  await expect(button(page, '북마크')).toHaveAttribute('title', '북마크');
  await page.keyboard.press('Control+Shift+b');
  await expect(page.getByText('북마크가 없습니다. 도구 막대의 북마크 단추를')).toBeVisible();
});

test('파일 순서를 바꾸는 키를 바꾸면 그 키로 옮기고, 화면 읽기 프로그램과 안내에 알린다', async ({
  page,
}) => {
  const settings = encodeURIComponent(
    JSON.stringify({ 'keys.custom': { volume_up: ['Ctrl+Shift+↑'], volume_down: ['Ctrl+Space'] } }),
  );
  await page.goto(`/app.html?library=6&works&settings=${settings}`);
  await button(page, '소금바람 연대기 작품 정보').press('Enter');
  const names = page.locator('aside [aria-keyshortcuts]');
  await expect(names.first()).toHaveAttribute(
    'aria-keyshortcuts',
    'Control+Shift+ArrowUp Control+Space',
  );
  await expect(page.getByText('Ctrl+Shift+↑, Ctrl+Space로 순서를 바꿉니다.')).toBeVisible();

  const order = () => names.allTextContents();
  const [first, moving, ...rest] = await order();
  await names.nth(1).focus();
  await page.keyboard.press('Alt+ArrowUp');
  await settled(page);
  expect(await order()).toEqual([first, moving, ...rest]);
  await page.keyboard.press('Control+Shift+ArrowUp');
  await expect.poll(order).toEqual([moving, first, ...rest]);
  await page.keyboard.press('Control+Space');
  await expect.poll(order).toEqual([first, moving, ...rest]);
  await expect(page.locator('aside')).toHaveCount(1);
});

test('일부가 깨진 값이면 그 부분만 버리고 나머지 키로 읽는다', async ({ page }) => {
  await read(page, {
    from_the_future: ['F6'],
    next: [],
    toc: ['Tab', 'a'],
    bookmark: ['F8'],
    mode: ['F8'],
  });
  await turns(page, 'ArrowRight');
  await page.keyboard.press('Control+t');
  await expect(page.getByRole('tab', { name: '목차', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('F8');
  // 키 지도에서 앞에 있는 동작이 갖는다.
  await expect(page.locator('.scroller')).toBeVisible();
  expect(await bookmarks(page)).toBe(0);
});

test('다음·이전 결과의 키를 바꾸면 그 키로 결과를 옮기고, 전의 키는 듣지 않는다', async ({
  page,
}) => {
  await read(page, { next_result: ['F7'], prev_result: ['Ctrl+J'] });
  await page.keyboard.press('Control+f');
  await query(page).fill('지도');
  await page.keyboard.press('Enter');
  await expect(page.getByText('개를 찾았습니다.')).toBeVisible();
  const picked = page.locator('aside li:has([aria-current="true"])');
  const place = async () => Number(await picked.getAttribute('aria-posinset'));
  await page.keyboard.press('F7');
  await expect(picked).toHaveCount(1);
  const first = await place();
  await page.keyboard.press('F7');
  await expect.poll(place).toBe(first + 1);
  for (const key of ['F3', 'Shift+F3']) await page.keyboard.press(key);
  await settled(page);
  expect(await place()).toBe(first + 1);
  await page.keyboard.press('Control+j');
  await expect.poll(place).toBe(first);
});

test('Ctrl+Space로 바꾼 키는 켜진 테마 타일을 함께 고르지 않는다', async ({ page }) => {
  await openBook(page, `short&at=${middle}`, {
    'keys.custom': { next: ['Ctrl+Space', '→'] },
    'theme.follow_os': true,
  });
  await page.keyboard.press('Control+,');
  const follow = page.getByRole('switch', { name: 'OS 따르기' });
  await expect(follow).toBeChecked();
  await page.locator('aside input[name$="-theme"]:checked').focus();
  await turns(page, 'Control+Space');
  await settled(page);
  await expect(follow).toBeChecked();
  // 혼자 누른 Space는 그대로 타일을 고른다.
  await page.locator('aside input[name$="-theme"]:checked').focus();
  await page.keyboard.press('Space');
  await expect(follow).not.toBeChecked();
});

test('단추에 초점을 두고 Ctrl+Space를 누르고 있어도 쪽이 이어서 넘어가고 단추는 눌리지 않는다', async ({
  page,
}) => {
  await read(page, { next: ['Ctrl+Space', '→'] }, 'short');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await expect(button(page, '서재')).toBeFocused();
  const seen = new Set([await spot(page)]);
  await page.keyboard.down('Control');
  for (let i = 0; i < 4; i += 1) {
    const before = await spot(page);
    await page.keyboard.down('Space');
    await expect.poll(() => spot(page)).not.toBe(before);
    seen.add(await spot(page));
  }
  await page.keyboard.up('Space');
  await page.keyboard.up('Control');
  expect(seen.size).toBe(5);
  await settled(page);
  await expect(button(page, '서재')).toBeFocused();
});
