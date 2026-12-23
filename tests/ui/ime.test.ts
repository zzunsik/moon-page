// 한글 조합을 끝낸 키는 뗄 때까지 다른 일을 하지 않는다(#126, NF-ENV-06, docs/DESIGN.md 10장).
import type { Page } from '@playwright/test';
import { KoreanIme } from './ime';
import { openBook } from './reading';
import { expect, test } from './screens';

test.use({ viewport: { width: 1280, height: 720 } });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const count = (page: Page, name: string) =>
  page.evaluate((name) => {
    const calls = JSON.parse(document.documentElement.dataset.calls ?? '[]') as [string][];
    return calls.filter(([each]) => each === name).length;
  }, name);
/** 늦게 일어나는 것까지 본다. */
const settle = (page: Page) => page.waitForTimeout(250);

const infoTitle = (page: Page) => page.getByLabel('제목', { exact: true });
const workTitle = (page: Page) => page.getByRole('textbox', { name: '작품 제목' });
const query = (page: Page) => page.getByRole('textbox', { name: '찾을 말' });
const shortcuts = (page: Page) => page.getByRole('dialog', { name: '단축키', exact: true });

async function openInfo(page: Page) {
  await page.goto('/app.html?library=6');
  await button(page, '달빛 정류장 책 정보').click();
  await infoTitle(page).fill('');
}

/** 책 고르기 막대를 띄운다. */
async function pickBooks(page: Page) {
  await page.goto('/app.html?library=6');
  await button(page, '달빛 정류장 책 정보').click();
  await button(page, '작품으로 묶기').click();
  await page.getByRole('checkbox').nth(1).press('Space');
}

async function openGroupDialog(page: Page) {
  await pickBooks(page);
  await button(page, '묶기').click();
  await workTitle(page).fill('');
}

/** 어떤 순서로 왔는지 적어 둔다. */
const record = (page: Page) =>
  page.evaluate(() => {
    const events: unknown[] = [];
    Object.assign(window, { events });
    for (const type of ['keydown', 'compositionend', 'keyup']) {
      const listen = (event: Event) => {
        if (!(event instanceof KeyboardEvent)) return events.push([type]);
        return events.push([type, event.key, event.code, event.keyCode, event.isComposing]);
      };
      // 앱이 막기 전에 적는다.
      document.defaultView!.addEventListener(type, listen, { capture: true });
    }
  });

