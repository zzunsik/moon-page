import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import { expect, test } from './screens';

// 시트와 서랍이 본문을 덮지 않고 비키는 너비다.
test.use({ viewport: { width: 1280, height: 720 } });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const card = (page: Page) => page.getByRole('region', { name: '다음 파일 이어 읽기' });
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as [
    string,
    unknown,
  ][];
const opens = async (page: Page) =>
  (await calls(page)).filter(([name]) => name === 'reader_open').map(([, book]) => book);
const positions = async (page: Page) =>
  (
    JSON.parse((await page.locator('html').getAttribute('data-shelf')) ?? '{}') as {
      positions: Record<number, number>;
    }
  ).positions;
const body = (page: Page) => page.locator('[data-seg]').first();

/** 작품의 `book`을 `at`에서 연다. 적지 않으면 책의 끝이다. */
async function openVolume(page: Page, book: number, query = '', at = 999_999) {
  await page.goto(`/app.html?book=short&open=${book}&works&at=${at}${query}`);
  await expect(body(page)).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}
const scroll = '&settings={"reader.mode":"scroll"}';
const { size } = mockBook('short');

test('마지막 쪽을 넘기면 카드가 나오고 읽던 위치는 책의 끝에 남는다', async ({ page }) => {
  await openVolume(page, 7);
  const before = (await positions(page))[7];
  expect(before).toBeGreaterThan(size * 0.9);
  await expect(card(page)).toHaveCount(0);
  await page.keyboard.press('PageDown');

  await expect(card(page)).toContainText('소금바람 연대기 1-100화 파일을 다 읽었습니다.');
  await expect(card(page)).toContainText('다음 파일: 소금바람 연대기 101-200화');
  await expect(button(page, '이어 읽기')).toBeFocused();
  await expect(body(page)).toBeHidden();
  expect((await positions(page))[7]).toBe(before);
  // 앞으로 넘기면 마지막 쪽으로 돌아온다.
  await page.keyboard.press('PageUp');
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('[data-seg]:visible')).toHaveCount(1);
  expect((await positions(page))[7]).toBe(before);
  expect(await opens(page)).toEqual([7]);
});

for (const key of ['Enter', 'PageDown', 'Space', 'ArrowRight']) {
  test(`카드에서 ${key}를 누르면 다음 파일을 연다`, async ({ page }) => {
    await openVolume(page, 7);
    const before = (await positions(page))[7];
    await page.keyboard.press('PageDown');
    await expect(button(page, '이어 읽기')).toBeFocused();
    await page.keyboard.press(key);

    await expect.poll(() => opens(page)).toEqual([7, 8]);
    await expect(card(page)).toHaveCount(0);
    expect((await positions(page))[7]).toBe(before);
    // 서재에서는 이 책이 이어 읽을 책이다.
    await page.keyboard.press('Control+w');
    await expect(page.getByRole('region', { name: '소금바람 연대기' })).toContainText('2/3 파일');
  });
}

/** 쪽을 넘기는 키 전부(docs/DESIGN.md 10장). */
const turnKeys = {
  next: ['ArrowRight', 'ArrowDown', 'PageDown', 'Space'],
  prev: ['ArrowLeft', 'ArrowUp', 'PageUp', 'Shift+Space'],
};
const cards = [
  { label: '이어 읽기', query: '' },
  { label: '다시 찾기', query: '&works_missing=8' },
];

/** 책의 끝에서 카드의 단추에 초점을 둔다. */
async function focusCard(page: Page, mode: string, { label, query }: (typeof cards)[number]) {
  await openVolume(page, 7, `${query}&settings={"reader.mode":"${mode}"}`);
  if (mode === 'page') await page.keyboard.press('PageDown');
  else {
    await expect(card(page)).toBeInViewport({ ratio: 1 });
    await button(page, label).focus();
  }
  await expect(button(page, label)).toBeFocused();
}
/** 스크롤 모드에서 책의 끝까지 남은 거리. 앞쪽 글이 더 붙어도 그대로다. */
const toEnd = (page: Page) =>
  page
    .locator('.scroller')
    .evaluate((each) => each.scrollHeight - each.clientHeight - each.scrollTop);

