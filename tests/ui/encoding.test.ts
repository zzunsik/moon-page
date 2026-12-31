// 인코딩 배너와 선택기, 하드 랩 풀기 끄기(#38).
import type { Page } from '@playwright/test';
import { mockBook, type Reading } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { focusReturned } from './reading';
import { answer, expect, test } from './screens';

// 이보다 좁은 창에서는 옆 패널이 본문과 배너를 덮어 배너를 누를 수 없다(#31).
test.use({ viewport: { width: 1200, height: 720 } });

async function openBook(page: Page, query: string, settings: Partial<Settings> = {}) {
  const saved = encodeURIComponent(JSON.stringify(settings));
  await page.goto(`/app.html?book=${query}&settings=${saved}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}

type Shelf = { positions: Record<number, number>; overrides: Record<number, Reading> };
const shelf = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.shelf!) as Shelf);
const savedByte = async (page: Page) => (await shelf(page)).positions[1];
const chosen = async (page: Page, book = 1) => (await shelf(page)).overrides[book] ?? {};
/** 인코딩과 줄 잇기에 관한 명령을 부른 차례. */
const calls = (page: Page) =>
  page.evaluate(() =>
    (JSON.parse(document.documentElement.dataset.calls ?? '[]') as [string, unknown][])
      .filter(([name]) => /encoding|unwrap/.test(name))
      .map(([name, args]) => [name, ...Object.values((args ?? {}) as object).slice(1)]),
  );
const send = (page: Page, name: string, detail: unknown) =>
  page.evaluate(([name, detail]) => dispatchEvent(new CustomEvent(name as string, { detail })), [
    name,
    detail,
  ] as const);

const banner = (page: Page) => page.getByText('글자가 깨져 보이나요?');
const change = (page: Page) => page.getByRole('button', { name: '인코딩 바꾸기', exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: '어떤 글이 바르게 보이나요?' });
const choice = (page: Page, name: string) => dialog(page).getByRole('radio', { name });
const confirm = (page: Page) =>
  dialog(page).getByRole('button', { name: '이 인코딩으로 읽기', exact: true });
const unwrap = (page: Page) => page.getByRole('switch', { name: '끊긴 줄 이어 붙이기' });
const body = (page: Page) => page.getByRole('main');

/** 화면에 보이는 글을 위에서부터 `length`자까지. 빈칸은 뺀다. */
const top = (page: Page) => visible(page, 14);

const visible = (page: Page, length = Infinity) =>
  page.evaluate((length) => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    const range = document.createRange();
    let text = '';
    for (const paragraph of document.querySelectorAll<HTMLElement>('[data-p]')) {
      if (paragraph.closest('.clip.hidden:not(.leaving)')) continue;
      if (getComputedStyle(paragraph).visibility === 'hidden') continue;
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        for (let i = 0; i < node.length; i += 1) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const [rect] = range.getClientRects();
          if (!rect?.width || !node.data[i].trim()) continue;
          const middle = (rect.left + rect.right) / 2;
          if (middle < view.left || middle > view.right) continue;
          if (rect.top < view.top - 1 || rect.bottom > view.bottom + 1) continue;
          text += node.data[i];
          if (text.length === length) return text;
        }
      }
    }
    return text;
  }, length);

/** `byte`에서 시작하는 글. */
function textAt(byte: number, reading: Reading = {}, length = 14) {
  const { segment, para, ch } = mockBook('short', reading).place(byte);
  const { paragraphs } = segment;
  const rest = [paragraphs[para].t.slice(ch), ...paragraphs.slice(para + 1).map(({ t }) => t)];
  return rest.join('').replace(/\s/g, '').slice(0, length);
}

/** `byte`의 글이 화면에 보인다. */
const expectAt = (page: Page, byte: number, reading: Reading = {}) =>
  expect.poll(() => visible(page)).toContain(textAt(byte, reading, 8));

async function pick(page: Page, name: string) {
  await change(page).last().click();
  await choice(page, name).check();
  await confirm(page).click();
  await expect(dialog(page)).toBeHidden();
}

test('정상인 책과 고른 책에는 배너가 없고, 깨져 보이는 책에만 뜬다', async ({ page }) => {
  await openBook(page, 'short');
  await expect(banner(page)).toBeHidden();
  await openBook(page, 'short&detected=GBK');
  await expect(page.getByRole('status').filter({ has: banner(page) })).toBeVisible();
});

test('후보마다 첫 몇 줄을 보이고, 고르면 그 책에 저장하고 같은 자리에서 바르게 보인다', async ({
  page,
}) => {
  await openBook(page, 'short&detected=EUC-KR&at=5000');
  // 깨진 글은 브라우저와 Node가 조금 다르게 풀어, 깨졌는지만 본다.
  await expect.poll(() => visible(page)).toContain('?');

  await change(page).click();
  await expect(dialog(page).getByRole('radio')).toHaveCount(7);
  await expect(choice(page, '한국어(CP949, EUC-KR)')).toBeChecked();
  await expect(choice(page, '한국어(CP949, EUC-KR)')).toBeFocused();
  const [first] = mockBook('short').segments;
  await expect(choice(page, '유니코드(UTF-8)')).toHaveAccessibleDescription(
    new RegExp(`^${first.paragraphs[0].t}`),
  );
  await choice(page, '유니코드(UTF-8)').check();
  expect(await chosen(page), '고르기만 해서는 저장하지 않는다').toEqual({});
  await confirm(page).click();

  await expectAt(page, 5000);
  await expect(banner(page)).toBeHidden();
  await expect(page.getByText('인코딩을 바꿨습니다.')).toBeAttached();
  expect(await chosen(page)).toEqual({ encoding: 'UTF-8' });
  expect(await savedByte(page)).toBe(5000);
  // 배너가 사라져도 바로 키로 넘길 수 있다.
  await focusReturned(page);
  await page.keyboard.press('PageDown');
  await expect.poll(() => savedByte(page)).toBeGreaterThan(5000);

  await page.keyboard.press('Control+t');
  await expect(page.locator('aside').locator('ol li').first()).toContainText('1번째 정류장');
});

for (const how of ['취소', 'Escape']) {
  test(`고르지 않고 닫으면 아무것도 바뀌지 않는다: ${how}`, async ({ page }) => {
    await openBook(page, 'short&detected=GBK&at=5000');
    const before = await top(page);
    await change(page).click();
    await expect(dialog(page)).toBeVisible();
    for (let i = 0; i < 9; i += 1) await page.keyboard.press('ArrowDown');
    if (how === 'Escape') await page.keyboard.press('Escape');
    else await dialog(page).getByRole('button', { name: how }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(change(page)).toBeFocused();
    expect(await calls(page)).toEqual([['reader_encoding_preview']]);
    expect(await chosen(page)).toEqual({});
    expect(await savedByte(page)).toBe(5000);
    expect(await top(page)).toBe(before);
    await expect(banner(page)).toBeVisible();
  });
}

test('배너를 닫으면 지금 인코딩으로 적어 두고 다시 열어도 뜨지 않는다', async ({ page }) => {
  await openBook(page, 'short&detected=EUC-KR&at=5000&library=3&open=1');
  await page.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(banner(page)).toBeHidden();
  await focusReturned(page);
  await expect.poll(() => chosen(page)).toEqual({ encoding: 'EUC-KR' });
  expect(await savedByte(page)).toBe(5000);
  expect(await visible(page)).toContain('?');

  await page.keyboard.press('Control+w');
  await page.getByRole('button', { name: '이어 읽기', exact: true }).click();
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await expect(banner(page)).toBeHidden();
});

for (const mode of ['page', 'scroll'] as const) {
  test(`인코딩과 줄 잇기를 되풀이해 바꿔도 읽던 자리와 북마크가 같은 바이트에 있다: ${mode}`, async ({
    page,
  }) => {
    await openBook(page, 'short&at=5000&marks=1500,5000', { 'reader.mode': mode });
    // 글자 가운데가 아닌 곳에서 시작한다.
    const byte = 5000;
    const before = await top(page);
    await page.keyboard.press('Control+,');
    for (const [name, encoding] of [
      ['일본어', 'Shift_JIS'],
      ['유니코드(UTF-8)', 'UTF-8'],
      ['UTF-16 LE', 'UTF-16LE'],
      ['번체', 'Big5'],
      ['유니코드(UTF-8)', 'UTF-8'],
    ]) {
      await pick(page, name);
      await expect.poll(() => chosen(page)).toEqual({ encoding });
      await expect(page.locator('[data-seg]').first()).toBeAttached();
      expect(await savedByte(page), encoding).toBe(byte);
    }
    for (const on of [false, true, false, true]) {
      await unwrap(page).setChecked(on);
      await expect.poll(async () => (await chosen(page)).unwrap).toBe(on);
      expect(await savedByte(page), `줄 잇기 ${on}`).toBe(byte);
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('aside')).toBeHidden();
    await expect.poll(() => top(page)).toBe(before);
    const marks = await page.evaluate(
      () => JSON.parse(document.documentElement.dataset.shelf!).bookmarks[1] as number[],
    );
    expect(marks).toEqual([1500, 5000]);
  });
}

test('줄 잇기를 끄면 줄마다 문단이 되고, 이 책에만 저장한다', async ({ page }) => {
  await openBook(page, 'short&at=5000&library=3&open=1');
  await page.keyboard.press('Control+,');
  await expect(page.getByRole('region', { name: '이 책에만 적용' })).toBeVisible();
  await expect(unwrap(page)).toBeChecked();
  await unwrap(page).click();
  await expect(unwrap(page)).not.toBeChecked();
  await expect.poll(() => chosen(page)).toEqual({ unwrap: false });
  const { segments } = mockBook('short', { unwrap: false });
  const { segment } = mockBook('short', { unwrap: false }).place(5000);
  expect(segments[0].paragraphs.length).toBeGreaterThan(
    mockBook('short').segments[0].paragraphs.length,
  );
  await expect(
    page.locator(`.clip:not(.hidden) [data-seg="${segment.start}"] [data-p]`),
  ).toHaveCount(segment.paragraphs.length);
  expect(await page.evaluate(() => document.documentElement.dataset.saved), '설정은 그대로').toBe(
    undefined,
  );

  // 닫고 다시 열어도 그대로다.
  await page.keyboard.press('Control+w');
  await page.getByRole('button', { name: '이어 읽기', exact: true }).click();
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.keyboard.press('Control+,');
  await expect(unwrap(page)).not.toBeChecked();
});

test('서재의 설정에는 책에만 적용하는 구역이 없다', async ({ page }) => {
  await page.goto('/app.html?library=3');
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
  await expect(page.getByRole('region', { name: '이 책에만 적용' })).toHaveCount(0);
});

test('바꾸면 북마크의 글과 목차가 새 글이 된다', async ({ page }) => {
  const { segment, para, ch } = mockBook('short').place(1500);
  const at = { seg: segment.start, para, ch };
  await openBook(page, 'short&detected=EUC-KR&marks=1500');
  await page.keyboard.press('Control+Shift+B');
  const row = page.locator('aside .go');
  await expect(row).toContainText('?');
  await pick(page, '유니코드(UTF-8)');
  await expect(row).toContainText(mockBook('short').snippet(at).slice(0, 20));
  await page.locator('aside').getByRole('tab', { name: '목차' }).click();
  await expect(page.locator('aside')).toContainText('장 3개');
});

test('장을 다시 찾는 동안에도 읽을 수 있고, 다 찾으면 목차가 채워진다', async ({ page }) => {
  await openBook(page, 'short&detected=GBK&indexing');
  await send(page, 'book-event', { type: 'index_ready', toc_kind: 'parts' });
  await page.keyboard.press('Control+t');
  await expect(page.locator('aside')).toContainText('부분 3개');
  await pick(page, '유니코드(UTF-8)');
  await expect(page.locator('aside')).toContainText('목차를 만드는 중입니다.');
  // 배너가 사라져 본문이 커지면 쪽이 다시 나뉜다. 그 전에 누르면 넘긴 쪽이 아니라 앞의 쪽이 보인다.
  await expect(banner(page)).toHaveCount(0);
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await body(page).focus();
  await page.keyboard.press('PageDown');
  await expect.poll(() => savedByte(page)).toBeGreaterThan(0);
  const here = await top(page);
  await send(page, 'book-event', { type: 'index_ready', toc_kind: 'chapters' });
  await expect(page.locator('aside')).toContainText('장 3개');
  expect(await top(page), '목차가 와도 화면은 그대로다').toBe(here);
});

test('빠르게 껐다 켜면 차례대로 보내고 마지막 것이 남는다', async ({ page }) => {
  await openBook(page, 'short&at=5000&change_ms=200');
  const before = await top(page);
  await page.keyboard.press('Control+,');
  for (let i = 0; i < 4; i += 1) await unwrap(page).click();
  await expect
    .poll(() => calls(page))
    .toEqual([false, true, false, true].map((on) => ['reader_set_unwrap', on]));
  await expect.poll(async () => (await chosen(page)).unwrap).toBe(true);
  await expect(unwrap(page)).toBeChecked();
  await page.keyboard.press('Escape');
  await expect.poll(() => top(page)).toBe(before);
  expect(await savedByte(page)).toBe(5000);
});

test('바꾸는 동안 장을 고르면 새 글의 그 장으로 간다', async ({ page }) => {
  await openBook(page, 'short&change_ms=400');
  await page.keyboard.press('Control+,');
  await unwrap(page).click();
  await page.keyboard.press('Control+t');
  await page.locator('aside').getByRole('button', { name: '3번째 정류장' }).click();
  await expect.poll(() => visible(page, 6)).toBe('제3화3번째');
  await expect.poll(() => chosen(page)).toEqual({ unwrap: false });
  expect(await savedByte(page)).toBe(mockBook('short').toc.items[2].byte);
});

test('바꾸는 동안 넘긴 쪽 때문에 옛 글의 자리를 저장하지 않는다', async ({ page }) => {
  await openBook(page, 'short&at=5000&detected=GBK&change_ms=go');
  await pick(page, '유니코드(UTF-8)');
  await expect.poll(async () => (await calls(page)).length, '바꾸는 중이다').toBe(2);
  await body(page).focus();
  await page.keyboard.press('PageDown');
  await answer(page, 'change_ms');
  await expectAt(page, 5000);
  expect(await savedByte(page)).toBe(5000);
});

test('바꾸지 못하면 알리고 읽던 글과 스위치를 그대로 둔다', async ({ page }) => {
  await openBook(page, 'short&at=5000&reader_set_unwrap=io');
  const before = await top(page);
  await page.keyboard.press('Control+,');
  await unwrap(page).click();
  await expect(page.getByText('파일을 읽지 못했습니다.')).toBeVisible();
  await expect(unwrap(page)).toBeChecked();
  expect(await chosen(page)).toEqual({});
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect(unwrap(page)).not.toBeChecked();
  expect(await chosen(page)).toEqual({ unwrap: false });
  await unwrap(page).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => top(page)).toBe(before);
});

test('미리보기를 읽지 못하면 알리고, 다시 시도할 수 있다', async ({ page }) => {
  await openBook(page, 'short&detected=GBK&reader_encoding_preview=file_locked');
  await change(page).click();
  await expect(page.getByText('다른 프로그램이 파일을 쓰고 있습니다.')).toBeVisible();
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect(dialog(page)).toBeVisible();
});

test('미리보기를 기다리는 동안 또 누르거나 서재로 나가도 대화 상자가 따로 뜨지 않는다', async ({
  page,
}) => {
  await openBook(page, 'short&detected=GBK&preview_ms=go&library=3&open=1');
  await change(page).click();
  await change(page).click();
  await answer(page, 'preview_ms');
  await expect(dialog(page)).toBeVisible();
  expect(await calls(page)).toHaveLength(1);
  await page.keyboard.press('Escape');

  await change(page).click();
  await page.keyboard.press('Control+w');
  await expect(page.getByRole('heading', { name: '서재' })).toBeVisible();
  await answer(page, 'preview_ms');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('파일을 확인하기 전에 고르면 확인한 뒤에 그 책에 저장한다', async ({ page }) => {
  await openBook(page, 'short&detected=GBK&unconfirmed&marks=1500');
  await pick(page, '유니코드(UTF-8)');
  await expectAt(page, 0);
  expect(await chosen(page)).toEqual({});
  const event = { type: 'identity', kind: 'merged', book: 5, saved_byte: null };
  await send(page, 'book-event', event);
  expect(await chosen(page, 5)).toEqual({ encoding: 'UTF-8' });
  await page.keyboard.press('Control+Shift+B');
  const { segment, para, ch } = mockBook('short').place(1500);
  await expect(page.locator('aside .go')).toContainText(
    mockBook('short').snippet({ seg: segment.start, para, ch }).slice(0, 20),
  );
});

test('새 판에서도 확인하기 전에 고른 인코딩으로 북마크의 글이 바뀐다', async ({ page }) => {
  await openBook(page, 'short&detected=GBK&unconfirmed&marks=1500');
  await page.keyboard.press('Control+Shift+B');
  await pick(page, '유니코드(UTF-8)');
  await expectAt(page, 0);
  const { segment, para, ch } = mockBook('short').place(1500);
  const written = mockBook('short').snippet({ seg: segment.start, para, ch }).slice(0, 20);
  const row = page.locator('aside .go');
  await expect(row).not.toContainText(written);
  const event = { type: 'identity', kind: 'new_edition', book: 1, saved_byte: null };
  await send(page, 'book-event', event);
  await expect(row).toContainText(written);
});

test('북마크의 글을 고치는 동안에도 읽고, 다 고치면 목록이 새 글이 된다', async ({ page }) => {
  await openBook(page, 'short&detected=GBK&marks=1500&rewrite_ms=go');
  await page.keyboard.press('Control+Shift+B');
  await pick(page, '유니코드(UTF-8)');
  await expectAt(page, 0);
  await expect(body(page)).toContainText(mockBook('short').segments[0].paragraphs[1].t);
  const { segment, para, ch } = mockBook('short').place(1500);
  const written = mockBook('short').snippet({ seg: segment.start, para, ch }).slice(0, 20);
  const row = page.locator('aside .go');
  await expect(row).not.toContainText(written, { timeout: 100 });
  await answer(page, 'rewrite_ms');
  await expect(row).toContainText(written);
});

test('누르고 있는 Enter가 대화 상자를 열고 바로 고르거나, 닫고 다시 열지 않는다', async ({
  page,
}) => {
  await openBook(page, 'short&detected=GBK');
  await change(page).focus();
  await page.keyboard.down('Enter');
  await expect(dialog(page)).toBeVisible();
  for (let i = 0; i < 3; i += 1) await page.keyboard.down('Enter');
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.up('Enter');

  await dialog(page).getByRole('button', { name: '취소' }).focus();
  await page.keyboard.down('Enter');
  await expect(dialog(page)).toBeHidden();
  for (let i = 0; i < 3; i += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.waitForTimeout(100);
  await expect(dialog(page)).toBeHidden();
  expect(await calls(page)).toEqual([['reader_encoding_preview']]);
});

test('누르고 있는 Space가 대화 상자를 열고 바로 고르거나, 닫고 다시 열지 않는다', async ({
  page,
}) => {
  await openBook(page, 'short&at=5000&detected=GBK');
  const hold = async () => {
    for (let i = 0; i < 4; i += 1) await page.keyboard.down('Space');
  };
  await change(page).focus();
  await page.keyboard.press('Space');
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: '취소' }).focus();
  // Space는 뗄 때 눌린다. 닫히고 초점이 배너로 돌아온 뒤에 또 누르고 있는다.
  await page.keyboard.press('Space');
  await expect(dialog(page)).toBeHidden();
  await expect(change(page)).toBeFocused();

  // 본문에서 누르고 있던 Space가 옮겨 온 초점의 단추를 누르지 않는다.
  await body(page).focus();
  await page.keyboard.down('Space');
  await change(page).focus();
  await hold();
  await page.keyboard.up('Space');
  await page.waitForTimeout(100);
  await expect(dialog(page)).toBeHidden();
  expect(await calls(page)).toEqual([['reader_encoding_preview']]);
});

test('두 번 누르기가 대화 상자의 단추나 그 뒤의 단추를 누르지 않는다', async ({ page }) => {
  await openBook(page, 'short&detected=GBK');
  await change(page).dblclick();
  await expect(dialog(page)).toBeVisible();
  await page.waitForTimeout(100);
  await expect(dialog(page)).toBeVisible();
  const at = (await confirm(page).boundingBox())!;
  await page.mouse.dblclick(at.x + 5, at.y + 5);
  await expect(dialog(page)).toBeHidden();
  await expect.poll(async () => (await calls(page)).length).toBe(2);
  expect(await calls(page)).toEqual([['reader_encoding_preview'], ['reader_set_encoding', 'GBK']]);
});

test('두 번 누르기의 둘째가 늦게 뜬 대화 상자나 다시 나온 단추에 떨어져도 눌리지 않는다', async ({
  page,
}) => {
  await openBook(page, 'short&detected=GBK');
  await change(page).dispatchEvent('click', { detail: 2 });
  await page.waitForTimeout(100);
  expect(await calls(page)).toEqual([]);
  await change(page).click();
  await confirm(page).dispatchEvent('click', { detail: 2 });
  await page.waitForTimeout(100);
  await expect(dialog(page)).toBeVisible();
  expect(await calls(page)).toEqual([['reader_encoding_preview']]);
});

for (const mode of ['page', 'scroll'] as const) {
  for (const what of ['인코딩', '줄 잇기']) {
    for (const how of ['서재로 나가면', '창을 닫으면']) {
      test(`${what} 바꾸는 동안 넘기고 ${how} 넘긴 자리가 남는다: ${mode}`, async ({ page }) => {
        // 바꾸는 동안 넘겨야 한다. 부하가 크면 넘기는 데만 0.6초가 넘는다(#176).
        const query = `short&at=5000&change_ms=3000&library=3&open=1`;
        const open = async () => {
          await openBook(page, what === '인코딩' ? `${query}&detected=GBK` : query, {
            'reader.mode': mode,
          });
          if (what === '줄 잇기') await page.keyboard.press('Control+,');
        };
        const turn = async () => {
          await body(page).focus();
          for (let i = 0; i < 3; i += 1) await page.keyboard.press('PageDown');
        };
        const leave = async () => {
          if (how === '서재로 나가면') await page.keyboard.press('Control+w');
          else await send(page, 'app-event', { type: 'close_requested' });
          await expect
            .poll(() => page.evaluate(() => document.documentElement.dataset.reads))
            .toContain(how === '서재로 나가면' ? '"close"' : '"close_ready"');
        };
        // 바꾸지 않고 똑같이 넘겼을 때 저장하는 자리다.
        await open();
        await turn();
        await leave();
        const expected = await savedByte(page);
        expect(expected).toBeGreaterThan(5500);

        await open();
        if (what === '인코딩') await pick(page, '유니코드(UTF-8)');
        else await unwrap(page).click();
        const sent = what === '인코딩' ? 'reader_set_encoding' : 'reader_set_unwrap';
        await expect.poll(async () => (await calls(page)).at(-1)?.[0]).toBe(sent);
        await turn();
        expect(await chosen(page), '아직 바꾸는 중이다').toEqual({});
        await leave();
        expect(await chosen(page)).toEqual(
          what === '인코딩' ? { encoding: 'UTF-8' } : { unwrap: false },
        );
        // 옛 글의 글자가 몇 바이트였는지는 이제 알 수 없어 문단 안에서는 어림한다.
        expect(Math.abs((await savedByte(page)) - expected)).toBeLessThan(60);
      });
    }
  }
}

for (const how of ['서재로 나가면', '창을 닫으면']) {
  for (const [what, query, keys] of [
    ['바꾸는 동안 책의 끝으로 가다가', '', ['Control+End']],
    [
      '바꾸지 못했는데 그 전에 넘기고',
      '&reader_set_encoding=io',
      ['PageDown', 'PageDown', 'PageDown'],
    ],
  ] as const) {
    test(`${what} ${how} 옮긴 자리가 남는다`, async ({ page }) => {
      const move = async () => {
        await body(page).focus();
        for (const key of keys) await page.keyboard.press(key);
      };
      const leave = async () => {
        if (how === '서재로 나가면') await page.keyboard.press('Control+w');
        else await send(page, 'app-event', { type: 'close_requested' });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.dataset.reads))
          .toContain(how === '서재로 나가면' ? '"close"' : '"close_ready"');
      };
      // 바꾸지 못하면 깨진 글과 배너가 그대로라 그 화면에서 넘긴 것과 견준다.
      await openBook(page, `short&at=5000&library=3&open=1${query && '&detected=GBK'}`);
      await move();
      await page.waitForTimeout(200);
      await leave();
      const expected = await savedByte(page);
      expect(expected).toBeGreaterThan(5500);

      await openBook(page, `short&at=5000&change_ms=3000&library=3&open=1&detected=GBK${query}`);
      await pick(page, '유니코드(UTF-8)');
      await expect.poll(async () => (await calls(page)).at(-1)?.[0]).toBe('reader_set_encoding');
      await move();
      expect(await chosen(page), '아직 바꾸는 중이다').toEqual({});
      await leave();
      expect(await chosen(page)).toEqual(query ? {} : { encoding: 'UTF-8' });
      // 끝으로 가다가 떠나면 마지막 글자를, 다 가면 그 쪽 맨 위의 글자를 적는다. 어느 쪽이든 마지막 쪽이다.
      if (query) expect(await savedByte(page)).toBe(expected);
      else expect(await savedByte(page)).toBeGreaterThanOrEqual(expected);
    });
  }
}

for (const how of ['서재로 나가면', '창을 닫으면']) {
  test(`고르자마자 ${how} 고른 것이 다 저장된 뒤에 닫는다`, async ({ page }) => {
    await openBook(page, 'short&at=5000&change_ms=200&detected=GBK&library=3&open=1');
    await pick(page, '유니코드(UTF-8)');
    await page.keyboard.press('Control+,');
    await unwrap(page).click();
    if (how === '서재로 나가면') await page.keyboard.press('Control+w');
    else await send(page, 'app-event', { type: 'close_requested' });
    const last = how === '서재로 나가면' ? 'close' : 'close_ready';
    await page.waitForFunction(
      (last) =>
        (JSON.parse(document.documentElement.dataset.reads!) as [string][]).at(-1)![0] === last,
      last,
    );
    expect(await chosen(page)).toEqual({ encoding: 'UTF-8', unwrap: false });
    expect(await savedByte(page)).toBe(5000);
  });
}

for (const key of ['Shift+Space', 'PageUp', 'ArrowLeft']) {
  test(`고른 뒤 이전 쪽 키가 이전 쪽으로 넘긴다: ${key}`, async ({ page }) => {
    await openBook(page, 'short&at=5000&detected=GBK');
    await pick(page, '유니코드(UTF-8)');
    await expect(banner(page)).toBeHidden();
    await page.keyboard.press(key);
    await expect.poll(() => savedByte(page)).toBeLessThan(5000);
    expect(await calls(page)).toHaveLength(2);
  });
}

test('배너의 단추에 초점이 있을 때 이전 쪽 키가 단추를 누르지 않는다', async ({ page }) => {
  await openBook(page, 'short&at=5000&detected=GBK');
  await change(page).focus();
  await page.keyboard.press('Shift+Space');
  await expect.poll(() => savedByte(page)).toBeLessThan(5000);
  await expect(dialog(page)).toBeHidden();
  expect(await calls(page)).toEqual([]);
});

const field = (page: Page) => page.getByRole('textbox', { name: '찾을 말' });
const highlights = (page: Page) =>
  page.evaluate(() => [...(CSS.highlights.get('found') ?? [])].length);
async function find(page: Page, query: string) {
  await page.keyboard.press('Control+f');
  await field(page).fill(query);
  await page.keyboard.press('Enter');
}

for (const what of ['인코딩', '줄 잇기']) {
  test(`바꾸면 검색 결과와 강조를 지우고, 다시 찾으면 새 글에서 찾는다: ${what}`, async ({
    page,
  }) => {
    await openBook(page, 'short&marks=0');
    await find(page, '붉은 실');
    const { length } = [...mockBook('short').find('붉은 실')];
    const count = page.getByText(`${length}개를 찾았습니다.`);
    await expect(count).toBeVisible();
    await page.locator('aside li button').nth(2).click();
    await expect.poll(() => highlights(page)).toBe(1);
    const byte = await savedByte(page);

    await page.keyboard.press('Control+,');
    if (what === '인코딩') await pick(page, '일본어');
    else await unwrap(page).click();
    await expect.poll(() => highlights(page)).toBe(0);
    expect(await savedByte(page)).toBe(byte);
    await page.keyboard.press('F3');
    // 옮길 결과가 없어 검색 탭이 열린다.
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue('붉은 실');
    await expect(count).toBeHidden();
    await expect(page.locator('aside li')).toHaveCount(0);
    expect(await savedByte(page)).toBe(byte);

    await page.keyboard.press('Enter');
    if (what === '인코딩') await expect(page.getByText('찾은 곳이 없습니다.')).toBeVisible();
    else await expect(count).toBeVisible();
  });
}

test('찾는 동안 바꾸면 검색이 끊기고 늦게 온 결과가 나오지 않는다', async ({ page }) => {
  await openBook(page, 'short&search_waits=2');
  await find(page, '밤');
  await expect(page.locator('aside li').first()).toBeVisible();
  await page.keyboard.press('Control+,');
  await unwrap(page).click();
  await expect.poll(() => chosen(page)).toEqual({ unwrap: false });
  await send(page, 'search-go', null);
  await page.keyboard.press('Control+f');
  await expect(field(page)).toBeFocused();
  await page.waitForTimeout(100);
  await expect(page.locator('aside li')).toHaveCount(0);
  await expect(page.getByText('찾는 중…')).toHaveCount(0);
});

test('지금 인코딩을 고르면 다음부터 묻지 않게 적고, 화면과 검색 결과는 둔다', async ({ page }) => {
  await openBook(page, 'short&at=5000');
  await find(page, '붉은 실');
  await expect(page.locator('aside li').first()).toBeVisible();
  await page.keyboard.press('Control+,');
  await pick(page, '유니코드(UTF-8)');
  await expect.poll(() => chosen(page)).toEqual({ encoding: 'UTF-8' });
  await page.keyboard.press('Control+f');
  await expect(page.locator('aside li').first()).toBeVisible();
  await expect(page.getByText('인코딩을 바꿨습니다.')).toHaveCount(0);
});

for (const [name, key] of [
  ['목차', 'Control+t'],
  ['설정', 'Control+,'],
]) {
  for (const width of [1200, 800]) {
    test(`배너가 떠 있거나 사라져도 옆 패널의 바닥이 창에 맞는다: ${name}, ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 600 });
      await openBook(page, 'short&detected=GBK');
      const box = () =>
        page.locator('aside').evaluate((aside) => {
          const { top, bottom } = aside.getBoundingClientRect();
          return { top: Math.round(top), bottom: Math.round(bottom), window: innerHeight };
        });
      const fits = () =>
        expect
          .poll(async () => {
            const { bottom, window } = await box();
            return bottom - window;
          })
          .toBe(0);
      await page.keyboard.press(key);
      await fits();
      const { top } = await box();
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(600);
      // 덮는 패널이 열려 있으면 배너를 누를 수 없다. 닫고 배너를 닫은 뒤 다시 연다.
      if (width < 960) await page.keyboard.press('Escape');
      await page.getByRole('status').getByRole('button', { name: '닫기' }).click();
      await expect(banner(page)).toBeHidden();
      if (width < 960) {
        await expect(page.locator('aside')).toHaveCount(0);
        await page.keyboard.press(key);
      }
      await fits();
      expect((await box()).top, '배너의 높이만큼 올라간다').toBeLessThan(top);
    });
  }
}