test('시험이 보내는 순서가 실제 입력기의 순서와 같다', async ({ page }) => {
  await page.setContent('<input />');
  await record(page);
  await page.locator('input').focus();
  const ime = await KoreanIme.on(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.press('Escape');
  expect(await page.evaluate(() => (window as unknown as { events: unknown }).events)).toEqual([
    ['keydown', 'Process', 'Escape', 229, true],
    ['compositionend'],
    ['keydown', 'Escape', 'Escape', 27, false],
    ['keyup', 'Escape', 'Escape', 27, false],
  ]);
});

test('책 정보의 제목 칸: Enter는 글자만 확정하고, 다시 누르면 저장한다', async ({ page }) => {
  await openInfo(page);
  const ime = await KoreanIme.on(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.down('Enter');
  // 누르고 있어도 저장하지 않는다.
  for (let i = 0; i < 3; i += 1) await ime.repeat('Enter');
  await ime.up('Enter');
  await settle(page);
  await expect(infoTitle(page)).toHaveValue('달');
  await expect(infoTitle(page)).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(button(page, '달 책 정보')).toBeFocused();
});

test('책 정보의 제목 칸: Esc는 글자만 확정하고, 다시 누르면 닫는다', async ({ page }) => {
  await openInfo(page);
  const ime = await KoreanIme.on(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.press('Escape');
  await settle(page);
  await expect(infoTitle(page)).toHaveValue('달');

  await page.keyboard.press('Escape');
  await expect(infoTitle(page)).toHaveCount(0);
});

test('본문 검색 칸: Enter는 글자만 확정하고, 다시 누르면 한 번 찾는다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('Control+f');
  const ime = await KoreanIme.on(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.press('Enter');
  await settle(page);
  await expect(query(page)).toHaveValue('달');
  expect(await count(page, 'search_start')).toBe(0);

  await page.keyboard.press('Enter');
  await expect.poll(() => count(page, 'search_start')).toBe(1);
});

test('본문 검색 칸: Esc는 글자만 확정하고, 다시 누르면 서랍을 닫는다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('Control+f');
  const ime = await KoreanIme.on(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.press('Escape');
  await settle(page);
  await expect(query(page)).toHaveValue('달');

  await page.keyboard.press('Escape');
  await expect(query(page)).toHaveCount(0);
});

test('작품 제목 대화 상자: Enter는 글자만 확정하고, 다시 누르면 묶는다', async ({ page }) => {
  await openGroupDialog(page);
  const ime = await KoreanIme.on(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.press('Enter');
  await settle(page);
  await expect(workTitle(page)).toHaveValue('달');
  expect(await count(page, 'work_create')).toBe(0);

  await page.keyboard.press('Enter');
  await expect.poll(() => count(page, 'work_create')).toBe(1);
});

test('작품 제목 대화 상자: Esc는 글자만 확정하고, 다시 누르면 닫는다', async ({ page }) => {
  await openGroupDialog(page);
  const ime = await KoreanIme.on(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.press('Escape');
  await settle(page);
  await expect(workTitle(page)).toHaveValue('달');

  await page.keyboard.press('Escape');
  await expect(workTitle(page)).toHaveCount(0);
  // 뒤의 책 고르기는 그대로다.
  await expect(button(page, '묶기')).toBeVisible();
});

test('책 고르기 막대: 조합을 끝낸 Esc로는 고르기를 끝내지 않는다', async ({ page }) => {
  await pickBooks(page);
  // 고르는 동안에는 글자 칸이 없어 이벤트를 직접 보낸다.
  await page.evaluate(() => {
    const send = (type: string, key: string, isComposing: boolean) =>
      document.body.dispatchEvent(
        new KeyboardEvent(type, { key, code: 'Escape', isComposing, bubbles: true }),
      );
    send('keydown', 'Process', true);
    send('keydown', 'Escape', false);
    send('keyup', 'Escape', false);
  });
  await settle(page);
  await expect(button(page, '묶기')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(button(page, '묶기')).toHaveCount(0);
});

test('F1과 F11도 글자만 확정하고, 다시 누르면 듣는다', async ({ page }) => {
  await openInfo(page);
  const ime = await KoreanIme.on(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.press('F1');
  await settle(page);
  await expect(shortcuts(page)).toHaveCount(0);
  await ime.compose('ㅂ', '비', '빛');
  await ime.press('F11');
  await settle(page);
  expect(await count(page, 'window_set_fullscreen')).toBe(0);
  await expect(infoTitle(page)).toHaveValue('달빛');

  await page.keyboard.press('F11');
  await expect.poll(() => count(page, 'window_set_fullscreen')).toBe(1);
  await page.keyboard.press('F1');
  await expect(shortcuts(page)).toBeVisible();
});

test('Space로 조합을 끝내면 빈칸이 한 번 들어가고, 이어 누른 Enter는 바로 듣는다', async ({
  page,
}) => {
  await openInfo(page);
  const ime = await KoreanIme.on(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.press('Space');
  await expect(infoTitle(page)).toHaveValue('달 ');
  await ime.compose('ㅂ', '비', '빛');
  await ime.press('Space');
  await expect(infoTitle(page)).toHaveValue('달 빛 ');

  await page.keyboard.press('Enter');
  await expect(button(page, '달 빛 책 정보')).toBeFocused();
});

test('둘째 keydown이 오지 않았으면, 뗀 뒤 다시 누른 Enter를 바로 듣는다', async ({ page }) => {
  await openInfo(page);
  const ime = await KoreanIme.on(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.end('Enter');
  await ime.up('Enter');
  await settle(page);
  await expect(infoTitle(page)).toHaveValue('달');

  await page.keyboard.press('Enter');
  await expect(button(page, '달 책 정보')).toBeFocused();
});

test('조합 중에 창을 떠나 keyup이 오지 않았으면, 돌아와 누른 Enter를 바로 듣는다', async ({
  page,
}) => {
  await openInfo(page);
  const ime = await KoreanIme.on(page);
  await ime.compose('ㄷ', '다', '달');
  await ime.end('Enter');
  // 헤드리스 브라우저의 창은 초점을 잃지 않아 이벤트를 직접 보낸다.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await settle(page);
  await expect(infoTitle(page)).toHaveValue('달');

  await page.keyboard.press('Enter');
  await expect(button(page, '달 책 정보')).toBeFocused();
});