for (const mode of ['page', 'scroll']) {
  for (const each of cards) {
    for (const key of turnKeys.prev) {
      test(`[${each.label}]에서 ${key}를 누르면 본문으로 돌아간다: ${mode}`, async ({ page }) => {
        await focusCard(page, mode, each);
        const before = (await positions(page))[7];
        await page.keyboard.press(key);

        await expect(page.getByRole('main')).toBeFocused();
        if (mode === 'page') {
          await expect(card(page)).toHaveCount(0);
          await expect(page.locator('[data-seg]:visible')).toHaveCount(1);
          expect((await positions(page))[7]).toBe(before);
        } else {
          await expect.poll(() => toEnd(page)).toBeGreaterThan(300);
          // 올라가서 읽다가 누른 Space는 화면 밖의 단추를 누르지 않고 한 화면 내려간다.
          await page.keyboard.press('Space');
          await expect.poll(() => toEnd(page)).toBeLessThanOrEqual(1);
        }
        // 늦게 온 것까지 본다.
        await page.waitForTimeout(200);
        expect(await calls(page)).toEqual([['reader_open', 7]]);
      });
    }

    for (const key of turnKeys.next) {
      const missing = each.label === '다시 찾기';
      const result = !missing
        ? '다음 파일을 연다'
        : key === 'Space'
          ? '다시 찾는다'
          : '카드에 머문다';
      test(`[${each.label}]에서 ${key}를 누르면 ${result}: ${mode}`, async ({ page }) => {
        await focusCard(page, mode, each);
        await page.keyboard.press(key);

        const opened = ['reader_open', 7];
        if (!missing) {
          await expect.poll(() => opens(page)).toEqual([7, 8]);
        } else if (key === 'Space') {
          await expect(button(page, '이어 읽기')).toBeFocused();
          expect(await calls(page)).toEqual([opened, ['library_relocate', { book: 8 }]]);
        } else {
          await page.waitForTimeout(200);
          await expect(button(page, '다시 찾기')).toBeFocused();
          expect(await calls(page)).toEqual([opened]);
        }
      });
    }
  }
}

test('카드가 아닌 단추에서 Shift+Space는 그 단추를 누른다', async ({ page }) => {
  await openVolume(page, 7);
  await page.keyboard.press('Enter');
  await button(page, '설정').focus();
  await page.keyboard.press('Shift+Space');
  await expect(page.getByRole('complementary', { name: '보기 설정' })).toBeVisible();
});

const mark = (page: Page) => page.getByRole('toolbar').getByRole('button', { name: '북마크' });
const marks = async (page: Page) =>
  (
    JSON.parse((await page.locator('html').getAttribute('data-shelf')) ?? '{}') as {
      bookmarks: Record<number, number[]>;
    }
  ).bookmarks;
const lit = (page: Page, on: boolean) =>
  expect(mark(page)).toHaveAttribute('aria-pressed', String(on));
const markRows = (page: Page) => page.getByRole('complementary').locator('.go');

for (const mode of ['page', 'scroll']) {
  test(`카드에서도 책의 마지막 쪽에 북마크를 넣고 지운다: ${mode}`, async ({ page }) => {
    await focusCard(page, mode, cards[0]);
    await page.keyboard.press('Control+b');
    await lit(page, true);
    const [at, ...others] = (await marks(page))[7];
    expect(others).toEqual([]);
    expect(at).toBeGreaterThan(size * 0.8);
    expect(at).toBeLessThan(size);
    await expect(card(page)).toBeVisible();

    await mark(page).click();
    await lit(page, false);
    expect((await marks(page))[7]).toEqual([]);
    await expect(card(page)).toBeVisible();
    expect(await opens(page)).toEqual([7]);
  });

  test(`다음 파일로 넘어가면 그 책의 북마크만 보인다: ${mode}`, async ({ page }) => {
    await focusCard(page, mode, cards[0]);
    await page.keyboard.press('Control+b');
    await lit(page, true);
    const before = (await marks(page))[7];
    expect(before).toHaveLength(1);
    await button(page, '이어 읽기').press('Enter');
    await expect.poll(() => opens(page)).toEqual([7, 8]);

    // 새 책에는 북마크가 없다.
    await page.keyboard.press('Control+Shift+B');
    await expect(page.getByRole('complementary')).toContainText('북마크가 없습니다.');
    await lit(page, false);
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('Control+b');
    await expect(markRows(page)).toHaveCount(1);
    await lit(page, true);
    expect(await marks(page)).toEqual({ 7: before, 8: [0] });
  });
}