test('배너가 사라져 목차가 길어져도 읽는 장이 가운데에 있다', async ({ page }) => {
  await openBook(page, 'serial&detected=GBK&at=22000');
  await page.keyboard.press('Control+t');
  /** 읽는 장이 서랍의 목록 칸 가운데에서 벗어난 px. */
  const off = () =>
    page.locator('aside li button[aria-current]').evaluate((row) => {
      let box = row.parentElement!;
      while (box.scrollHeight <= box.clientHeight || getComputedStyle(box).overflowY === 'visible')
        box = box.parentElement!;
      const [a, b] = [row.getBoundingClientRect(), box.getBoundingClientRect()];
      return Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2);
    });
  await expect.poll(off).toBeLessThan(3);
  await page.getByRole('status').getByRole('button', { name: '닫기' }).click();
  await expect(banner(page)).toBeHidden();
  await expect.poll(off).toBeLessThan(3);
});

test('글자를 200%로 키워도 인코딩 줄의 이름이 꺾이지 않는다', async ({ page }) => {
  await openBook(page, 'short&detected=EUC-KR');
  await page.keyboard.press('Control+,');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  const label = page.locator('aside').getByText('인코딩', { exact: true });
  const lines = await label.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getClientRects().length;
  });
  expect(lines).toBe(1);
  const inside = await page
    .locator('aside')
    .evaluate((aside) => aside.scrollWidth <= aside.clientWidth);
  expect(inside, '옆으로 넘치지 않는다').toBe(true);
});