for (const key of ['Enter', 'Control+w']) {
  for (const ms of [20, 300]) {
    test(`카드에서 북마크를 넣고 지운 뒤 저장하기 전에 떠나도 남지 않는다: ${key}, ${ms}ms`, async ({
      page,
    }) => {
      await openVolume(page, 7, `&mark_ms=${ms}`);
      await page.keyboard.press('PageDown');
      await expect(button(page, '이어 읽기')).toBeFocused();
      await page.keyboard.press('Control+b');
      await page.keyboard.press('Control+b');
      await page.keyboard.press(key);
      await expect
        .poll(async () => (await page.locator('html').getAttribute('data-reads')) ?? '')
        .toContain('"close"');
      const shelf = JSON.parse((await page.locator('html').getAttribute('data-shelf'))!) as {
        bookmarks: Record<number, number[]>;
      };
      expect(shelf.bookmarks[7]).toEqual([]);
    });
  }
}

test('카드가 나온 채로 북마크를 고르면 카드가 닫히고 그 자리로 간다', async ({ page }) => {
  await openVolume(page, 7, '', 0);
  await page.keyboard.press('Control+b');
  await page.keyboard.press('Control+End');
  await expect.poll(async () => (await positions(page))[7]).toBeGreaterThan(size * 0.85);
  await page.keyboard.press('PageDown');
  await expect(card(page)).toBeVisible();
  await page.keyboard.press('Control+Shift+B');
  await markRows(page).click();

  await expect(card(page)).toHaveCount(0);
  await expect.poll(async () => (await positions(page))[7]).toBe(0);
  await expect(page.getByRole('main')).toBeFocused();
  await lit(page, true);
});

test('키를 누르고 있으면 카드에서 멈춘다', async ({ page }) => {
  await openVolume(page, 7);
  await page.keyboard.down('PageDown');
  await expect(card(page)).toBeVisible();
  await page.keyboard.down('PageDown');
  await page.keyboard.down('PageDown');
  await page.keyboard.up('PageDown');
  await expect(card(page)).toBeVisible();
  expect(await opens(page)).toEqual([7]);
});

/** 누르고 있는 키처럼 되풀이해 보낸다. */
async function hold(page: Page, key: string, times = 4) {
  for (let i = 0; i < times; i++) await page.keyboard.down(key);
}

for (const [label, query, call] of [
  ['이어 읽기', '', ['reader_open', 8]],
  ['다시 찾기', '&works_missing=8', ['library_relocate', { book: 8 }]],
] as const) {
  test(`카드가 나오기 전부터 누르던 Space는 떼어도 [${label}]를 누르지 않는다`, async ({
    page,
  }) => {
    await openVolume(page, 7, query, Math.floor(size * 0.8));
    await expect(async () => {
      await page.keyboard.down('Space');
      await expect(button(page, label)).toBeFocused({ timeout: 50 });
    }).toPass();
    await hold(page, 'Space');
    await page.keyboard.up('Space');

    // 늦게 온 것까지 본다.
    await page.waitForTimeout(200);
    await expect(button(page, label)).toBeFocused();
    expect(await calls(page)).toEqual([['reader_open', 7]]);
    // 새로 누른 것은 듣는다. 누르고 있다가 떼어도 된다.
    await hold(page, 'Space');
    await page.keyboard.up('Space');
    await expect.poll(async () => (await calls(page)).at(-1)).toEqual(call);
  });
}

test('오류를 닫은 Enter를 누르고 있어도 뒤에 나온 카드를 넘기지 않는다', async ({ page }) => {
  await openVolume(page, 7, '&reader_next_file=io');
  await page.keyboard.press('PageDown');
  await expect(page.getByRole('dialog').getByRole('button', { name: '다시 시도' })).toBeFocused();
  await page.keyboard.down('Enter');
  await expect(button(page, '이어 읽기')).toBeFocused();
  await hold(page, 'Enter');
  await page.keyboard.up('Enter');

  await page.waitForTimeout(200);
  expect(await opens(page)).toEqual([7]);
  await page.keyboard.press('Enter');
  await expect.poll(() => opens(page)).toEqual([7, 8]);
});

for (const mode of ['page', 'scroll']) {
  test(`[다시 찾기]를 누른 Enter를 계속 눌러도 이어 읽기까지 가지 않는다: ${mode}`, async ({
    page,
  }) => {
    await openVolume(page, 7, `&works_missing=8&settings={"reader.mode":"${mode}"}`);
    if (mode === 'page') await page.keyboard.press('PageDown');
    await button(page, '다시 찾기').focus();
    await page.keyboard.down('Enter');
    await expect(button(page, '이어 읽기')).toBeFocused();
    await hold(page, 'Enter');
    await page.keyboard.up('Enter');

    await page.waitForTimeout(200);
    expect(await calls(page)).toEqual([
      ['reader_open', 7],
      ['library_relocate', { book: 8 }],
    ]);
    await page.keyboard.press('Enter');
    await expect.poll(() => opens(page)).toEqual([7, 8]);
  });
}

const identity = (page: Page) =>
  page.evaluate(() =>
    dispatchEvent(
      new CustomEvent('book-event', {
        detail: { type: 'identity', kind: 'same', book: 7, saved_byte: null },
      }),
    ),
  );

test('다음 파일을 알아내지 못했으면 나중에 알게 돼도 책 중간에 카드가 나오지 않는다', async ({
  page,
}) => {
  await openVolume(page, 7, '&reader_next_file=io');
  await page.keyboard.press('PageDown');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  for (let i = 0; i < 3; i++) await page.keyboard.press('PageUp');
  await identity(page);

  await page.waitForTimeout(200);
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('[data-seg]:visible')).toHaveCount(1);
});

const moves: Record<string, (page: Page) => Promise<void>> = {
  PageUp으로: (page) => page.keyboard.press('PageUp'),
  '목차의 장으로': (page) =>
    page
      .getByRole('complementary')
      .getByRole('button', { name: /1번째 정류장/ })
      .click(),
};
for (const [name, move] of Object.entries(moves)) {
  test(`다음 파일을 묻는 동안 ${name} 옮기면 카드가 나오지 않는다`, async ({ page }) => {
    await openVolume(page, 7, '&next_ms=700');
    const before = (await positions(page))[7];
    await page.keyboard.press('Control+t');
    await expect(page.getByRole('complementary')).toBeVisible();
    await page.getByRole('main').focus();
    await page.keyboard.press('PageDown');
    await move(page);
    await expect.poll(async () => (await positions(page))[7]).toBeLessThan(before);

    await page.waitForTimeout(1000);
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator('[data-seg]:visible')).toHaveCount(1);
  });
}

for (const [name, book] of [
  ['마지막 권', 9],
  ['작품에 들지 않은 책', 2],
] as const) {
  test(`${name}의 끝에는 카드가 없다`, async ({ page }) => {
    await openVolume(page, book, '&library=6');
    await page.keyboard.press('PageDown');
    await page.keyboard.press('PageDown');
    await expect(page.locator('[data-seg]:visible')).toHaveCount(1);
    await expect(card(page)).toHaveCount(0);

    await openVolume(page, book, `&library=6${scroll}`);
    for (let i = 0; i < 3; i++) await page.keyboard.press('PageDown');
    await expect(card(page)).toHaveCount(0);
    expect(await opens(page)).toEqual([book]);
  });
}

test('스크롤 모드는 글 끝에 카드가 이어지고, 끝에서 다음 쪽 키로 넘어간다', async ({ page }) => {
  await openVolume(page, 7, scroll, 0);
  await expect(card(page)).toHaveCount(0);
  for (let i = 0; i < 80 && !(await card(page).isVisible()); i++) {
    await page.keyboard.press('PageDown');
  }
  await page.getByRole('region', { name: '본문' }).evaluate((scroller) => {
    scroller.scrollTop = scroller.scrollHeight;
  });
  await expect(card(page)).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => (await positions(page))[7]).toBeGreaterThan(size * 0.9);
  expect(await opens(page)).toEqual([7]);

  // 누르고 있던 키로는 넘어가지 않는다.
  await page.evaluate(() =>
    dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', repeat: true })),
  );
  expect(await opens(page)).toEqual([7]);
  await page.keyboard.press('PageDown');
  await expect.poll(() => opens(page)).toEqual([7, 8]);
  expect((await positions(page))[7]).toBeGreaterThan(size * 0.9);
});

test('다음 파일이 없어졌으면 알리고 다시 찾은 뒤에 넘어간다', async ({ page }) => {
  await openVolume(page, 7, '&works_missing=8');
  await page.keyboard.press('PageDown');
  await expect(card(page)).toContainText('다음 파일을 찾을 수 없습니다.');
  await expect(button(page, '이어 읽기')).toHaveCount(0);
  await page.keyboard.press('PageDown');
  await expect(button(page, '다시 찾기')).toBeFocused();
  expect(await opens(page)).toEqual([7]);

  await page.keyboard.press('Enter');
  await expect(button(page, '이어 읽기')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => opens(page)).toEqual([7, 8]);
});

test('다음 파일이 잠겼으면 알리고, 다시 시도하면 열린다', async ({ page }) => {
  await openVolume(page, 7);
  const before = (await positions(page))[7];
  await page.keyboard.press('PageDown');
  await expect(card(page)).toBeVisible();
  await page.evaluate(() => dispatchEvent(new CustomEvent('fail-open', { detail: 'file_locked' })));
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('다시 시도하세요.');
  expect((await positions(page))[7]).toBe(before);
  await dialog.getByRole('button', { name: '다시 시도' }).click();
  await expect.poll(() => opens(page)).toEqual([7, 8, 8]);
  await expect(body(page)).toBeVisible();
});

test('다음 파일을 알아내지 못하면 알리고, 다시 시도하면 카드가 나온다', async ({ page }) => {
  await openVolume(page, 7, '&reader_next_file=io');
  await page.keyboard.press('PageDown');
  await page.getByRole('dialog').getByRole('button', { name: '다시 시도' }).click();
  await expect(card(page)).toBeVisible();
});

test('카드가 나온 채로 모드를 바꾸면 읽던 끝이 보인다', async ({ page }) => {
  await openVolume(page, 7);
  const before = (await positions(page))[7];
  await page.keyboard.press('PageDown');
  await expect(card(page)).toBeVisible();
  await page.keyboard.press('Control+m');
  await expect(page.getByRole('region', { name: '본문' })).toBeVisible();
  await expect(body(page)).toBeVisible();
  expect((await positions(page))[7]).toBe(before);
  await page.keyboard.press('Control+m');
  await expect(page.locator('[data-seg]:visible')).toHaveCount(1);
  await expect(card(page)).toHaveCount(0);
});

test('카드 쪽에서 도구 막대를 열고 닫으면 초점이 카드로 돌아온다', async ({ page }) => {
  await openVolume(page, 7);
  await page.keyboard.press('PageDown');
  await expect(card(page)).toBeVisible();
  await page.mouse.click(480, 600, { button: 'right' });
  const bar = page.getByRole('toolbar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('3번째 정류장');
  await button(page, '설정').focus();
  await page.keyboard.press('Escape');

  await expect(bar).toHaveCount(0);
  await expect(button(page, '이어 읽기')).toBeFocused();
  // Enter는 막대를 열지 않고 다음 파일을 연다.
  await page.keyboard.press('Enter');
  await expect.poll(() => opens(page)).toEqual([7, 8]);
});

test('카드 쪽에서도 진행 정보는 책의 끝이고 카드와 겹치지 않는다', async ({ page }) => {
  await openVolume(page, 7);
  const progress = page
    .getByText(/^\d+%$/)
    .or(page.getByText(/ · \d+%$/))
    .last();
  const before = await progress.textContent();
  await page.keyboard.press('PageDown');
  await expect(card(page)).toBeVisible();
  await expect(progress).toHaveText(before!);
  const box = (await card(page).boundingBox())!;
  expect(box.y + box.height).toBeLessThan((await progress.boundingBox())!.y);
});

for (const [key, percent] of [
  ['End', 0.9],
  ['Control+End', 0.9],
  ['Home', 0.6],
  ['Control+Home', 0],
] as const) {
  test(`카드에서 ${key}를 누르면 카드가 닫히고 그 자리로 간다`, async ({ page }) => {
    await openVolume(page, 7);
    await page.keyboard.press('PageDown');
    await expect(card(page)).toBeVisible();
    await page.keyboard.press(key);

    await expect(card(page)).toHaveCount(0);
    await expect(page.locator('[data-seg]:visible')).toHaveCount(1);
    await expect(page.getByRole('main')).toBeFocused();
    const at = expect.poll(async () => (await positions(page))[7] / size);
    if (percent === 0) await at.toBe(0);
    else await at.toBeGreaterThan(percent);
    expect(await opens(page)).toEqual([7]);
  });
}

for (const mode of ['page', 'scroll']) {
  test(`End 키로 책의 끝에 간 뒤 다음으로 넘기면 카드가 나온다: ${mode}`, async ({ page }) => {
    await openVolume(page, 7, `&settings={"reader.mode":"${mode}"}`, 0);
    await page.keyboard.press('Control+End');
    await expect.poll(async () => (await positions(page))[7]).toBeGreaterThan(size * 0.85);
    // 끝으로 가는 것만으로 다음 파일을 열지 않는다.
    expect(await opens(page)).toEqual([7]);
    if (mode === 'scroll') await expect(card(page)).toBeAttached();
    await page.keyboard.press('PageDown');
    await expect(card(page)).toBeInViewport({ ratio: 1 });
    expect(await opens(page)).toEqual([7]);
    await page.keyboard.press('PageDown');
    await expect.poll(() => opens(page)).toEqual([7, 8]);
  });
}

test('목차로 끝 장에 갔다가 카드에서 원래 자리로 돌아온다', async ({ page }) => {
  await openVolume(page, 7, '', 0);
  await page.keyboard.press('Control+t');
  await page
    .getByRole('complementary')
    .getByRole('button', { name: /3번째 정류장/ })
    .click();
  await expect.poll(async () => (await positions(page))[7]).toBeGreaterThan(size * 0.6);
  await page.keyboard.press('Control+t');
  await page.keyboard.press('End');
  await expect.poll(async () => (await positions(page))[7]).toBeGreaterThan(size * 0.9);
  await page.keyboard.press('PageDown');
  await expect(card(page)).toBeVisible();

  await page.keyboard.press('Alt+ArrowLeft');
  await expect(card(page)).toHaveCount(0);
  await expect.poll(async () => (await positions(page))[7]).toBe(0);
});

test('토스트가 떠도 카드와 겹치지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await openVolume(page, 7);
  await page.keyboard.press('PageDown');
  await expect(card(page)).toBeVisible();
  await page.evaluate(() =>
    dispatchEvent(
      new CustomEvent('book-event', {
        detail: { type: 'identity', kind: 'new_edition', book: 7, saved_byte: null },
      }),
    ),
  );
  const toast = page.getByRole('button', { name: '처음부터' });
  await expect(toast).toBeVisible();
  const top = (await page.locator('.toast').boundingBox())!.y;
  const box = (await card(page).boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(top);
  await toast.click();
  await expect(card(page)).toHaveCount(0);
  await expect.poll(async () => (await positions(page))[7]).toBe(0);
});

for (const mode of ['page', 'scroll']) {
  test(`글자 설정을 바꿔도 카드가 본문 너비에 맞고 UI 글자는 그대로다: ${mode}`, async ({
    page,
  }) => {
    await openVolume(page, 7, `&settings={"reader.mode":"${mode}"}`);
    if (mode === 'page') await page.keyboard.press('PageDown');
    await expect(card(page)).toBeVisible();
    const style = () =>
      card(page)
        .locator('p')
        .first()
        .evaluate((each) => {
          const { fontFamily, fontSize, lineHeight, textAlign, textIndent } =
            getComputedStyle(each);
          return { fontFamily, fontSize, lineHeight, textAlign, textIndent };
        });
    const before = await style();
    await page.evaluate(() =>
      dispatchEvent(
        new CustomEvent('change-settings', {
          detail: {
            'typo.size': 32,
            'typo.line_height': 2.4,
            'typo.margin': 'wide',
            'typo.paragraph_spacing': 2,
            'typo.font': 'pretendard',
          },
        }),
      ),
    );
    await expect(page.locator('.text')).toHaveCSS('font-size', '32px');
    expect(await style()).toEqual(before);
    await expect(card(page)).toBeVisible();
    // 본문 단과 너비가 같다.
    const width = await page
      .locator('.view, .column')
      .first()
      .evaluate((each) => each.getBoundingClientRect().width);
    expect((await card(page).boundingBox())!.width).toBeCloseTo(width, 0);
    expect(await opens(page)).toEqual([7]);
  });
}

test('설정 시트가 옆에 열려도 카드가 가려지지 않고 시트의 키로 넘어가지 않는다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 720 });
  await openVolume(page, 7);
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Control+,');
  const sheet = page.getByRole('complementary', { name: '보기 설정' });
  await expect(sheet).toBeVisible();
  await expect
    .poll(async () => {
      const box = (await card(page).boundingBox())!;
      return box.x + box.width <= 1200 - 380;
    })
    .toBe(true);
  await page.keyboard.press('PageDown');
  expect(await opens(page)).toEqual([7]);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(card(page)).toBeVisible();
});

test('책의 끝을 연 뒤 카드가 커져도 끝까지 내려가 있고 위치가 그대로다', async ({ page }) => {
  await openVolume(page, 7, '&settings={"reader.mode":"scroll"}');
  await expect(card(page)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByText('100%')).toBeVisible();
  // 글꼴을 다 받은 뒤라 카드의 크기만 바뀐다.
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });

  const left = () =>
    page
      .locator('.scroller')
      .evaluate((each) => each.scrollHeight - each.clientHeight - each.scrollTop);
  await expect.poll(left).toBeLessThanOrEqual(1);
  // 멈춘 위치를 알리는 시간(150ms)이 지나도 옮긴 것으로 보지 않는다.
  await page.waitForTimeout(400);
  expect(await left()).toBeLessThanOrEqual(1);
  await expect(page.getByText('100%')).toBeVisible();
});

test('최소 창과 글자 200%에서도 카드의 단추까지 볼 수 있다', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await openVolume(page, 7);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await page.keyboard.press('PageDown');
  await button(page, '이어 읽기').scrollIntoViewIfNeeded();
  await expect(button(page, '이어 읽기')).toBeInViewport({ ratio: 1 });
  const box = (await card(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(640);
});

// 휠과 클릭으로 넘길 때(#31).
const last = async (page: Page) => (await positions(page))[7];
const goneBack = async (page: Page) => {
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('[data-seg]:visible')).toHaveCount(1);
};

test('휠로 마지막 쪽을 넘기면 카드가 나오고, 위로 돌리면 본문으로 돌아간다', async ({ page }) => {
  await openVolume(page, 7);
  const before = await last(page);
  await page.mouse.move(480, 400);
  await page.mouse.wheel(0, 100);
  await expect(card(page)).toBeVisible();
  await expect(body(page)).toBeHidden();

  // 여러 칸을 굴려도 다음 파일로 넘어가지는 않는다.
  for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, 100);
  await page.waitForTimeout(300);
  await expect(card(page)).toBeVisible();
  expect(await opens(page)).toEqual([7]);

  await page.mouse.wheel(0, -100);
  await goneBack(page);
  expect(await last(page)).toBe(before);
  // 돌아온 뒤에는 다시 책 안에서 넘긴다.
  await page.mouse.wheel(0, -100);
  await expect.poll(() => last(page)).toBeLessThan(before);
});

test('한 이벤트로 합쳐진 휠은 카드에서 멈추고, 위로 굴린 칸 수만큼 돌아온다', async ({ page }) => {
  const roll = (notches: number) =>
    page.evaluate((notches) => {
      const wheel = { deltaY: 100 * notches, wheelDeltaY: -120 * notches };
      const init = { ...wheel, bubbles: true, cancelable: true };
      document.querySelector('main')!.dispatchEvent(new WheelEvent('wheel', init));
    }, notches);
  await openVolume(page, 7);
  const end = await last(page);
  await page.keyboard.press('PageUp');
  await expect.poll(() => last(page)).toBeLessThan(end);
  const previous = await last(page);

  await roll(5);
  await expect(card(page)).toBeVisible();
  expect(await last(page)).toBeGreaterThan(previous);
  await roll(3);
  await page.waitForTimeout(300);
  await expect(card(page)).toBeVisible();
  expect(await opens(page)).toEqual([7]);

  // 한 칸은 카드를 닫고, 한 칸은 마지막 쪽에서 앞으로 넘긴다.
  await roll(-2);
  await goneBack(page);
  await expect.poll(() => last(page)).toBe(previous);
});

test('클릭으로 마지막 쪽을 넘기면 카드가 나오고, 왼쪽을 누르면 돌아간다', async ({ page }) => {
  await openVolume(page, 7);
  const before = await last(page);
  await page.mouse.click(1200, 500);
  await expect(card(page)).toBeVisible();
  await page.waitForTimeout(500);

  // 카드의 글과 오른쪽은 눌러도 그대로다.
  await card(page)
    .getByText('다음 파일: ')
    .click({ position: { x: 5, y: 5 } });
  await page.mouse.click(1200, 600);
  await page.waitForTimeout(500);
  await expect(card(page)).toBeVisible();
  expect(await opens(page)).toEqual([7]);

  await page.mouse.click(60, 600);
  await goneBack(page);
  expect(await last(page)).toBe(before);
  expect(await opens(page)).toEqual([7]);
});

for (const [name, settings] of [
  ['애니메이션', '&settings={"reader.turn_animation":true}'],
  ['2단', '&settings={"reader.columns":"2"}'],
]) {
  test(`${name}에서도 카드가 나온 동안 본문은 보이지 않고, 돌아오면 다시 보인다`, async ({
    page,
  }) => {
    await openVolume(page, 7, settings);
    const before = await last(page);
    for (let i = 0; i < 3; i += 1) {
      await page.keyboard.press('PageDown');
      await expect(card(page)).toBeVisible();
      await expect(page.locator('[data-seg]:visible')).toHaveCount(0);
      await page.keyboard.press('PageUp');
      await goneBack(page);
      expect(await last(page)).toBe(before);
    }
  });
}

for (const [key, result] of [
  ['Space', '한 화면 내려간다'],
  ['Enter', '막대가 열린다'],
]) {
  test(`스크롤 모드에서 휠로 올라가 카드가 보이지 않으면 ${key}로 ${result}`, async ({ page }) => {
    await openVolume(page, 7, scroll);
    await expect(card(page)).toBeInViewport();
    await button(page, '이어 읽기').focus();
    await page.mouse.move(480, 400);
    await page.mouse.wheel(0, -2500);
    await expect(card(page)).not.toBeInViewport();
    await page.waitForTimeout(300);
    const before = await last(page);
    await page.keyboard.press(key);
    await page.waitForTimeout(400);
    expect(await opens(page)).toEqual([7]);
    if (key === 'Enter') await expect(page.getByRole('toolbar')).toBeVisible();
    else expect(await last(page)).toBeGreaterThan(before);
  });
}

test('스크롤 모드에서 카드의 단추가 보이면 Space로 연다', async ({ page }) => {
  await openVolume(page, 7, scroll);
  await expect(card(page)).toBeInViewport({ ratio: 1 });
  await button(page, '이어 읽기').focus();
  await page.keyboard.press('Space');
  await expect.poll(() => opens(page)).toEqual([7, 8]);
});
